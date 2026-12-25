import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import cookieParser from "cookie-parser";
import express from "express";
import { databaseAdmission } from "./common/maintenance-admission";
import helmet from "helmet";
import { AllExceptionsFilter } from "./common/errors";
import { RequestCorrelationMiddleware, StructuredLogger } from "./common/logger";
import { BigIntSerializationInterceptor } from "./common/money";
import type { AppEnv } from "./config/env";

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
  app.use(cookieParser());
  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));
  app.use(express.urlencoded({ extended: true, limit: env.JSON_BODY_LIMIT }));

  // Prevent browsers, proxies, and PWA caches from caching authenticated API responses.
  app.use("/api", (_req: express.Request, res: express.Response, next: express.NextFunction) => {
    res.setHeader("Cache-Control", "no-store, private, max-age=0");
    res.setHeader("Pragma", "no-cache");
    next();
  });
  app.use("/api", (_req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (databaseAdmission.closed) {
      res.status(503).json({ code: "MAINTENANCE_MODE", message: "Database maintenance is in progress." });
      return;
    }
    const admission = databaseAdmission.enter();
    // A closed socket is not proof that its write has finished. If a request
    // cannot drain, fail the restore instead of replacing an in-use database.
    res.once("finish", admission.finish);
    admission.run(next);
  });

  const correlation = new RequestCorrelationMiddleware();
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) =>
    correlation.use(req as express.Request & { requestId?: string }, res, next),
  );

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
      callback(new Error("CORS origin not allowed"), false);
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

  const swaggerConfig = new DocumentBuilder()
    .setTitle("Kost v3.0.0 API")
    .setDescription(
      "Self-hosted household finance planning and administration API. Monetary values are serialized as signed integer minor-unit strings.",
    )
    .setVersion("3.0.0-alpha.1")
    .addCookieAuth("kost_session")
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup("api/docs", app, document, {
    jsonDocumentUrl: "api/openapi.json",
  });

  // Optional production static frontend serving (used by single-container Docker deployment).
  if (env.STATIC_WEB_DIR) {
    const webDir = resolve(env.STATIC_WEB_DIR);
    const indexHtml = resolve(webDir, "index.html");
    if (existsSync(indexHtml)) {
      expressApp.use(
        express.static(webDir, {
          index: false,
          maxAge: "1d",
          setHeaders: (res, filePath) => {
            if (filePath.endsWith("index.html") || filePath.endsWith("manifest.webmanifest")) {
              res.setHeader("Cache-Control", "no-cache");
            }
          },
        }),
      );
      expressApp.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
        if (req.method !== "GET" || req.path.startsWith("/api/") || req.path === "/api") {
          next();
          return;
        }
        res.setHeader("Cache-Control", "no-cache");
        res.sendFile(indexHtml);
      });
    }
  }
}
