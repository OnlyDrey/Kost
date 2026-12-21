import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { configureApp } from "./app.factory";
import { StructuredLogger } from "./common/logger";
import { getEnv } from "./config/env";

async function bootstrap(): Promise<void> {
  const env = getEnv();
  const logger = new StructuredLogger(env.LOG_LEVEL);
  const app = await NestFactory.create(AppModule, {
    logger: env.NODE_ENV === "development" ? ["error", "warn", "log"] : ["error", "warn"],
  });

  configureApp(app, env);
  await app.listen(env.PORT, env.HOST);
  logger.info("Kost API listening", {
    host: env.HOST,
    port: env.PORT,
    env: env.NODE_ENV,
  });
}

void bootstrap();
