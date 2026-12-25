/**
 * Generates docs/backend/openapi.json directly from the live NestJS Swagger document.
 */
import "reflect-metadata";
import { writeFileSync } from "fs";
import { resolve } from "path";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "../app.module";
import { APP_VERSION } from "../common/version";

async function main(): Promise<void> {
  process.env["NODE_ENV"] = "test";
  process.env["SCHEDULER_ENABLED"] = "false";
  process.env["DATABASE_URL"] = process.env["DATABASE_URL"] ?? "file:../data/kost-openapi.db";

  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix("api/v1");

  const config = new DocumentBuilder()
    .setTitle("Kost v3.0.0 API")
    .setDescription(
      "Self-hosted household finance planning and administration API. Monetary values are serialized as signed integer minor-unit strings.",
    )
    .setVersion(APP_VERSION)
    .addCookieAuth("kost_session")
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  const outPath = resolve(__dirname, "../../../../../docs/backend/openapi.json");
  writeFileSync(outPath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
  const pathCount = Object.keys(document.paths).length;
  process.stdout.write(`Generated OpenAPI spec at ${outPath} (${pathCount} paths)\n`);
  await app.close();
}

main().catch((err: unknown) => {
  process.stderr.write(`OpenAPI generation failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
