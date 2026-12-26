import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { DAILY_BACKUP_CRON } from "../data/scheduled-backup";

export class UpdateHouseholdDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  name!: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;
}

export class UpdateHouseholdSettingsDto {
  @ApiPropertyOptional({ enum: ["kr", "€", "$", "£"] })
  @IsOptional()
  @IsIn(["kr", "€", "$", "£"])
  currencySymbol?: string;

  @ApiPropertyOptional({ example: "Europe/Oslo" })
  @IsOptional()
  @IsString()
  timeZone?: string;

  @ApiPropertyOptional({ enum: ["nb", "en"] })
  @IsOptional()
  @IsIn(["nb", "en"])
  defaultLanguage?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(43200)
  sessionDurationMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  rememberMeDays?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(120)
  reauthWindowMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(240)
  tempAdminDefaultMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  upcomingDueLeadDays?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  subscriptionLeadDays?: number;

  @ApiPropertyOptional({ description: "Default lead days before subscription cancellation deadline (PD-13)" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(90)
  subscriptionCancellationLeadDays?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoPaymentEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Daily time as "minute hour * * *"' })
  @IsOptional()
  @IsString()
  @Matches(DAILY_BACKUP_CRON, { message: 'backupScheduleCron must be a daily time, "minute hour * * *"' })
  backupScheduleCron?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  backupRetentionDays?: number;

  @ApiPropertyOptional({ enum: ["debug", "info", "warn", "error"] })
  @IsOptional()
  @IsIn(["debug", "info", "warn", "error"])
  logLevel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(7)
  @Max(3650)
  securityLogRetentionDays?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(7)
  @Max(3650)
  technicalLogRetentionDays?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  maintenanceMode?: boolean;

  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;
}

export class UpdatePreferencesDto {
  @ApiPropertyOptional({ enum: ["nb", "en"] })
  @IsOptional()
  @IsIn(["nb", "en"])
  language?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  locale?: string;

  @ApiPropertyOptional({ enum: ["system", "light", "dark"] })
  @IsOptional()
  @IsIn(["system", "light", "dark"])
  theme?: string;

  @ApiPropertyOptional({ example: "#356953" })
  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  accentColor?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  dashboardLayout?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  savedFilters?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  savedTableLayouts?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  notificationPrefs?: Record<string, unknown>;
}

export class UpdateProfileDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  firstName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  middleName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  lastName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  displayName?: string;

  @ApiPropertyOptional({ description: "Participant version the names were read at. Required with any name field." })
  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;

  @ApiPropertyOptional({ description: "New username (requires recent re-authentication)" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  username?: string;

  @ApiPropertyOptional({ nullable: true, description: "Email address (null or empty string clears email; requires recent re-authentication when changed)" })
  @IsOptional()
  @IsString()
  email?: string | null;
}

export class CreateParticipantAccountDto {
  @ApiProperty({ example: "mina" })
  @IsString()
  @MinLength(1)
  username!: string;

  @ApiPropertyOptional({ example: "mina@example.test" })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({
    description: "Role ID or key (member, viewer, group_manager, admin). Defaults to participant's designated role if valid for login, otherwise member.",
  })
  @IsOptional()
  @IsString()
  roleKeyOrId?: string;

  @ApiPropertyOptional({ default: 72, description: "Hours until the one-time activation link expires (1..720)" })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(720)
  expiresInHours?: number;
}

export class ReissueActivationDto {
  @ApiPropertyOptional({ default: 72, description: "Hours until the reissued one-time activation link expires (1..720)" })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(720)
  expiresInHours?: number;
}

export class AdminUpdateUserDto {
  @ApiPropertyOptional({ example: "mina_n" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  username?: string;

  @ApiPropertyOptional({ nullable: true, example: "mina@example.test" })
  @IsOptional()
  @IsString()
  email?: string | null;

  @ApiPropertyOptional({ description: "Optional optimistic concurrency version" })
  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;
}

export class UploadAvatarDto {
  @ApiProperty({
    description:
      "Base64-encoded (or data URL) optimized PNG, JPEG, or WebP profile image (hard max 500 kB, max 2048x2048).",
  })
  @IsString()
  @MinLength(20)
  imageBase64!: string;
}

export class CreateParticipantDto {
  @ApiPropertyOptional({ example: "Nora" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  firstName?: string;

  @ApiPropertyOptional({ example: "" })
  @IsOptional()
  @IsString()
  middleName?: string;

  @ApiPropertyOptional({ example: "Solberg" })
  @IsOptional()
  @IsString()
  lastName?: string;

  @ApiPropertyOptional({ example: "Nora Solberg" })
  @IsOptional()
  @IsString()
  displayName?: string;

  @ApiPropertyOptional({
    enum: ["participant", "member", "viewer", "group_manager", "admin"],
    default: "participant",
  })
  @IsOptional()
  @IsIn(["participant", "member", "viewer", "group_manager", "admin"])
  designatedRoleKey?: "participant" | "member" | "viewer" | "group_manager" | "admin";
}

export class UpdateParticipantDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  firstName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  middleName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  lastName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  displayName?: string;

  @ApiPropertyOptional({
    enum: ["participant", "member", "viewer", "group_manager", "admin"],
  })
  @IsOptional()
  @IsIn(["participant", "member", "viewer", "group_manager", "admin"])
  designatedRoleKey?: "participant" | "member" | "viewer" | "group_manager" | "admin";

  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;
}

export class AdminCreateUserDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  firstName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  middleName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  lastName?: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  displayName!: string;

  @ApiProperty()
  @IsString()
  @Matches(/^[a-zA-Z0-9._-]{3,40}$/)
  username!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiProperty({ minLength: 15, description: "Minimum 15 characters for password-only accounts (PD-14)" })
  @IsString()
  @MinLength(1)
  password!: string;

  @ApiProperty()
  @IsString()
  roleKeyOrId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  participantId?: string;
}

export class UpdateUserStatusDto {
  @ApiProperty()
  @IsBoolean()
  isActive!: boolean;
}

export class AssignUserRolesDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  roleIdsOrKeys!: string[];
}

export class CreateGroupDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ enum: ["SHARED", "PRIVATE"], default: "SHARED" })
  @IsIn(["SHARED", "PRIVATE"])
  type!: "SHARED" | "PRIVATE";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultAllocationRuleId?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  memberParticipantIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requireActionApproval?: boolean;
}

export class UpdateGroupDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  memberParticipantIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultAllocationRuleId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requireActionApproval?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;

  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;
}

export class UpsertGroupMemberDto {
  @ApiProperty()
  @IsString()
  participantId!: string;

  @ApiPropertyOptional({ enum: ["MEMBER", "MANAGER"], default: "MEMBER" })
  @IsOptional()
  @IsIn(["MEMBER", "MANAGER"])
  role?: "MEMBER" | "MANAGER";

  @ApiPropertyOptional({ enum: ["ACTIVE", "INACTIVE"], default: "ACTIVE" })
  @IsOptional()
  @IsIn(["ACTIVE", "INACTIVE"])
  status?: "ACTIVE" | "INACTIVE";
}

export class RoleGrantInputDto {
  @ApiProperty()
  @IsString()
  module!: string;

  @ApiProperty()
  @IsString()
  action!: string;

  @ApiPropertyOptional({ enum: ["OWN", "ASSIGNED", "HOUSEHOLD"], default: "ASSIGNED" })
  @IsOptional()
  @IsIn(["OWN", "ASSIGNED", "HOUSEHOLD"])
  scopeType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fieldName?: string;

  @ApiPropertyOptional({ enum: ["ALLOW", "DENY"], default: "ALLOW" })
  @IsOptional()
  @IsIn(["ALLOW", "DENY"])
  effect?: "ALLOW" | "DENY";
}

export class CreateRoleDto {
  @ApiProperty()
  @IsString()
  @Matches(/^[a-z0-9_-]{2,40}$/)
  key!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ type: [RoleGrantInputDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RoleGrantInputDto)
  grants!: RoleGrantInputDto[];
}

export class CreateAccessGrantDto {
  @ApiProperty()
  @IsString()
  userId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  groupId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  objectType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  objectId?: string;

  @ApiProperty()
  @IsString()
  module!: string;

  @ApiProperty()
  @IsString()
  action!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fieldName?: string;

  @ApiProperty({ enum: ["ALLOW", "DENY"] })
  @IsIn(["ALLOW", "DENY"])
  effect!: "ALLOW" | "DENY";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  expiresAt?: string;
}

export class CreateAccessRequestDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  groupId?: string;

  @ApiProperty()
  @IsString()
  module!: string;

  @ApiProperty()
  @IsString()
  action!: string;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  requestedExpiry?: string;
}

export class ReviewAccessRequestDto {
  @ApiProperty({ enum: ["APPROVED", "REJECTED"] })
  @IsIn(["APPROVED", "REJECTED"])
  decision!: "APPROVED" | "REJECTED";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reviewNote?: string;
}

export class GrantTemporaryAdminAccessDto {
  @ApiProperty()
  @IsString()
  targetParticipantId!: string;

  @ApiProperty({ minLength: 5 })
  @IsString()
  @MinLength(5)
  reason!: string;

  @ApiPropertyOptional({ description: "Duration in minutes (defaults to household setting, 30 min)" })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(240)
  durationMinutes?: number;

  @ApiPropertyOptional({
    enum: ["READ", "WRITE"],
    default: "READ",
    description: "PD-07: Defaults to READ-only. WRITE starts PENDING and requires separate non-self approval.",
  })
  @IsOptional()
  @IsIn(["READ", "WRITE"])
  accessLevel?: "READ" | "WRITE";

  @ApiPropertyOptional({
    type: [String],
    description: "Scoped modules permitted under this grant (e.g. ['salaries', 'audit'])",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  scopeModules?: string[];
}

export class ReviewTempAdminWriteDto {
  @ApiProperty({ enum: ["APPROVED", "REJECTED"] })
  @IsIn(["APPROVED", "REJECTED"])
  decision!: "APPROVED" | "REJECTED";

  @ApiProperty({ minLength: 3 })
  @IsString()
  @MinLength(3)
  reason!: string;
}

export class CreatePrivateShareDto {
  @ApiProperty({ description: "Target household user ID receiving read-only access" })
  @IsString()
  targetUserId!: string;

  @ApiProperty({
    enum: ["PRIVATE_GROUP", "SALARY", "CREDIT_CARD", "PRIVATE_LOAN", "PRIVATE_AUDIT"],
  })
  @IsIn(["PRIVATE_GROUP", "SALARY", "CREDIT_CARD", "PRIVATE_LOAN", "PRIVATE_AUDIT"])
  resourceType!: "PRIVATE_GROUP" | "SALARY" | "CREDIT_CARD" | "PRIVATE_LOAN" | "PRIVATE_AUDIT";

  @ApiPropertyOptional({
    description: "Required for PRIVATE_GROUP, CREDIT_CARD, or PRIVATE_LOAN",
  })
  @IsOptional()
  @IsString()
  resourceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional({ description: "Optional ISO timestamp expiry" })
  @IsOptional()
  @IsString()
  expiresAt?: string;
}
