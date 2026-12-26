import { Injectable } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { resolveFinancialIntents } from "../../common/financial-intent";
import { Atomic, PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class OperationsService {
  constructor(readonly store: PrismaService) {}

  /** PD-21: tells the account that sent an operation whether it was recorded. Nothing is replayed. */
  @Atomic
  async resolve(auth: AuthContext, keys: string[]) {
    return { operations: await resolveFinancialIntents(this.store.current(), auth, keys) };
  }
}
