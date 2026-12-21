import { Global, Module } from "@nestjs/common";
import { AuthorizationGuard } from "./authorization.guard";
import { AuthorizationService } from "./authorization.service";

@Global()
@Module({
  providers: [AuthorizationService, AuthorizationGuard],
  exports: [AuthorizationService, AuthorizationGuard],
})
export class AuthorizationModule {}
