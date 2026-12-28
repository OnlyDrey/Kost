type Translate = (nb: string, en: string) => string;

/** Server notifications carry a stable key and parameters; the wording lives here. */
export function notificationTitle(
  notice: { type: string; titleKey: string; params: Record<string, string> },
  t: Translate,
): string {
  const { expenseName = "", subscriptionName = "", actorName = "", personName = "", adminName = t("En administrator", "An administrator") } = notice.params;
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
    case "notifications.recoveryCodeMade":
      return t(`${adminName} har laget en lenke for gjenoppretting av kontoen din`, `${adminName} has made a recovery link for your account`);
    case "notifications.recoveryCancelled":
      return t(`${adminName} stoppet gjenopprettingen av kontoen din`, `${adminName} stopped the recovery of your account`);
    case "notifications.recoveryCompleted":
      return t("Kontoen din ble gjenopprettet, og alle enheter ble logget ut", "Your account was recovered, and every device was signed out");
    case "notifications.coverProposed":
      return t(`${actorName} foreslår en dekning som du må bekrefte`, `${actorName} proposes a cover that you must confirm`);
    case "notifications.coverChanged":
      return t("Et forslag om dekning er endret og må bekreftes på nytt", "A proposed cover has changed and must be confirmed again");
    case "notifications.coverConfirmed":
      return t("En dekning er bekreftet av begge og registrert", "A cover was confirmed by both and recorded");
    case "notifications.coverRejected":
      return t(`${actorName} avviste en dekning`, `${actorName} rejected a cover`);
    case "notifications.coverCancelled":
      return t(`${actorName} trakk et forslag om dekning`, `${actorName} withdrew a proposed cover`);
    case "notifications.coverReversalProposed":
      return t(`${actorName} foreslår å ta tilbake en dekning som du må bekrefte`, `${actorName} proposes to take back a cover, which you must confirm`);
    case "notifications.coverReversalChanged":
      return t("Et forslag om å ta tilbake en dekning er endret og må bekreftes på nytt", "A proposal to take back a cover has changed and must be confirmed again");
    case "notifications.coverReversalConfirmed":
      return t("Begge har bekreftet, og en dekning er tatt tilbake", "Both have confirmed, and a cover has been taken back");
    case "notifications.coverReversalRejected":
      return t(`${actorName} avviste å ta tilbake en dekning`, `${actorName} rejected taking back a cover`);
    case "notifications.coverReversalCancelled":
      return t(`${actorName} trakk et forslag om å ta tilbake en dekning`, `${actorName} withdrew a proposal to take back a cover`);
    case "notifications.coverReversalInvalid":
      return t("Et forslag om å ta tilbake en dekning gjelder ikke lenger", "A proposal to take back a cover is no longer valid");
    case "notifications.accessRequested":
      return t(`${actorName} ber om tilgang til privatøkonomien din`, `${actorName} asks for access to your private finances`);
    case "notifications.accessApproved":
      return t(`${personName} godkjente tilgangen du ba om`, `${personName} approved the access you asked for`);
    case "notifications.accessRejected":
      return t(`${personName} avviste tilgangen du ba om`, `${personName} rejected the access you asked for`);
    case "notifications.accessEnded":
      return t(`Tilgangen din til privatøkonomien til ${personName} er avsluttet`, `Your access to the private finances of ${personName} has ended`);
    default:
      return notice.type;
  }
}
