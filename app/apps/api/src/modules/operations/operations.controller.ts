import { Body, Controller, HttpCode, HttpStatus, Post } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentAuth, type AuthContext } from "../../common/decorators";
import { ResolveOperationsDto } from "./operations.dto";
import { OperationsService } from "./operations.service";

@ApiTags("operations")
@Controller("operations")
export class OperationsController {
  constructor(private readonly service: OperationsService) {}

  // POST keeps the identifiers out of URLs and access logs. It answers only about the caller's own.
  @Post("resolve")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Look up unanswered operations; one not recorded is refused from then on" })
  resolve(@CurrentAuth() auth: AuthContext, @Body() dto: ResolveOperationsDto) {
    return this.service.resolve(auth, dto.keys);
  }
}
