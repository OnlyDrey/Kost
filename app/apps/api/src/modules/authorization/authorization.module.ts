import { Global, Module } from "@nestjs/common";
import { AuthorizationGuard } from "./authorization.guard";
import { AuthorizationService } from "./authorization.service";
import { TemporaryAccessService } from "./temporary-access.service";

@Global()
@Module({
  providers: [AuthorizationService, AuthorizationGuard, TemporaryAccessService],
  exports: [AuthorizationService, AuthorizationGuard, TemporaryAccessService],
})
export class AuthorizationModule {}
