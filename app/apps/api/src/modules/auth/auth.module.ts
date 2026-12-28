import { Module } from "@nestjs/common";
import { ActivationService } from "./activation.service";
import { AccountRecoveryService } from "./account-recovery.service";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { SessionAuthGuard } from "./session.guard";
import { SignInThrottle } from "./sign-in-throttle";
import { SetupController } from "./setup.controller";

@Module({
  controllers: [SetupController, AuthController],
  providers: [AuthService, AccountRecoveryService, ActivationService, SessionAuthGuard, SignInThrottle],
  exports: [AuthService, AccountRecoveryService, ActivationService, SessionAuthGuard],
})
export class AuthModule {}
