import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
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
} from "class-validator";

export class SetupInitializeDto {
  @ApiProperty({ example: "Solberg Household" })
  @IsString()
  @MinLength(2)
  householdName!: string;

  @ApiProperty({ example: "Emma Solberg" })
  @IsString()
  @MinLength(2)
  adminDisplayName!: string;

  @ApiProperty({ example: "emma" })
  @IsString()
  @Matches(/^[a-zA-Z0-9._-]{3,40}$/)
  adminUsername!: string;

  @ApiPropertyOptional({ example: "emma@example.test" })
  @IsOptional()
  @IsEmail()
  adminEmail?: string;

  @ApiProperty({ minLength: 10 })
  @IsString()
  @MinLength(10)
  adminPassword!: string;

  @ApiPropertyOptional({ enum: ["kr", "€", "$", "£"], default: "kr" })
  @IsOptional()
  @IsIn(["kr", "€", "$", "£"])
  currencySymbol?: string;

  @ApiPropertyOptional({ example: "Europe/Oslo", default: "Europe/Oslo" })
  @IsOptional()
  @IsString()
  timeZone?: string;

  @ApiPropertyOptional({ enum: ["nb", "en"], default: "nb" })
  @IsOptional()
  @IsIn(["nb", "en"])
  language?: string;

  @ApiPropertyOptional({ example: "2026-12" })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  initialPeriodKey?: string;
}

export class LoginDto {
  @ApiProperty({ description: "Username or email" })
  @IsString()
  @MinLength(1)
  identifier!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  password!: string;

  @ApiPropertyOptional({ description: "6-digit TOTP code when 2FA is enabled" })
  @IsOptional()
  @IsString()
  totpCode?: string;

  @ApiPropertyOptional({ description: "Single-use recovery code when 2FA is enabled" })
  @IsOptional()
  @IsString()
  recoveryCode?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  rememberMe?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  deviceLabel?: string;
}

export class ReauthenticateDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  password!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  totpCode?: string;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  currentPassword!: string;

  @ApiProperty({ minLength: 10 })
  @IsString()
  @MinLength(10)
  newPassword!: string;
}

export class IssuePasswordResetDto {
  @ApiProperty()
  @IsString()
  userId!: string;

  @ApiPropertyOptional({ default: 30 })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1440)
  expiresInMinutes?: number;
}

export class ConfirmPasswordResetDto {
  @ApiProperty()
  @IsString()
  token!: string;

  @ApiProperty({ minLength: 10 })
  @IsString()
  @MinLength(10)
  newPassword!: string;
}

export class VerifyTotpDto {
  @ApiProperty({ example: "123456" })
  @IsString()
  @Matches(/^\d{6}$/)
  code!: string;
}

export class CreateInvitationDto {
  @ApiProperty({ example: "Jon Solberg" })
  @IsString()
  @MinLength(2)
  displayName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ description: "Existing non-login participant ID to attach account to" })
  @IsOptional()
  @IsString()
  participantId?: string;

  @ApiProperty({ description: "Role ID or built-in role key (member, viewer, group_manager, admin)" })
  @IsString()
  roleKeyOrId!: string;

  @ApiPropertyOptional({ default: 72 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(720)
  expiresInHours?: number;
}

export class AcceptInvitationDto {
  @ApiProperty()
  @IsString()
  token!: string;

  @ApiProperty()
  @IsString()
  @Matches(/^[a-zA-Z0-9._-]{3,40}$/)
  username!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiProperty({ minLength: 10 })
  @IsString()
  @MinLength(10)
  password!: string;
}
