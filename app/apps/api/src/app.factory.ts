import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, extname, resolve, sep } from "node:path";
import { HttpStatus, INestApplication, ValidationPipe } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import cookieParser from "cookie-parser";
import express from "express";
import { databaseAdmission } from "./common/maintenance-admission";
import helmet from "helmet";
import { AllExceptionsFilter, DomainException } from "./common/errors";
import { RequestCorrelationMiddleware, StructuredLogger } from "./common/logger";
import { BigIntSerializationInterceptor } from "./common/money";
import type { AppEnv } from "./config/env";
import { APP_VERSION } from "./common/version";

export function configureApp(app: INestApplication, env: AppEnv): void {
  const logger = new StructuredLogger(env.LOG_LEVEL);

  const expressApp = app.getHttpAdapter().getInstance() as express.Express;
  if (env.TRUST_PROXY) {
    expressApp.set("trust proxy", 1);
  }
  expressApp.disable("x-powered-by");

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: "same-site" },
    }),
  );
  // First, so that every later rejection carries a request ID.
  const correlation = new RequestCorrelationMiddleware();
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) =>
    correlation.use(req as express.Request & { requestId?: string }, res, next),
  );

  app.use(cookieParser());
  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));
  app.use(express.urlencoded({ extended: true, limit: env.JSON_BODY_LIMIT }));
  // Parser messages quote the request body, which may hold a password or amounts.
  app.use((error: unknown, _req: express.Request, _res: express.Response, next: express.NextFunction) => {
    const tooLarge = (error as { status?: number }).status === 413;
    next(tooLarge
      ? new DomainException(HttpStatus.PAYLOAD_TOO_LARGE, "PAYLOAD_TOO_LARGE", "The request is too large.")
      : new DomainException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST_BODY", "The request body could not be read."));
  });

  // Prevent browsers, proxies, and PWA caches from caching authenticated API responses.
  app.use("/api", (_req: express.Request, res: express.Response, next: express.NextFunction) => {
    res.setHeader("Cache-Control", "no-store, private, max-age=0");
    res.setHeader("Pragma", "no-cache");
    next();
  });
  app.use("/api", (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (databaseAdmission.closed) {
      res.status(503).json({ code: "MAINTENANCE_MODE", message: "Database maintenance is in progress." });
      return;
    }
    const admission = databaseAdmission.enter();
    // A closed socket is not proof that its write has finished. If a request
    // cannot drain, fail the restore instead of replacing an in-use database.
    res.once("finish", admission.finish);
    // A request whose body never arrived in full never reached its handler, so
    // nothing is writing for it: a cut-off upload must not block a later restore.
    req.once("close", () => { if (!req.complete) admission.finish(); });
    admission.run(next);
  });

  const allowedOrigins = env.CORS_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new DomainException(HttpStatus.FORBIDDEN, "ORIGIN_NOT_ALLOWED", "This origin is not allowed."), false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-CSRF-Token",
      "X-Setup-Token",
      "X-Setup-Session",
      "X-Request-Id",
      "Idempotency-Key",
    ],
  });

  app.setGlobalPrefix("api/v1");

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );

  app.useGlobalFilters(new AllExceptionsFilter(logger, env.NODE_ENV === "production"));
  app.useGlobalInterceptors(new BigIntSerializationInterceptor());
  app.enableShutdownHooks();

  // The route inventory is a development aid; production does not publish it.
  if (env.NODE_ENV !== "production") {
    const swaggerConfig = new DocumentBuilder()
      .setTitle("Kost v3.0.0 API")
      .setDescription(
        "Self-hosted household finance planning and administration API. Monetary values are serialized as signed integer minor-unit strings.",
      )
      .setVersion(APP_VERSION)
      .addCookieAuth("kost_session")
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup("api/docs", app, document, {
      jsonDocumentUrl: "api/openapi.json",
    });
  }

  // Optional production static frontend serving (used by single-container Docker deployment).
  if (env.STATIC_WEB_DIR) {
    const webDir = resolve(env.STATIC_WEB_DIR);
    const indexHtml = resolve(webDir, "index.html");
    if (existsSync(indexHtml)) {
      const html = readFileSync(indexHtml, "utf8").replace(/\r\n?/g, "\n");
      const scriptHashes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
        .filter(([, attrs]) => !/\bsrc\s*=/i.test(attrs ?? ""))
        .map(([, , script]) => "'sha256-" + createHash("sha256").update(script ?? "").digest("base64") + "'");
      const pagePolicy = [
        "default-src 'self'", "script-src 'self' " + scriptHashes.join(" "),
        "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
        "font-src 'self' data:", "connect-src 'self'", "object-src 'none'",
        "base-uri 'self'", "frame-ancestors 'none'", "form-action 'self'",
      ].join("; ");
      expressApp.use(
        express.static(webDir, {
          index: false,
          maxAge: 0,
          setHeaders: (res, filePath) => {
            if (filePath === indexHtml) res.setHeader("Content-Security-Policy", pagePolicy);
            const hashedAsset = filePath.startsWith(resolve(webDir, "assets") + sep) &&
              /-[A-Za-z0-9_-]{8}\.[^.]+$/.test(basename(filePath));
            res.setHeader("Cache-Control", basename(filePath) === "build.json" ? "no-store"
              : hashedAsset ? "public, max-age=31536000, immutable" : "no-cache");
          },
        }),
      );
      expressApp.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
        if (req.method !== "GET" || req.path.startsWith("/api/") || req.path === "/api") {
          next();
          return;
        }
        // Never cache a missing bundle or serve the app shell as CSS/JavaScript.
        if (req.path.startsWith("/assets/") || extname(req.path) || !req.accepts("html")) {
          res.setHeader("Cache-Control", "no-store");
          res.status(404).type("text").send("Not found");
          return;
        }
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Content-Security-Policy", pagePolicy);
        res.sendFile(indexHtml);
      });
    }
  }
}
