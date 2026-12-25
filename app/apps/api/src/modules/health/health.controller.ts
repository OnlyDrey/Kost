import { Controller, Get, HttpStatus, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { Public } from "../../common/decorators";
import { PrismaService } from "../../prisma/prisma.service";
import { APP_VERSION, API_CONTRACT, MIN_WEB_CONTRACT } from "../../common/version";

@ApiTags("health")
@Controller()
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get("health")
  @ApiOperation({ summary: "Liveness probe" })
  health() {
    return {
      status: "ok",
      service: "kost-api",
      version: APP_VERSION,
      apiContract: API_CONTRACT,
      minimumWebContract: MIN_WEB_CONTRACT,
      timestamp: new Date().toISOString(),
    };
  }

  @Public()
  @Get("ready")
  @ApiOperation({ summary: "Readiness probe including database check and setup state" })
  async ready(@Res() res: Response) {
    const db = await this.prisma.checkHealth();
    if (!db.ok) {
      res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
        status: "degraded",
        database: "unreachable",
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const household = await this.prisma.household.findFirst({
      include: { settings: true },
    });

    const maintenance = Boolean(household?.settings?.maintenanceMode);
    res.status(maintenance ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.OK).json({
      status: maintenance ? "maintenance" : "ready",
      database: "ok",
      latencyMs: db.latencyMs,
      initialized: Boolean(household?.settings?.setupCompletedAt),
      maintenanceMode: maintenance,
      version: APP_VERSION,
      apiContract: API_CONTRACT,
      minimumWebContract: MIN_WEB_CONTRACT,
      timestamp: new Date().toISOString(),
    });
  }
}
