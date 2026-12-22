import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from "class-validator";

export class CreateSavedReportDto {
  @ApiProperty({ example: "Monthly housing breakdown" })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiProperty({
    enum: [
      "MONTHLY",
      "YEARLY",
      "CATEGORY",
      "ALLOCATION",
      "CONTRIBUTIONS",
      "SETTLEMENT",
      "SALARY",
      "DEBT",
      "SUBSCRIPTION",
    ],
  })
  @IsIn([
    "MONTHLY",
    "YEARLY",
    "CATEGORY",
    "ALLOCATION",
    "CONTRIBUTIONS",
    "SETTLEMENT",
    "SALARY",
    "DEBT",
    "SUBSCRIPTION",
  ])
  reportType!: string;

  @ApiProperty({ description: "Saved filter/comparison configuration JSON object" })
  @IsObject()
  config!: Record<string, unknown>;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isShared?: boolean;
}
