import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsArray, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from "class-validator";

export class RequestTemporaryAccessDto {
  @ApiProperty()
  @IsString()
  targetParticipantId!: string;

  @ApiProperty({ minLength: 5, maxLength: 500 })
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;

  @ApiProperty({ description: "How many minutes the access lasts, from when it is approved" })
  @IsInt()
  @Min(5)
  @Max(240)
  durationMinutes!: number;

  @ApiPropertyOptional({ enum: ["READ", "WRITE"], default: "READ", description: "WRITE covers reading too" })
  @IsOptional()
  @IsIn(["READ", "WRITE"])
  accessLevel?: "READ" | "WRITE";

  @ApiPropertyOptional({ type: [String], description: "Areas the access is for, such as salaries, credit_cards, private_loans, groups, expenses or audit" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  scopeModules?: string[];
}

export class ReviewTemporaryAccessDto {
  @ApiProperty({ enum: ["APPROVED", "REJECTED"] })
  @IsIn(["APPROVED", "REJECTED"])
  decision!: "APPROVED" | "REJECTED";

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
