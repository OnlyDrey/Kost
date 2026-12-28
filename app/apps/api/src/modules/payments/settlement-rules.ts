import { HttpStatus } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";

/**
 * Whoever pays never says for the receiver that the money came. That holds for the person, whichever
 * role or account they use, and does not depend on whether the receiver can sign in (FR-042).
 */
export function assertNotPayer(auth: AuthContext, settlement: { fromParticipantId: string }): void {
  if (settlement.fromParticipantId === auth.participantId) {
    throw new DomainException(HttpStatus.FORBIDDEN, "PAYER_CANNOT_CONFIRM", "Whoever paid cannot confirm the settlement or change its amount for the receiver. Somebody else must.");
  }
}
