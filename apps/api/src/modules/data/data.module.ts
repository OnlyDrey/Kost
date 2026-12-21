import { Module } from "@nestjs/common";
import { DataController } from "./data.controller";
import { DataManagementService } from "./data.service";

@Module({
  controllers: [DataController],
  providers: [DataManagementService],
  exports: [DataManagementService],
})
export class DataManagementModule {}
