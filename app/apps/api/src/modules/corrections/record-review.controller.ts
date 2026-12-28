import { Body, Controller, Get, HttpCode, HttpStatus, Post } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentAuth, type AuthContext } from "../../common/decorators";
import { RecordReviewDecisionDto, RecordReviewPreviewDto } from "./record-review.dto";
import { RecordReviewService } from "./record-review.service";

@ApiTags("record-review")
@Controller("record-review")
export class RecordReviewController {
  constructor(private readonly service: RecordReviewService) {}

  @Get()
  @ApiOperation({ summary: "List earlier records that look wrong, for the groups the user can change" })
  list(@CurrentAuth() auth: AuthContext) {
    return this.service.list(auth);
  }

  @Post("preview")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Show exactly what a decision would change, without changing it" })
  preview(@CurrentAuth() auth: AuthContext, @Body() dto: RecordReviewPreviewDto) {
    return this.service.preview(auth, dto);
  }

  @Post("decisions")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Carry out a previewed decision once, in the open month" })
  decide(@CurrentAuth() auth: AuthContext, @Body() dto: RecordReviewDecisionDto) {
    return this.service.decide(auth, dto);
  }
}
