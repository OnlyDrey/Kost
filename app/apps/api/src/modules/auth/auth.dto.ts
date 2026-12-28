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
  MaxLength,
  Min,
  MinLength,
} from "class-validator";
import { ACTIVATION_LINK_HOURS } from "./activation-link";

export class ActivateSetupDto {
  @ApiProperty({ example: "482 916", description: "Six-digit one-time activation code" })
  @IsString()
  @MinLength(6)
  @MaxLength(16)
  code!: string;
}

export class SetupInitializeDto {
  @ApiProperty({ example: "Solberg Household" })
  @IsString()
  @MinLength(2)
  householdName!: string;

  @ApiProperty({ example: "Emma Solberg" })
  @IsString()
  @MinLength(1)
  adminDisplayName!: string;

  @ApiPropertyOptional({ example: "Emma" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  adminFirstName?: string;

  @ApiPropertyOptional({ example: "" })
  @IsOptional()
  @IsString()
  adminMiddleName?: string;

  @ApiPropertyOptional({ example: "Solberg" })
  @IsOptional()
  @IsString()
  adminLastName?: string;

  @ApiProperty({ example: "emma" })
  @IsString()
  @Matches(/^[a-zA-Z0-9._-]{3,40}$/)
  adminUsername!: string;

  @ApiPropertyOptional({ example: "emma@example.test" })
  @IsOptional()
  @IsEmail()
  adminEmail?: string;

  @ApiProperty({ minLength: 15, description: "Minimum 15 characters for password-only authentication (PD-14)" })
  @IsString()
  @MinLength(1)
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

  @ApiPropertyOptional({ description: "An unused personal recovery code, in place of the two-factor code" })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  recoveryCode?: string;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  currentPassword!: string;

  @ApiProperty({ minLength: 8, description: "Minimum 15 chars without TOTP, or 8 chars when TOTP is enabled (PD-14)" })
  @IsString()
  @MinLength(1)
  newPassword!: string;
}

export class IssuePasswordResetDto {
  @ApiProperty()
  @IsString()
  userId!: string;
}

export class ConfirmPasswordResetDto {
  @ApiProperty()
  @IsString()
  token!: string;

  @ApiPropertyOptional({ minLength: 8, description: "Minimum 15 chars without TOTP, or 8 chars when TOTP is enabled (PD-14)" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  newPassword?: string;

  @ApiPropertyOptional({ example: "123456" })
  @IsOptional()
  @IsString()
  @Matches(/^\d{6}$/)
  totpCode?: string;

  @ApiPropertyOptional({ description: "An unused personal recovery code" })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  recoveryCode?: string;

  @ApiPropertyOptional({ description: "Also turn off two-factor sign-in, for somebody who has lost the authenticator app. Needs a recovery code" })
  @IsOptional()
  @IsBoolean()
  removeTotp?: boolean;
}

export class ActivateAccountDto {
  @ApiProperty({ description: "One-time account activation token issued by an administrator" })
  @IsString()
  @MinLength(1)
  token!: string;

  @ApiProperty({ minLength: 15, description: "Initial account password (minimum 15 characters for password-only authentication, PD-14)" })
  @IsString()
  @MinLength(1)
  newPassword!: string;
}

export class VerifyTotpDto {
  @ApiProperty({ example: "123456" })
  @IsString()
  @Matches(/^\d{6}$/)
  code!: string;
}

export class DisableTotpDto {
  @ApiPropertyOptional({
    minLength: 15,
    description:
      "Required when disabling TOTP on an account whose current password does not satisfy the 15-char password-only policy (PD-14).",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  newPassword?: string;
}

export class UpdateAuthSecurityPolicyDto {
  @ApiPropertyOptional({ description: "Minimum length for password-only accounts (15..64)" })
  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(64)
  minPasswordOnlyLength?: number;

  @ApiPropertyOptional({ description: "Minimum length for TOTP-protected accounts (8..64)" })
  @IsOptional()
  @IsInt()
  @Min(8)
  @Max(64)
  minPasswordWithTotpLength?: number;

  @ApiPropertyOptional({ description: "Failed authentication attempts before temporary lockout (3..20)" })
  @IsOptional()
  @IsInt()
  @Min(3)
  @Max(20)
  maxFailedLoginAttempts?: number;

  @ApiPropertyOptional({ description: "Temporary lockout duration in minutes (5..1440)" })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1440)
  lockoutDurationMinutes?: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;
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

  @ApiPropertyOptional({ default: ACTIVATION_LINK_HOURS, maximum: ACTIVATION_LINK_HOURS })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(ACTIVATION_LINK_HOURS)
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

  @ApiProperty({ minLength: 15, description: "Minimum 15 characters for password-only authentication (PD-14)" })
  @IsString()
  @MinLength(1)
  password!: string;
}
