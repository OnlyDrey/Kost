import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
} from "class-validator";

export class RegisterPushSubscriptionDto {
  @ApiProperty({ example: "https://push.example.test/sub/12345" })
  @IsUrl({ require_protocol: true, protocols: ["https"] })
  endpoint!: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  @MaxLength(512)
  p256dh!: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  @MaxLength(256)
  authKey!: string;

  @ApiPropertyOptional({ example: "iPhone Safari" })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  deviceLabel?: string;

  @ApiPropertyOptional({
    type: [String],
    enum: ["UPCOMING_DUE", "OVERDUE", "SUBSCRIPTION_RENEWAL", "PERIOD_REMINDER"],
  })
  @IsOptional()
  @IsArray()
  @IsIn(["UPCOMING_DUE", "OVERDUE", "SUBSCRIPTION_RENEWAL", "PERIOD_REMINDER"], {
    each: true,
  })
  enabledTypes?: string[];
}

export class RunJobsDto {
  @ApiPropertyOptional({ example: "2027-01-12" })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  referenceDate?: string;
}
