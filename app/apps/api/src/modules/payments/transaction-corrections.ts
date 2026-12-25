/**
 * Server-only reference types. Unlike the manual correction types they do not
 * change anyone's share: reconciliation applies them as the original
 * transaction was applied.
 */
export const PAYMENT_CORRECTION = "PAYMENT_AMOUNT";
export const SETTLEMENT_CORRECTION = "SETTLEMENT_AMOUNT";

export interface TransactionCorrectionDetails {
  previousAmountMinor: string;
  correctedAmountMinor: string;
  transactionDate: string;
  fromParticipantId?: string;
  toParticipantId?: string;
  contributionParticipantId?: string;
  principalDeltaMinor: string;
}

export const isTransactionCorrection = (referenceType: string) =>
  referenceType === PAYMENT_CORRECTION || referenceType === SETTLEMENT_CORRECTION;

export function transactionCorrectionDetails(correction: { metadataJson: string }): TransactionCorrectionDetails {
  return JSON.parse(correction.metadataJson) as TransactionCorrectionDetails;
}
