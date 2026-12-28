import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";

export const REVIEW_ACTIONS = ["RECORD", "REPLAN", "REPLAN_FORMER_END", "ADJUST", "DISMISS"] as const;
export type ReviewAction = (typeof REVIEW_ACTIONS)[number];

export class ReviewShareDto {
  @ApiProperty()
  @IsString()
  @MaxLength(100)
  participantId!: string;

  @ApiProperty({ minimum: 0, maximum: 1000000, description: "Parts of the whole: 1 and 1 for equal shares, 60 and 40 for percent" })
  @IsInt()
  @Min(0)
  @Max(1000000)
  parts!: number;
}

export class RecordReviewPreviewDto {
  @ApiProperty({ description: "Id of the item under review" })
  @IsString()
  @MaxLength(200)
  itemId!: string;

  @ApiProperty({ enum: REVIEW_ACTIONS })
  @IsIn(REVIEW_ACTIONS)
  action!: ReviewAction;

  @ApiPropertyOptional({ type: [ReviewShareDto], description: "How to share a missed bill, only when the records of its own month cannot tell" })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ReviewShareDto)
  shares?: ReviewShareDto[];
}

export class RecordReviewDecisionDto extends RecordReviewPreviewDto {
  @ApiProperty({ description: "Fingerprint from the preview that was approved; any later change is refused" })
  @Matches(/^[0-9a-f]{64}$/)
  fingerprint!: string;

  @ApiProperty({ minLength: 5, maxLength: 500 })
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}
