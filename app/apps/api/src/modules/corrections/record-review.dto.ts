import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsString, Matches, MaxLength, MinLength } from "class-validator";

export const REVIEW_ACTIONS = ["RECORD", "REPLAN", "REPLAN_FORMER_END", "ADJUST", "DISMISS"] as const;
export type ReviewAction = (typeof REVIEW_ACTIONS)[number];

export class RecordReviewPreviewDto {
  @ApiProperty({ description: "Id of the item under review" })
  @IsString()
  @MaxLength(200)
  itemId!: string;

  @ApiProperty({ enum: REVIEW_ACTIONS })
  @IsIn(REVIEW_ACTIONS)
  action!: ReviewAction;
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
