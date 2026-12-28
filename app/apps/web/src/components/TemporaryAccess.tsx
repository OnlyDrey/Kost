import { useEffect, useId, useState, type FormEvent } from "react";
import { Button, Chip, Field, Input, Select } from "@kost/ui";
import type { Person } from "@kost/contracts";
import type { RealBackendClient } from "../api/real-adapter";

type Translate = (nb: string, en: string) => string;
type Access = Awaited<ReturnType<RealBackendClient["getTemporaryAccess"]>>[number];

/** What an administrator can ask for, in the words both sides see. A private group is one thing to its owner. */
const AREAS: Array<{ id: string; modules: string[]; nb: string; en: string }> = [
  { id: "salary", modules: ["salaries"], nb: "Lønn", en: "Salary" },
  { id: "cards", modules: ["credit_cards"], nb: "Kredittkort", en: "Credit cards" },
  { id: "privateLoans", modules: ["private_loans"], nb: "Private lån", en: "Private loans" },
  { id: "privateGroup", modules: ["groups", "expenses", "loans"], nb: "Privat gruppe med regninger og lån", en: "Private group with bills and loans" },
  { id: "history", modules: ["audit"], nb: "Endringshistorikk", en: "Change history" },
];
const TONES: Record<Access["state"], "neutral" | "success" | "danger" | "warning"> = {
  PENDING: "warning", ACTIVE: "success", REJECTED: "danger", ENDED: "neutral", EXPIRED: "neutral",
};

/** Anything unknown belongs to a private group, so nothing is left out of what the owner reads. */
function areaNames(modules: string[], t: Translate): string {
  const group = AREAS.find((area) => area.id === "privateGroup")!;
  const areas = new Set(modules.map((module) => AREAS.find((area) => area.modules.includes(module)) ?? group));
  return [...areas].map((area) => t(area.nb, area.en)).join(", ") || t("ingen områder", "no areas");
}

/** Why an administrator can or cannot ask, by how the person's account is. The server decides. */
function explanation({ name, accessPolicy }: Person, t: Translate): string {
  switch (accessPolicy) {
    case "OWNER_APPROVAL":
      return t(`${name} har en aktiv konto og må godkjenne selv. Ingenting åpnes før det, og ingen andre kan godkjenne.`,
        `${name} has an active account and must approve it themselves. Nothing opens before that, and nobody else can approve.`);
    case "NO_ACCOUNT":
      return t(`${name} har aldri hatt en brukerkonto. Tilgangen åpnes derfor med en gang, med begrunnelsen og sluttiden du oppgir, og blir loggført. Den avsluttes når ${name} får en egen konto.`,
        `${name} has never had a user account. The access therefore opens at once, with the reason and the end you state, and is recorded. It ends when ${name} gets an account.`);
    case "DEACTIVATED":
      return t(`Kontoen til ${name} er deaktivert. Ingen kan åpne privatøkonomien. ${name} må få kontoen tilbake og godkjenne selv.`,
        `The account of ${name} is deactivated. Nobody can open their private finances. ${name} must have the account back and approve it themselves.`);
    case "NOT_ACTIVATED":
      return t(`${name} har en konto som ikke er tatt i bruk. ${name} må aktivere den og godkjenne selv.`,
        `${name} has an account that is not in use yet. ${name} must activate it and approve the access themselves.`);
    default:
      return t(`Det er ikke kjent om ${name} har hatt en brukerkonto før. Ingen kan derfor åpne privatøkonomien. Gi ${name} en konto, så kan ${name} godkjenne selv.`,
        `It is not known whether ${name} has had a user account before, so nobody can open their private finances. Give ${name} an account, and ${name} can approve it themselves.`);
  }
}

/**
 * Time-limited access to somebody's private finances. With a person: what an administrator can ask of
 * them. Without: requests to answer, access to one's own finances, and what one has asked for.
 */
export function TemporaryAccess({ client, me, person, date, onFail, onChanged, onSetSalary, t }: {
  client: RealBackendClient;
  me: { userId: string; participantId: string; isAdmin: boolean };
  person?: Person;
  date: (iso: string) => string;
  onFail: (error: unknown) => void;
  onChanged: (message: string) => void;
  onSetSalary?: (personId: string) => void;
  t: Translate;
}) {
  const [rows, setRows] = useState<Access[]>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [reason, setReason] = useState("");
  const [minutes, setMinutes] = useState("30");
  const [level, setLevel] = useState<Access["accessLevel"]>("READ");
  const [chosen, setChosen] = useState<string[]>(["salary"]);
  const formId = useId();
  useEffect(() => {
    const request = new AbortController();
    void client.getTemporaryAccess(request.signal)
      .then((loaded) => { if (!request.signal.aborted) { setRows(loaded); setFailed(false); } })
      .catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [client, revision]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      onChanged(done);
      return true;
    } catch (error) {
      onFail(error);
      return false;
    } finally {
      setBusy(false);
      setRevision((value) => value + 1);
    }
  };
  const levelText = (value: Access["accessLevel"]) => value === "WRITE" ? t("Lese og endre", "Read and change") : t("Bare lese", "Read only");
  const duration = (value: number) => value % 60 === 0
    ? value === 60 ? t("1 time", "1 hour") : t(`${value / 60} timer`, `${value / 60} hours`)
    : t(`${value} minutter`, `${value} minutes`);
  const stateText: Record<Access["state"], string> = {
    PENDING: t("Venter på svar", "Waiting for an answer"), ACTIVE: t("Åpen", "Open"), REJECTED: t("Avvist", "Rejected"),
    ENDED: t("Avsluttet", "Ended"), EXPIRED: t("Utløpt", "Expired"),
  };
  const endedText: Record<string, string> = {
    CANCELLED: t("Trukket av den som ba om den", "Withdrawn by the one who asked"),
    REPLACED: t("Erstattet av en ny forespørsel", "Replaced by a new request"),
    OWNER_DEACTIVATED: t("Kontoen til eieren ble deaktivert", "The owner's account was deactivated"),
    REQUESTER_CHANGED: t("Den som ba om den, er ikke lenger administrator", "The one who asked is no longer an administrator"),
    ACCOUNT_CREATED: t("Eieren fikk en egen konto", "The owner got an account"),
    RESTORED: t("Data ble gjenopprettet fra en sikkerhetskopi", "Data was restored from a backup"),
    POLICY_CHANGED: t("Reglene ble endret", "The rules were changed"),
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !person) return;
    const opensNow = person.accessPolicy === "NO_ACCOUNT";
    const isSent = await run(() => client.requestTemporaryAccess({
      targetParticipantId: person.id, reason: reason.trim(), durationMinutes: Number(minutes), accessLevel: level,
      scopeModules: AREAS.filter((area) => chosen.includes(area.id)).flatMap((area) => area.modules),
    }), opensNow ? t("Tilgangen er åpnet og loggført", "The access is open and recorded") : t("Forespørselen er sendt", "The request is sent"));
    if (isSent) setReason("");
  };

  const article = (row: Access) => {
    const isMine = row.person.id === me.participantId;
    const hasAsked = row.administrator.userId === me.userId;
    const title = isMine ? row.administrator.displayName : `${row.administrator.displayName} → ${row.person.displayName}`;
    const isOpen = row.state === "PENDING" || row.state === "ACTIVE";
    return (
      <article key={row.id} aria-label={`${title}: ${stateText[row.state]}`}>
        <div className="line">
          <span>
            <span className="temporary-access-head"><strong>{title}</strong><Chip tone={TONES[row.state]}>{stateText[row.state]}</Chip></span>
            <small>{levelText(row.accessLevel)}: {areaNames(row.scopeModules, t)}</small>
            <small>{t("Begrunnelse", "Reason")}: {row.reason}</small>
            {row.state === "PENDING" && <small className="muted">{t("Varer i", "Lasts for")} {duration(row.durationMinutes)} {t("fra godkjenningen", "from the approval")}</small>}
            {row.state === "ACTIVE" && <small className="muted">{t("Varer til", "Lasts until")} {date(row.expiresAt)}</small>}
            {row.isException && <small className="muted">{t("Åpnet uten godkjenning, fordi personen aldri hadde hatt en konto", "Opened without an approval, since the person had never had an account")}</small>}
            {row.answerReason && <small className="muted">{t("Svar", "Answer")}: {row.answerReason}</small>}
            {row.endedReason && endedText[row.endedReason] && <small className="muted">{endedText[row.endedReason]}</small>}
            <small className="muted">{date(row.endedAt ?? row.answeredAt ?? row.createdAt)}</small>
          </span>
        </div>
        {isOpen && (
          <div className="action-row">
            {isMine && !hasAsked && row.state === "PENDING" ? (
              <>
                <Button tone="primary" disabled={busy} onClick={() => void run(() => client.answerTemporaryAccess(row.id, "APPROVED"), t("Tilgangen er godkjent", "The access is approved"))}
                  aria-label={`${t("Godkjenn", "Approve")}: ${title}`}>{t("Godkjenn", "Approve")}</Button>
                <Button disabled={busy} onClick={() => void run(() => client.answerTemporaryAccess(row.id, "REJECTED"), t("Forespørselen er avvist", "The request is rejected"))}
                  aria-label={`${t("Avvis", "Reject")}: ${title}`}>{t("Avvis", "Reject")}</Button>
              </>
            ) : (
              <>
                {onSetSalary && hasAsked && row.state === "ACTIVE" && row.accessLevel === "WRITE" && row.scopeModules.includes("salaries") && (
                  <Button tone="primary" disabled={busy} onClick={() => onSetSalary(row.person.id)}
                    aria-label={t(`Definer lønn for ${row.person.displayName}`, `Set salary for ${row.person.displayName}`)}>{t("Definer lønn", "Set salary")}</Button>
                )}
                <Button disabled={busy} onClick={() => void run(() => client.endTemporaryAccess(row.id), t("Tilgangen er avsluttet", "The access has ended"))}
                  aria-label={`${row.state === "PENDING" ? t("Trekk forespørselen", "Withdraw the request") : t("Avslutt tilgangen", "End the access")}: ${title}`}>
                  {row.state === "PENDING" ? t("Trekk", "Withdraw") : t("Avslutt", "End")}</Button>
              </>
            )}
          </div>
        )}
      </article>
    );
  };
  const section = (heading: string, items: Access[], empty: string) => {
    const open = items.filter((row) => row.state === "PENDING" || row.state === "ACTIVE");
    const past = items.filter((row) => !open.includes(row)).slice(0, 10);
    return (
      <section className="repayment-plans" aria-label={heading}>
        <h3>{heading}</h3>
        {items.length === 0 && <p className="muted">{empty}</p>}
        {[...open, ...past].map(article)}
      </section>
    );
  };

  const asked = rows?.filter((row) => row.person.id === person?.id) ?? [];
  const askedList = rows && person && section(t("Forespørsler og tilganger", "Requests and access"), asked, t("Ingen ennå.", "None yet."));
  const isWaiting = asked.some((row) => row.state === "PENDING" || row.state === "ACTIVE");
  const canAsk = person?.accessPolicy === "OWNER_APPROVAL" || person?.accessPolicy === "NO_ACCOUNT";
  return (
    <div className="stack temporary-access">
      {person ? <p>{explanation(person, t)}</p> : (
        <p className="muted">{t(
          "En administrator må be om tilgang for å åpne privatøkonomien din i Kost, og bare du kan godkjenne. Du kan avslutte en tilgang når du vil. Deaktiveres kontoen din, avsluttes alle. Den som drifter serveren, har tilgang til databasen, sikkerhetskopiene og krypteringsnøkkelen og kan lese alt utenom Kost.",
          "An administrator must ask for access to open your private finances in Kost, and only you can approve. You can end an access whenever you like. If your account is deactivated, all of it ends. Whoever runs the server can reach the database, the backups and the encryption key, and can read everything outside Kost.",
        )}</p>
      )}
      {isWaiting && askedList}
      {person && canAsk && (
        <form className="stack" onSubmit={send} aria-label={t("Be om tilgang", "Ask for access")}>
          <Field label={t("Begrunnelse", "Reason")} helper={person.accessPolicy === "NO_ACCOUNT" ? t("Den lagres i historikken. Minst 5 tegn.", "It is kept in the history. At least 5 characters.")
            : t(`${person.name} kan lese den. Minst 5 tegn.`, `${person.name} can read it. At least 5 characters.`)}>
            <Input value={reason} minLength={5} maxLength={500} required onChange={(event) => setReason(event.target.value)} />
          </Field>
          <Field group label={t("Tilgang", "Access")}>
            <Select label={t("Tilgang", "Access")} value={level} onChange={(value) => setLevel(value === "WRITE" ? "WRITE" : "READ")}
              options={[{ value: "READ", label: levelText("READ") }, { value: "WRITE", label: levelText("WRITE") }]} />
          </Field>
          <Field group label={t("Varighet", "Duration")}>
            <Select label={t("Varighet", "Duration")} value={minutes} onChange={setMinutes}
              options={[15, 30, 60, 120, 240].map((value) => ({ value: String(value), label: duration(value) }))} />
          </Field>
          <fieldset>
            <legend>{t("Hva gjelder det?", "What is it for?")}</legend>
            {AREAS.map((area) => (
              <label className="check-row" key={area.id} htmlFor={`${formId}-${area.id}`}>
                <input id={`${formId}-${area.id}`} type="checkbox" checked={chosen.includes(area.id)}
                  onChange={(event) => setChosen((ids) => event.target.checked ? [...ids, area.id] : ids.filter((id) => id !== area.id))} />
                <span>{t(area.nb, area.en)}</span>
              </label>
            ))}
          </fieldset>
          <div className="form-actions">
            <Button tone="primary" type="submit" disabled={busy || !chosen.length || reason.trim().length < 5}>
              {person.accessPolicy === "NO_ACCOUNT" ? t("Åpne tilgang", "Open access") : t("Send forespørsel", "Send request")}
            </Button>
          </div>
        </form>
      )}
      {failed && <p role="alert" className="negative">{t("Kunne ikke hente tilgangene.", "Could not load the access.")}</p>}
      {!failed && !rows && <p className="muted" role="status">{t("Henter…", "Loading…")}</p>}
      {!isWaiting && askedList}
      {rows && !person && section(t("Tilgang til din privatøkonomi", "Access to your private finances"), rows.filter((row) => row.person.id === me.participantId), t("Ingen har bedt om tilgang.", "Nobody has asked for access."))}
      {rows && !person && me.isAdmin && section(t("Tilgang du har bedt om", "Access you have asked for"), rows.filter((row) => row.administrator.userId === me.userId), t("Du har ikke bedt om tilgang.", "You have not asked for access."))}
    </div>
  );
}
