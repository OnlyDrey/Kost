import { Body, Controller, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentAuth, type AuthContext } from "../../common/decorators";
import {
  CreateRegisterItemDto,
  UpdateRegisterItemDto,
  UploadRegisterArtworkDto,
} from "./registers.dto";
import { RegistersService } from "./registers.service";

@ApiTags("registers")
@Controller("registers")
export class RegistersController {
  constructor(private readonly service: RegistersService) {}

  @Get(":type")
  @ApiOperation({ summary: "List paginated register items (categories, vendors, methods; default 5 per page)" })
  list(
    @CurrentAuth() auth: AuthContext,
    @Param("type") type: string,
    @Query() query: { page?: string; pageSize?: string; search?: string; includeArchived?: string },
  ) {
    return this.service.list(auth, type, query);
  }

  @Post(":type")
  @ApiOperation({ summary: "Create a register item with validated artwork metadata" })
  create(
    @CurrentAuth() auth: AuthContext,
    @Param("type") type: string,
    @Body() dto: CreateRegisterItemDto,
  ) {
    return this.service.create(auth, type, dto);
  }

  @Patch(":type/:id")
  @ApiOperation({ summary: "Update or archive a register item" })
  update(
    @CurrentAuth() auth: AuthContext,
    @Param("type") type: string,
    @Param("id") id: string,
    @Body() dto: UpdateRegisterItemDto,
  ) {
    return this.service.update(auth, type, id, dto);
  }

  @Post(":type/:id/artwork")
  @ApiOperation({ summary: "Upload validated PNG/JPEG/WebP artwork image for a register item" })
  uploadArtwork(
    @CurrentAuth() auth: AuthContext,
    @Param("type") type: string,
    @Param("id") id: string,
    @Body() dto: UploadRegisterArtworkDto,
  ) {
    return this.service.uploadArtworkImage(auth, type, id, dto);
  }
}
