import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { pipeline } from "node:stream/promises";
import {
  CurrentAuth,
  RequireReauth,
  type AuthContext,
} from "../../common/decorators";
import { AdministratorGuard, BACKUP_UPLOAD_FIELD, BackupUploadInterceptor } from "./backup-upload";
import { BackupEncryptionDto, CreateBackupDto, ImportDataDto, RestoreBackupDto, RestoreUploadDto } from "./data.dto";
import { DataManagementService } from "./data.service";

@ApiTags("data-backup-system")
@Controller()
export class DataController {
  constructor(private readonly service: DataManagementService) {}

  @Get("data/export")
  @ApiOperation({ summary: "Export authorized financial objects in Kost v3.0.0 versioned JSON format" })
  exportData(@CurrentAuth() auth: AuthContext) {
    return this.service.exportOwnFormat(auth);
  }

  @Post("data/import/preview")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Validate and preview a Kost v3.0.0 export file without modifying data (admin)" })
  previewImport(@CurrentAuth() auth: AuthContext, @Body() dto: ImportDataDto) {
    return this.service.previewImport(auth, dto.payload);
  }

  @Post("data/import/apply")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Atomically import a validated Kost v3.0.0 export file (admin)" })
  applyImport(@CurrentAuth() auth: AuthContext, @Body() dto: ImportDataDto) {
    return this.service.applyImport(auth, dto.payload);
  }

  @Get("backups")
  @ApiOperation({ summary: "List recorded SQLite database backups, and which can be downloaded (admin)" })
  listBackups(@CurrentAuth() auth: AuthContext) {
    return this.service.listBackups(auth);
  }

  @Post("backups")
  @ApiOperation({ summary: "Create a consistent WAL-safe SQLite backup, sealed with the server key when encryption is on (admin)" })
  createBackup(@CurrentAuth() auth: AuthContext, @Body() dto: CreateBackupDto) {
    return this.service.createBackup(auth, dto);
  }

  @RequireReauth()
  @Put("backups/encryption")
  @ApiOperation({ summary: "Turn backup encryption on or off (admin + re-authentication required)" })
  setBackupEncryption(@CurrentAuth() auth: AuthContext, @Body() dto: BackupEncryptionDto) {
    return this.service.setBackupEncryption(auth, dto);
  }

  @RequireReauth()
  @Get("backups/:id/download")
  @ApiOperation({ summary: "Download a backup that is sealed with the server key; any other stays on the server (admin + re-authentication required)" })
  async downloadBackup(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Res() res: Response,
  ) {
    const file = await this.service.getBackupFileForDownload(auth, id);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    res.setHeader("Content-Length", String(file.sizeBytes));
    res.setHeader("X-Backup-Sha256", file.checksumSha256);
    res.status(HttpStatus.OK);
    try {
      await pipeline(file.stream(), res);
    } catch (error) {
      // A client may leave early, even with every byte already received.
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ERR_STREAM_PREMATURE_CLOSE" && code !== "ERR_STREAM_UNABLE_TO_PIPE") throw error;
    } finally {
      // A failed pipeline destroys the response without ending it, and ending it
      // is what tells the maintenance gate this request is over.
      res.end();
    }
  }

  @RequireReauth()
  @Post("backups/restore")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Restore database from backup in maintenance mode with pre-restore safety backup & rollback (admin + re-auth)" })
  restoreBackup(@CurrentAuth() auth: AuthContext, @Body() dto: RestoreBackupDto) {
    return this.service.restoreBackup(auth, dto);
  }

  @RequireReauth()
  @UseGuards(AdministratorGuard)
  @Post("backups/restore/upload")
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(BackupUploadInterceptor)
  @ApiConsumes("multipart/form-data")
  @ApiBody({ schema: { type: "object", required: [BACKUP_UPLOAD_FIELD, "confirmRestore"], properties: {
    [BACKUP_UPLOAD_FIELD]: { type: "string", format: "binary" },
    confirmRestore: { type: "string", enum: ["true"] },
  } } })
  @ApiOperation({ summary: "Restore from an uploaded backup file, sealed or signed with a key of this server, up to BACKUP_UPLOAD_LIMIT (admin + re-auth)" })
  restoreUpload(
    @CurrentAuth() auth: AuthContext,
    @UploadedFile() file: { path: string } | undefined,
    @Body() dto: RestoreUploadDto,
  ) {
    return this.service.restoreUploadedBackup(auth, file?.path, dto);
  }

  @Get("system/status")
  @ApiOperation({ summary: "Operational system status: DB health, last backup, background jobs, version (admin)" })
  systemStatus(@CurrentAuth() auth: AuthContext) {
    return this.service.getSystemStatus(auth);
  }
}
