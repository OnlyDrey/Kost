import type { PrismaService } from "../../prisma/prisma.service";
import { PAYMENT_CORRECTION, transactionCorrectionDetails } from "./transaction-corrections";

export interface EffectivePayment {
  id: string;
  amountMinor: bigint;
  isReversed: boolean;
  loanPrincipalMinor?: bigint | null;
  /** Set when a later correction changed what the payment is worth. */
  correctedAmountMinor?: bigint;
  correctedPrincipalMinor?: bigint;
}

type Reader = Pick<ReturnType<PrismaService["current"]>, "periodCorrection">;

/** Adds to each payment what later corrections made of it. The recorded values are left as they are. */
export async function withCorrections<T extends { id: string; amountMinor: bigint; loanPrincipalMinor?: bigint | null }>(
  prisma: Reader,
  payments: T[],
): Promise<Array<T & { correctedAmountMinor?: bigint; correctedPrincipalMinor?: bigint }>> {
  if (payments.length === 0) return [];
  const corrections = await prisma.periodCorrection.findMany({
    where: { referenceType: PAYMENT_CORRECTION, referenceId: { in: payments.map((p) => p.id) } },
  });
  return payments.map((payment) => {
    const own = corrections.filter((c) => c.referenceId === payment.id);
    if (own.length === 0) return payment;
    return {
      ...payment,
      correctedAmountMinor: own.reduce((sum, c) => sum + c.deltaMinor, payment.amountMinor),
      correctedPrincipalMinor: own.reduce(
        (sum, c) => sum + BigInt(transactionCorrectionDetails(c).principalDeltaMinor),
        payment.loanPrincipalMinor ?? 0n,
      ),
    };
  });
}

/** The same for the payments of many bills, in one read. */
export async function expensesWithCorrections<P extends { id: string; amountMinor: bigint; loanPrincipalMinor?: bigint | null }, E extends { payments: P[] }>(
  prisma: Reader,
  expenses: E[],
): Promise<E[]> {
  const corrected = new Map(
    (await withCorrections(prisma, expenses.flatMap((e) => e.payments))).map((p) => [p.id, p]),
  );
  return expenses.map((e) => ({ ...e, payments: e.payments.map((p) => corrected.get(p.id)!) }));
}

/** What a bill has been paid: reversed payments count for nothing, corrected ones for their new amount. */
export const paidTotal = (payments: EffectivePayment[]) =>
  payments.reduce((sum, p) => (p.isReversed ? sum : sum + (p.correctedAmountMinor ?? p.amountMinor)), 0n);

export const postedPrincipal = (payments: EffectivePayment[]) =>
  payments.reduce((sum, p) => (p.isReversed ? sum : sum + (p.correctedPrincipalMinor ?? p.loanPrincipalMinor ?? 0n)), 0n);
