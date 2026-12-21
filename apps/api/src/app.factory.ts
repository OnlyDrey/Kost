import { INestApplication, ValidationPipe } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import cookieParser from "cookie-parser";
import express from "express";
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
}
