import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentAuth, type AuthContext } from "../../common/decorators";
import {
  CreateAllocationRuleDto,
  CreateAllocationRuleVersionDto,
  PreviewAllocationDto,
} from "./allocation.dto";
import { AllocationRulesService } from "./allocation.service";

@ApiTags("allocation-rules")
@Controller("allocation-rules")
export class AllocationRulesController {
  constructor(private readonly service: AllocationRulesService) {}

  @Get()
  @ApiOperation({ summary: "List versioned allocation rules accessible in current scope" })
  list(@CurrentAuth() auth: AuthContext) {
    return this.service.list(auth);
  }

  @Post()
  @ApiOperation({ summary: "Create a versioned allocation rule" })
  create(@CurrentAuth() auth: AuthContext, @Body() dto: CreateAllocationRuleDto) {
    return this.service.create(auth, dto);
  }

  @Post(":id/versions")
  @ApiOperation({ summary: "Append a new effective-dated allocation rule version" })
  addVersion(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: CreateAllocationRuleVersionDto,
  ) {
    return this.service.addVersion(auth, id, dto);
  }

  @Post("preview")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Preview calculated shares and percentages without exposing private gross salaries" })
  preview(@CurrentAuth() auth: AuthContext, @Body() dto: PreviewAllocationDto) {
    return this.service.preview(auth, dto);
  }
}
