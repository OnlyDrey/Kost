import { ApiError } from "./http-client";

type Translate = (nb: string, en: string) => string;

/** Stable API codes mapped to what the user can do about them. */
const messages: Record<string, [nb: string, en: string]> = {
  BACKEND_UNREACHABLE: ["Får ikke kontakt med serveren. Skjemaet er beholdt; prøv igjen.", "Cannot reach the server. Your entries are kept; try again."],
  REQUEST_INTERRUPTED: ["Svaret uteble. Prøv igjen; samme endring lagres ikke to ganger.", "No response. Try again; the same change is not saved twice."],
  INVALID_RESPONSE: ["Serveren ga et ugyldig svar. Prøv igjen om litt.", "The server returned an invalid response. Try again shortly."],
  BACKUP_ENCRYPTION_KEY_MISSING: ["Serveren mangler krypteringsnøkkelen. Sett BACKUP_ENCRYPTION_KEY, eller slå av kryptering.", "The server has no encryption key. Set BACKUP_ENCRYPTION_KEY, or turn encryption off."],
  BACKUP_KEY_UNKNOWN: ["Ingen av de oppsatte nøklene kan åpne denne sikkerhetskopien.", "None of the configured keys can open this backup."],
  BACKUP_ARCHIVE_DAMAGED: ["Sikkerhetskopien er skadet eller endret.", "The backup is damaged or has been changed."],
  VERSION_CONFLICT: ["Noen andre har endret dette. Se siste versjon før du lagrer.", "Someone else changed this. Review the latest version before saving."],
  UNIQUE_CONFLICT: ["Det finnes allerede en oppføring med samme verdi.", "An entry with the same value already exists."],
  FORBIDDEN: ["Du har ikke tilgang til å gjøre dette.", "You do not have permission to do this."],
  REAUTH_REQUIRED: ["Bekreft passordet ditt og prøv igjen.", "Confirm your password and try again."],
  CSRF_TOKEN_INVALID: ["Økten er utdatert. Last inn siden på nytt.", "Your session is out of date. Reload the page."],
  MAINTENANCE_MODE: ["Vedlikehold pågår. Prøv igjen om litt.", "Maintenance is in progress. Try again shortly."],
  RATE_LIMITED: ["For mange forsøk. Vent litt før du prøver igjen.", "Too many attempts. Wait a moment before trying again."],
  VALIDATION_ERROR: ["Noen felt er ugyldige. Kontroller verdiene.", "Some fields are invalid. Check the values."],
  PAYLOAD_TOO_LARGE: ["Innholdet er for stort.", "The content is too large."],
  ORIGIN_NOT_ALLOWED: ["Serveren godtar ikke denne adressen. Kontroller oppsettet.", "The server does not accept this address. Check the setup."],
  PAYMENT_EXCEEDS_OUTSTANDING: ["Beløpet er større enn det som gjenstår på regningen.", "The amount is larger than what is still owed on the bill."],
  ACTIVE_PERIOD_CHANGED: ["Den åpne måneden er endret. Last inn på nytt og registrer igjen.", "The open month has changed. Reload and register again."],
  NO_ACTIVE_PERIOD_FOR_PAYMENT: ["Åpne en måned før betalingen registreres.", "Open a month before recording the payment."],
  PERIOD_CLOSED: ["Måneden er avsluttet og kan ikke endres.", "The month is closed and cannot be changed."],
  PERIOD_NOT_OPEN: ["Måneden er ikke åpen.", "The month is not open."],
  ACTIVE_PERIOD_EXISTS: ["Avslutt den åpne måneden først.", "Close the open month first."],
  NO_ACTIVE_PERIOD_FOR_CORRECTION: ["Åpne en måned før du registrerer en korreksjon.", "Open a month before recording a correction."],
  TRANSACTION_CHANGED: ["Transaksjonen er endret etter kontrollen. Se de nye verdiene og kontroller på nytt.", "The transaction changed after the review. Check the new values and review again."],
  NOTHING_TO_CORRECT: ["Verdiene er de samme som før.", "The values are the same as before."],
  PARTIAL_LOAN_PRINCIPAL_REQUIRED: ["Oppgi hvor mye av beløpet som er avdrag på lånet.", "State how much of the amount is principal on the loan."],
  RECIPIENT_CONFIRMATION_REQUIRED: ["Bare mottakeren kan bekrefte eller korrigere dette oppgjøret.", "Only the recipient can confirm or correct this settlement."],
  PAYMENT_HAS_CORRECTIONS: ["Betalingen er korrigert. Korriger den på nytt i stedet for å reversere den.", "This payment has been corrected. Correct it again instead of reversing it."],
  CHECKLIST_CHANGED: ["Kontrollisten er endret. Gå gjennom den på nytt.", "The checklist changed. Review it again."],
  IDEMPOTENCY_KEY_REUSED: ["Denne innsendingen er allerede brukt. Lukk skjemaet og prøv på nytt.", "This submission was already used. Close the form and try again."],
  OPERATION_ABANDONED: ["Denne lagringen ble satt til side og kan ikke sendes på nytt. Sjekk listen, og legg det inn på nytt om det mangler.", "This save was set aside and cannot be sent again. Check the list, then enter it again if it is missing."],
  EXTRA_REPAYMENT_EXCEEDS_BALANCE: ["Avdraget er større enn restgjelden.", "The repayment is larger than the remaining debt."],
  REPAYMENT_EXCEEDS_CARRIED_DEBT: ["Nedbetalingen er større enn den videreførte gjelden.", "The repayment is larger than the carried debt."],
  TERM_PAYMENT_BELOW_INTEREST: ["Terminbeløpet dekker ikke renter og gebyr. Velg å endre terminbeløpet.", "The installment does not cover interest and fees. Choose to change the installment."],
  PARTICIPANT_NOT_IN_GROUP: ["Alle deltakere må tilhøre gruppen.", "Every participant must belong to the group."],
  TEMPLATE_FIELD_FIXED: ["Gruppe og intervall kan ikke endres. Stopp malen og lag en ny.", "The group and the interval cannot be changed. Stop the template and create a new one."],
  UNSUPPORTED_EDIT: ["Dette kan ikke redigeres. Ta det tilbake og registrer på nytt, eller bruk en egen handling.", "This cannot be edited. Take it back and record it again, or use a separate action."],
  CONTRIBUTION_FROM_PAYMENT: ["Innbetalingen hører til en betaling. Reverser betalingen i stedet.", "The contribution belongs to a payment. Reverse the payment instead."],
  CONTRIBUTION_ALREADY_REVERSED: ["Innbetalingen er allerede tatt tilbake.", "The contribution has already been taken back."],
  COVER_ALREADY_REVERSED: ["Dekningen er allerede tatt tilbake.", "The cover has already been taken back."],
  ONLY_LATEST_PERIOD_REOPENS: ["Bare den siste avsluttede måneden kan gjenåpnes. Rett eldre måneder med en korreksjon i den åpne måneden.", "Only the latest closed month can be reopened. Correct older months in the open month."],
  PERIOD_OUT_OF_ORDER: ["Måneder må åpnes i rekkefølge.", "Months must be opened in order."],
  NO_OPEN_PERIOD: ["Åpne en måned først.", "Open a month first."],
  EXPENSE_HAS_PAYMENTS: ["Regningen har betalinger. Reverser dem først.", "The bill has payments. Reverse them first."],
  EXPENSE_HAS_CORRECTIONS: ["Regningen er rettet i en senere måned og kan ikke endres her.", "The bill was corrected in a later month and cannot be changed here."],
  EXPENSE_CANCELLED: ["Regningen er allerede kansellert.", "The bill is already cancelled."],
  LOAN_BILL_SPLIT_REQUIRED: ["Oppgi avdrag, renter og gebyr for lånet.", "State the loan's principal, interest and fee."],
  LOAN_BREAKDOWN_SUM_MISMATCH: ["Avdrag, renter og gebyr må til sammen bli beløpet.", "Principal, interest and fee must add up to the amount."],
  LOAN_REPAYMENT_AMOUNT_FIXED: ["Avdraget er allerede trukket fra gjelden. Kanseller regningen og registrer avdraget på nytt.", "The repayment is already deducted from the debt. Cancel the bill and record the repayment again."],
  LOAN_NOT_ACTIVE: ["Lånet er avsluttet eller refinansiert.", "The loan has ended or been refinanced."],
  LOAN_CHANGE_AFTER_END: ["Endringen starter etter siste termin på lånet.", "The change begins after the loan's last installment."],
  LOAN_BILL_UNPAID: ["Lånet har en ubetalt termin. Betal eller kanseller den før refinansiering.", "The loan has an unpaid installment. Pay or cancel it before refinancing."],
  DEFERRAL_MONTH_SETTLED: ["Avdragsfriheten starter i en måned som er avsluttet eller betalt. Velg en senere måned.", "The deferral begins in a month that is closed or paid. Choose a later month."],
  DEFERRAL_OVERLAPS: ["Lånet har allerede avdragsfrihet i en av månedene.", "The loan is already deferred in one of the months."],
  PRINCIPAL_EXCEEDS_LOAN_BALANCE: ["Avdraget er større enn det som gjenstår av lånet.", "The principal is larger than what is left of the loan."],
  REVIEW_ITEM_CHANGED: ["Registreringene er endret siden kontrollen. Kontroller på nytt.", "The records changed after the review. Review again."],
  REVIEW_ITEM_DECIDED: ["Dette er allerede avgjort.", "This has already been decided."],
  REVIEW_ITEM_NOT_FOUND: ["Dette trenger ikke lenger en avgjørelse.", "This no longer needs a decision."],
  GROUP_ACCESS_DENIED: ["Du har ikke tilgang til denne gruppen.", "You do not have access to this group."],
  SIGN_IN_UNAVAILABLE: ["Innlogging er ikke tilgjengelig akkurat nå. Prøv igjen om litt.", "Sign-in is not available right now. Try again shortly."],
  ALLOCATION_CHANGE_FORBIDDEN: ["Du har ikke tillatelse til å endre fordelingen her. Be en administrator eller den som styrer gruppen.", "You do not have permission to change the allocation here. Ask an administrator or the group's manager."],
  ALLOCATION_DATE_CLOSED: ["Endringen kan ikke starte i en avsluttet måned. Velg en dato i en åpen måned.", "The change cannot start in a closed month. Choose a date in an open month."],
  INVALID_ALLOCATION_RULE: ["Regelen kan ikke brukes i denne gruppen. Velg en annen.", "The rule cannot be used in this group. Choose another."],
  GRANT_EXCEEDS_OWN_ACCESS: ["Du kan bare gi tilgang som du selv har.", "You can only give access that you have yourself."],
  ALLOCATION_RULE_REQUIRED: ["Velg en fordelingsregel.", "Choose an allocation rule."],
  SALARY_EMPLOYMENT_EXPIRED: ["Et lønnsgrunnlag er utløpt og må oppdateres.", "A salary basis has expired and must be updated."],
};

export function errorMessage(error: unknown, t: Translate): string {
  const detail = error instanceof Error ? error.message : String(error);
  if (!(error instanceof ApiError)) return detail;
  const known = messages[error.code];
  if (known) return t(...known);
  // Unmapped codes keep the server's explanation rather than hiding what went wrong.
  return t(`Handlingen kunne ikke fullføres. Melding fra serveren: ${detail}`, detail);
}
