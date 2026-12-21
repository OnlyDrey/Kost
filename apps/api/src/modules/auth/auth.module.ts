import { Module } from "@nestjs/common";
import { ActivationService } from "./activation.service";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { SessionAuthGuard } from "./session.guard";
import { SetupController } from "./setup.controller";

@Module({
  controllers: [SetupController, AuthController],
  providers: [AuthService, ActivationService, SessionAuthGuard],
  exports: [AuthService, ActivationService, SessionAuthGuard],
})
export class AuthModule {}
