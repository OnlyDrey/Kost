import { HttpStatus, INestApplication, ValidationPipe } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import cookieParser from "cookie-parser";
import express from "express";
import { admitRequests, databaseAdmission } from "./common/maintenance-admission";
import helmet from "helmet";
import { AllExceptionsFilter, DomainException } from "./common/errors";
import { RequestCorrelationMiddleware, StructuredLogger } from "./common/logger";
import { BigIntSerializationInterceptor } from "./common/money";
import type { AppEnv } from "./config/env";
import { serveWebApp } from "./common/static-web";
import { APP_VERSION } from "./common/version";

export function configureApp(app: INestApplication, env: AppEnv): void {
  const logger = new StructuredLogger(env.LOG_LEVEL);

  const expressApp = app.getHttpAdapter().getInstance() as express.Express;
  if (env.TRUST_PROXY) {
    expressApp.set("trust proxy", env.TRUST_PROXY === true ? 1 : env.TRUST_PROXY);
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
  app.use("/api", admitRequests(databaseAdmission));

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

  // The built web app, when this process serves it. A missing or unsuitable build stops the start.
  if (env.STATIC_WEB_DIR) serveWebApp(expressApp, env.STATIC_WEB_DIR, env);
}
