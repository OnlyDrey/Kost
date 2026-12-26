import { dirname } from "node:path";
import { rmSync } from "node:fs";
import {
  CallHandler, CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, NestInterceptor,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Request } from "express";
import { finalize } from "rxjs";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { getEnv } from "../../config/env";
import { sqliteFilePath } from "./backup-files";
import { restoreWorkDirectory } from "./restore-input";

export const BACKUP_UPLOAD_FIELD = "backup";

/** Guards run before the upload is read, so nobody else can make the server store a file. */
@Injectable()
export class AdministratorGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.switchToHttp().getRequest<Request & { auth?: AuthContext }>().auth?.isAdmin) return true;
    throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
  }
}

/**
 * Streams one uploaded backup to a private directory beside the database, up to
 * BACKUP_UPLOAD_LIMIT, and removes it when the request is over, however it ends.
 */
@Injectable()
export class BackupUploadInterceptor implements NestInterceptor {
  async intercept(context: ExecutionContext, next: CallHandler) {
    const database = sqliteFilePath();
    if (!database) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "SQLITE_REQUIRED", "SQLite file backup/restore requires a file: DATABASE_URL.");
    }
    const directory = restoreWorkDirectory(dirname(database), "upload");
    const remove = () => rmSync(directory, { recursive: true, force: true });
    const request = context.switchToHttp().getRequest<Request>();
    // A connection lost mid-upload never reaches the handler.
    request.once("close", () => { if (!request.complete) remove(); });
    try {
      const Multipart = FileInterceptor(BACKUP_UPLOAD_FIELD, {
        dest: directory,
        limits: { fileSize: getEnv().BACKUP_UPLOAD_LIMIT, files: 1, fields: 4, fieldSize: 1024, parts: 5 },
      });
      return (await new Multipart().intercept(context, next)).pipe(finalize(remove));
    } catch (error) {
      remove();
      if (!request.complete && !(error instanceof HttpException)) {
        throw new DomainException(HttpStatus.BAD_REQUEST, "UPLOAD_INTERRUPTED", "The upload did not arrive in full.");
      }
      throw error;
    }
  }
}
