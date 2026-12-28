import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import {
  CurrentAuth,
  RequireReauth,
  type AuthContext,
} from "../../common/decorators";
import { AuthorizationService } from "../authorization/authorization.service";
import { RequestTemporaryAccessDto, ReviewTemporaryAccessDto } from "../authorization/temporary-access.dto";
import { TemporaryAccessService } from "../authorization/temporary-access.service";
import {
  AdminCreateUserDto,
  AdminUpdateUserDto,
  AssignUserRolesDto,
  CreateAccessGrantDto,
  CreateAccessRequestDto,
  CreateGroupDto,
  CreateParticipantAccountDto,
  CreateParticipantDto,
  CreatePrivateShareDto,
  CreateRoleDto,
  ReissueActivationDto,
  ReviewAccessRequestDto,
  UpdateGroupDto,
  UpdateHouseholdDto,
  UpdateHouseholdSettingsDto,
  UpdateParticipantDto,
  UpdatePreferencesDto,
  UpdateProfileDto,
  UpdateUserStatusDto,
  UploadAvatarDto,
  UpsertGroupMemberDto,
} from "./household.dto";
import { HouseholdService } from "./household.service";

@ApiTags("household-and-access")
@Controller()
export class HouseholdController {
  constructor(
    private readonly service: HouseholdService,
    private readonly authz: AuthorizationService,
    private readonly temporaryAccess: TemporaryAccessService,
  ) {}

  @Get("household")
  @ApiOperation({ summary: "Get household details and settings" })
  getHousehold(@CurrentAuth() auth: AuthContext) {
    return this.service.getHousehold(auth);
  }

  @Patch("household")
  @ApiOperation({ summary: "Update household name (admin)" })
  updateHousehold(@CurrentAuth() auth: AuthContext, @Body() dto: UpdateHouseholdDto) {
    return this.service.updateHousehold(auth, dto);
  }

  @Get("household/settings")
  @ApiOperation({ summary: "Get household display currency, time zone, and operational settings" })
  getSettings(@CurrentAuth() auth: AuthContext) {
    return this.service.getSettings(auth);
  }

  @Patch("household/settings")
  @ApiOperation({ summary: "Update household settings (admin only; currency symbol does not convert stored values)" })
  updateSettings(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: UpdateHouseholdSettingsDto,
  ) {
    return this.service.updateSettings(auth, dto);
  }

  @Get("me/preferences")
  @ApiOperation({ summary: "Get current user personal preferences" })
  getPreferences(@CurrentAuth() auth: AuthContext) {
    return this.service.getPreferences(auth);
  }

  @Patch("me/preferences")
  @ApiOperation({ summary: "Update current user personal preferences (language, theme, accent, dashboard layout)" })
  updatePreferences(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: UpdatePreferencesDto,
  ) {
    return this.service.updatePreferences(auth, dto);
  }

  @Patch("me/profile")
  @ApiOperation({ summary: "Update current user display name or email" })
  updateProfile(@CurrentAuth() auth: AuthContext, @Body() dto: UpdateProfileDto) {
    return this.service.updateProfile(auth, dto);
  }

  @Get("me/avatar")
  @ApiOperation({ summary: "Fetch current user profile avatar image" })
  async getAvatar(@CurrentAuth() auth: AuthContext, @Res() res: Response) {
    const avatar = await this.service.getAvatar(auth);
    res.setHeader("Content-Type", avatar.contentType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-cache");
    res.send(avatar.buffer);
  }

  @Put("me/avatar")
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: "Upload validated PNG/JPEG/WebP profile avatar (max 500 kB)" })
  uploadAvatar(@CurrentAuth() auth: AuthContext, @Body() dto: UploadAvatarDto) {
    return this.service.uploadAvatar(auth, dto);
  }

  @Delete("me/avatar")
  @ApiOperation({ summary: "Remove current user profile avatar" })
  deleteAvatar(@CurrentAuth() auth: AuthContext) {
    return this.service.deleteAvatar(auth);
  }

  // ---- Participants ----

  @Get("participants")
  @ApiOperation({ summary: "List household participants (paginated, default 5 per page)" })
  listParticipants(
    @CurrentAuth() auth: AuthContext,
    @Query() query: { page?: string; pageSize?: string; search?: string; includeArchived?: string },
  ) {
    return this.service.listParticipants(auth, query);
  }

  @Post("participants")
  @ApiOperation({ summary: "Create a participant (with or without login)" })
  createParticipant(@CurrentAuth() auth: AuthContext, @Body() dto: CreateParticipantDto) {
    return this.service.createParticipant(auth, dto);
  }

  @Patch("participants/:id")
  @ApiOperation({ summary: "Update participant display name" })
  updateParticipant(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: UpdateParticipantDto,
  ) {
    return this.service.updateParticipant(auth, id, dto);
  }

  @Post("participants/:id/archive")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Archive a participant preserving historical references" })
  archiveParticipant(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.archiveParticipant(auth, id);
  }

  @RequireReauth()
  @Delete("participants/:id")
  @ApiOperation({ summary: "Permanently delete an unused test participant (requires re-auth; rejects if history exists)" })
  deleteParticipant(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.deleteUnusedParticipant(auth, id);
  }

  @RequireReauth()
  @Post("participants/:id/account")
  @ApiOperation({ summary: "Create a login account for an existing participant and issue a one-time activation link (admin + re-auth)" })
  createParticipantAccount(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: CreateParticipantAccountDto,
  ) {
    return this.service.createParticipantAccount(auth, id, dto);
  }

  // ---- Users ----

  @Get("users/username-availability")
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({ summary: "Validate and check case-insensitive username availability (authenticated)" })
  checkUsernameAvailability(
    @CurrentAuth() auth: AuthContext,
    @Query("username") username?: string,
    @Query("excludeUserId") excludeUserId?: string,
  ) {
    return this.service.checkUsernameAvailability(auth, username ?? "", excludeUserId);
  }

  @Get("users")
  @ApiOperation({ summary: "List user accounts (admin)" })
  listUsers(
    @CurrentAuth() auth: AuthContext,
    @Query() query: { page?: string; pageSize?: string; search?: string },
  ) {
    return this.service.listUsers(auth, query);
  }

  @RequireReauth()
  @Post("users")
  @ApiOperation({ summary: "Add a person with a login account and issue a one-time activation link (admin + re-auth)" })
  createUser(@CurrentAuth() auth: AuthContext, @Body() dto: AdminCreateUserDto) {
    return this.service.adminCreateUser(auth, dto);
  }

  @RequireReauth()
  @Patch("users/:id")
  @ApiOperation({ summary: "Admin updates a user's username or email (requires re-auth)" })
  updateUser(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: AdminUpdateUserDto,
  ) {
    return this.service.adminUpdateUser(auth, id, dto);
  }

  @RequireReauth()
  @Post("users/:id/activation/reissue")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Reissue a one-time account activation link for a pending user account (admin + re-auth)" })
  reissueActivation(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: ReissueActivationDto,
  ) {
    return this.service.reissueAccountActivation(auth, id, dto ?? {});
  }

  @RequireReauth()
  @Post("users/:id/activation/revoke")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Revoke pending activation credentials for an unactivated user account (admin + re-auth)" })
  revokeActivation(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.revokeAccountActivation(auth, id);
  }

  @RequireReauth()
  @Patch("users/:id/status")
  @ApiOperation({ summary: "Activate or deactivate a user account (requires re-auth; protects last admin; revokes sessions)" })
  updateUserStatus(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: UpdateUserStatusDto,
  ) {
    return this.service.updateUserStatus(auth, id, dto);
  }

  @RequireReauth()
  @Put("users/:id/roles")
  @ApiOperation({ summary: "Assign roles to a user (requires re-auth; protects last admin)" })
  assignRoles(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: AssignUserRolesDto,
  ) {
    return this.service.assignUserRoles(auth, id, dto);
  }

  // ---- Financial Groups ----

  @Get("groups")
  @ApiOperation({ summary: "List accessible financial groups (scoped)" })
  listGroups(@CurrentAuth() auth: AuthContext) {
    return this.service.listGroups(auth);
  }

  @Post("groups")
  @ApiOperation({ summary: "Create a shared or private financial group" })
  createGroup(@CurrentAuth() auth: AuthContext, @Body() dto: CreateGroupDto) {
    return this.service.createGroup(auth, dto);
  }

  @Get("groups/:id")
  @ApiOperation({ summary: "Get financial group detail (enforces private/group isolation)" })
  getGroup(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.getGroup(auth, id);
  }

  @Patch("groups/:id")
  @ApiOperation({ summary: "Update financial group settings" })
  updateGroup(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: UpdateGroupDto,
  ) {
    return this.service.updateGroup(auth, id, dto);
  }

  @Post("groups/:id/members")
  @ApiOperation({ summary: "Add or update a participant's membership in a shared group" })
  upsertGroupMember(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: UpsertGroupMemberDto,
  ) {
    return this.service.upsertGroupMember(auth, id, dto);
  }

  // ---- Roles, Grants, Requests & Temporary Admin Access ----

  @Get("roles")
  @ApiOperation({ summary: "List built-in and custom roles with permission grants" })
  listRoles(@CurrentAuth() auth: AuthContext) {
    return this.service.listRoles(auth);
  }

  @RequireReauth()
  @Post("roles")
  @ApiOperation({ summary: "Create a custom role with ALLOW/DENY grants (admin)" })
  createRole(@CurrentAuth() auth: AuthContext, @Body() dto: CreateRoleDto) {
    return this.service.createRole(auth, dto);
  }

  @Get("access/grants")
  @ApiOperation({ summary: "List individual access grants, or those in force in one shared group (admin or the group's manager)" })
  listAccessGrants(
    @CurrentAuth() auth: AuthContext,
    @Query("userId") userId?: string,
    @Query("groupId") groupId?: string,
  ) {
    return this.service.listAccessGrants(auth, userId, groupId);
  }

  @RequireReauth()
  @Post("access/grants")
  @ApiOperation({ summary: "Give or deny another member access to one area of a shared group, or of the household (admin) (requires re-auth)" })
  createAccessGrant(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateAccessGrantDto,
  ) {
    return this.service.createAccessGrant(auth, dto);
  }

  @RequireReauth()
  @Delete("access/grants/:id")
  @ApiOperation({ summary: "Revoke an access grant" })
  revokeAccessGrant(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.revokeAccessGrant(auth, id);
  }

  @Get("access/requests")
  @ApiOperation({ summary: "List access requests" })
  listAccessRequests(@CurrentAuth() auth: AuthContext) {
    return this.service.listAccessRequests(auth);
  }

  @Post("access/requests")
  @ApiOperation({ summary: "Request access to a group or module" })
  createAccessRequest(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateAccessRequestDto,
  ) {
    return this.service.createAccessRequest(auth, dto);
  }

  @RequireReauth()
  @Post("access/requests/:id/review")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Approve or reject someone else's access request, under the rules for grants (requires re-auth)" })
  reviewAccessRequest(
    @CurrentAuth() auth: AuthContext,
    @Param("id") id: string,
    @Body() dto: ReviewAccessRequestDto,
  ) {
    return this.service.reviewAccessRequest(auth, id, dto);
  }

  @Get("access/effective")
  @ApiOperation({ summary: "Inspect effective permissions for current user or specified user (admin)" })
  getEffectivePermissions(
    @CurrentAuth() auth: AuthContext,
    @Query("userId") userId?: string,
  ) {
    const targetUserId = auth.isAdmin && userId ? userId : auth.userId;
    return this.authz.getEffectivePermissions(targetUserId, auth.householdId);
  }

  @Get("access/temporary-admin")
  @ApiOperation({ summary: "Temporary access to private finances: an administrator sees the household's, others what concerns them" })
  listTemporaryAccess(@CurrentAuth() auth: AuthContext) {
    return this.temporaryAccess.list(auth);
  }

  @RequireReauth()
  @Post("access/temporary-admin")
  @ApiOperation({ summary: "Ask to open one person's private finances for a while. Waits for that person; open at once only for somebody who has never had an account (requires re-auth)" })
  requestTemporaryAccess(@CurrentAuth() auth: AuthContext, @Body() dto: RequestTemporaryAccessDto) {
    return this.temporaryAccess.request(auth, dto);
  }

  @Delete("access/temporary-admin/:id")
  @ApiOperation({ summary: "End temporary access, or withdraw the request, at once: the person concerned or an administrator" })
  revokeTemporaryAccess(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.temporaryAccess.revoke(auth, id);
  }

  @RequireReauth()
  @Post("access/temporary-admin/:id/review")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Approve or reject temporary access to one's own private finances. Nobody else can (requires re-auth)" })
  reviewTemporaryAccess(@CurrentAuth() auth: AuthContext, @Param("id") id: string, @Body() dto: ReviewTemporaryAccessDto) {
    return this.temporaryAccess.review(auth, id, dto);
  }

  @Get("access/private-shares")
  @ApiOperation({ summary: "List owner-controlled read-only private shares granted by the current user (PD-07)" })
  listPrivateShares(@CurrentAuth() auth: AuthContext) {
    return this.service.listPrivateShares(auth);
  }

  @RequireReauth()
  @Post("access/private-shares")
  @ApiOperation({ summary: "Grant owner-controlled read-only access to a private financial resource (PD-07)" })
  createPrivateShare(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreatePrivateShareDto,
  ) {
    return this.service.createPrivateShare(auth, dto);
  }

  @Delete("access/private-shares/:id")
  @ApiOperation({ summary: "Immediately revoke an owner-controlled private share (PD-07)" })
  revokePrivateShare(@CurrentAuth() auth: AuthContext, @Param("id") id: string) {
    return this.service.revokePrivateShare(auth, id);
  }
}
