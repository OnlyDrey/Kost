import "reflect-metadata";
import "./config/preload-env";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { configureApp } from "./app.factory";
import { StructuredLogger } from "./common/logger";
import { getEnv, startupWarnings } from "./config/env";
import { ActivationService } from "./modules/auth/activation.service";
import { SessionAuthGuard } from "./modules/auth/session.guard";

function assertDecoratorMetadata(): void {
  const paramTypes = Reflect.getMetadata("design:paramtypes", SessionAuthGuard) as
    | unknown[]
    | undefined;
  if (!Array.isArray(paramTypes) || paramTypes.length < 2) {
    throw new Error(
      "TypeScript emitDecoratorMetadata (design:paramtypes) is missing at runtime. " +
        "Do not run NestJS with tsx/esbuild; compile with tsc (pnpm api:build) and run node dist/main.js or pnpm api:dev.",
    );
  }
}

async function bootstrap(): Promise<void> {
  const env = getEnv();
  const logger = new StructuredLogger(env.LOG_LEVEL);
  assertDecoratorMetadata();

  const app = await NestFactory.create(AppModule, {
    logger: env.NODE_ENV === "development" ? ["error", "warn", "log"] : ["error", "warn"],
  });

  configureApp(app, env);
  for (const warning of startupWarnings(env)) logger.warn(warning);
  await app.listen(env.PORT, env.HOST);
  logger.info("Kost API listening", {
    host: env.HOST,
    port: env.PORT,
    env: env.NODE_ENV,
    setupMode: env.KOST_SETUP_MODE,
  });

  // Non-sensitive operational guidance when awaiting first-run activation (never generates/prints codes)
  try {
    const activation = app.get(ActivationService);
    const initialized = await activation.isInitialized();
    if (!initialized && env.KOST_SETUP_MODE === "interactive") {
      logger.info(
        "Kost is awaiting first-time activation. Generate a one-time code using 'kost setup-code' (Docker/Portainer) or '.\\scripts\\kost-local.ps1 setup-code' (Windows).",
      );
    }
  } catch {
    // Non-fatal informational startup check
  }
}

bootstrap().catch((err: unknown) => {
  const logger = new StructuredLogger(process.env["LOG_LEVEL"] ?? "error");
  logger.error("Kost API failed to start", {
    error:
      err instanceof Error
        ? { name: err.name, message: err.message, stack: err.stack }
        : String(err),
  });
  process.exit(1);
});
