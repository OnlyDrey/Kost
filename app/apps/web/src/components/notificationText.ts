type Translate = (nb: string, en: string) => string;

/** Server notifications carry a stable key and parameters; the wording lives here. */
export function notificationTitle(
  notice: { type: string; titleKey: string; params: Record<string, string> },
  t: Translate,
): string {
  const { expenseName = "", subscriptionName = "", actorName = "" } = notice.params;
  switch (notice.titleKey) {
    case "notifications.salaryChangedByAdmin":
      return t(`${actorName || "Administrator"} endret lønnen din`, `${actorName || "Administrator"} updated your salary`);
    case "notifications.expenseOverdue":
      return t(`Forfalt: ${expenseName}`, `Overdue: ${expenseName}`);
    case "notifications.expenseUpcoming":
      return t(`Forfaller snart: ${expenseName}`, `Due soon: ${expenseName}`);
    case "notifications.subscriptionRenewal":
      return t(`Abonnement fornyes: ${subscriptionName}`, `Subscription renews: ${subscriptionName}`);
    case "notifications.subscriptionCancellationDeadline":
      return t(`Oppsigelsesfrist: ${subscriptionName}`, `Cancellation deadline: ${subscriptionName}`);
    case "notifications.autoPayPayerInvalid":
      return t(`Automatisk betaling mangler gyldig betaler: ${expenseName}`, `Automatic payment has no valid payer: ${expenseName}`);
    case "notifications.backupFailed":
      return t("Automatisk sikkerhetskopi mislyktes", "The automatic backup failed");
    default:
      return notice.type;
  }
}
