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
  GROUP_ACCESS_DENIED: ["Du har ikke tilgang til denne gruppen.", "You do not have access to this group."],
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
