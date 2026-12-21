import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MinLength,
} from "class-validator";

export class OpenPeriodDto {
  @ApiProperty({ example: "2027-01" })
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  periodKey!: string;
}

export class ClosePeriodDto {
  @ApiPropertyOptional({ default: false, description: "Must be true if warnings exist in close checklist" })
  @IsOptional()
  @IsBoolean()
  acknowledgeWarnings?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;
}

export class ReopenPeriodDto {
  @ApiProperty({ minLength: 5 })
  @IsString()
  @MinLength(5)
  reason!: string;
}

export class CreatePeriodCorrectionDto {
  @ApiProperty({ enum: ["EXPENSE", "PAYMENT", "CONTRIBUTION", "SETTLEMENT", "SALARY"] })
  @IsIn(["EXPENSE", "PAYMENT", "CONTRIBUTION", "SETTLEMENT", "SALARY"])
  referenceType!: string;

  @ApiProperty()
  @IsString()
  referenceId!: string;

  @ApiProperty({ description: "Signed minor-unit delta to propagate to active open period" })
  @IsString()
  @Matches(/^-?\d+$/)
  deltaMinor!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  description!: string;

  @ApiProperty({ minLength: 5 })
  @IsString()
  @MinLength(5)
  reason!: string;
}
