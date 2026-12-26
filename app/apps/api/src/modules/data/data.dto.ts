import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsObject, IsOptional, IsString, MinLength } from "class-validator";

export class ImportDataDto {
  @ApiProperty({ description: "Kost v3.0.0 versioned export JSON payload" })
  @IsObject()
  payload!: Record<string, unknown>;
}

export class CreateBackupDto {
  @ApiPropertyOptional({ description: "Optional password to encrypt the backup archive with AES-256-GCM" })
  @IsOptional()
  @IsString()
  @MinLength(8)
  password?: string;

  @ApiPropertyOptional({ enum: ["MANUAL", "SCHEDULED", "PRE_MIGRATION", "PRE_RESTORE"], default: "MANUAL" })
  @IsOptional()
  @IsIn(["MANUAL", "SCHEDULED", "PRE_MIGRATION", "PRE_RESTORE"])
  trigger?: "MANUAL" | "SCHEDULED" | "PRE_MIGRATION" | "PRE_RESTORE";
}

export class BackupEncryptionDto {
  @ApiProperty({ description: "Seal new backups with BACKUP_ENCRYPTION_KEY" })
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({ description: "Required to turn encryption off" })
  @IsOptional()
  @IsBoolean()
  acknowledgeUnencrypted?: boolean;
}

/** Text fields of the multipart restore upload, beside the file field `backup`. */
export class RestoreUploadDto {
  @ApiPropertyOptional({ description: "Password if the backup is sealed with one" })
  @IsOptional()
  @IsString()
  password?: string;

  @ApiProperty({ enum: ["true"], description: "Explicit confirmation required before restoring the database" })
  @IsIn(["true"])
  confirmRestore!: "true";
}

export class RestoreBackupDto {
  @ApiPropertyOptional({ description: "Existing backup record ID to restore from" })
  @IsOptional()
  @IsString()
  backupId?: string;

  @ApiPropertyOptional({ description: "Or base64-encoded backup file payload" })
  @IsOptional()
  @IsString()
  archiveBase64?: string;

  @ApiPropertyOptional({ description: "Password if archive is encrypted" })
  @IsOptional()
  @IsString()
  password?: string;

  @ApiProperty({ description: "Explicit confirmation flag required before restoring database" })
  @IsBoolean()
  confirmRestore!: boolean;
}
