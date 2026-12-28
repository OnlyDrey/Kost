// @vitest-environment jsdom
/** What each side of an access request sees and can do. The server decides; the screen says so (PD-IPA-17 to PD-IPA-21). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Person } from "@kost/contracts";
import { ApiError } from "./api/http-client";
import { codeMessage } from "./api/error-messages";
import type { RealBackendClient } from "./api/real-adapter";
import { notificationTitle } from "./components/notificationText";
import { TemporaryAccess } from "./components/TemporaryAccess";

afterEach(cleanup);
const nb = (text: string) => text;
const english = (_: string, text: string) => text;
type Row = Awaited<ReturnType<RealBackendClient["getTemporaryAccess"]>>[number];

const admin = { userId: "u-admin", participantId: "p-admin", isAdmin: true };
const owner = { userId: "u-owner", participantId: "p-owner", isAdmin: false };
const row = (more: Partial<Row> = {}): Row => ({
  id: "a1", state: "PENDING", accessLevel: "WRITE", scopeModules: ["salaries", "groups", "expenses", "loans"], reason: "Synthetic support", durationMinutes: 60, isException: false,
  createdAt: "2026-12-20", expiresAt: "2026-12-27", answeredAt: null, answerReason: null, endedAt: null, endedReason: null,
  administrator: { userId: "u-admin", displayName: "Fixture admin" }, person: { id: "p-owner", displayName: "Fixture owner" }, ...more,
});
const person = (accessPolicy: Person["accessPolicy"]) => ({ id: "p-owner", name: "Fixture", accessPolicy, role: "Member", username: "", salary: 0, tax: 0, components: [], active: true }) as Person;
const setup = (rows: Row[], props: Partial<Parameters<typeof TemporaryAccess>[0]> = {}) => {
  const client = {
    getTemporaryAccess: vi.fn(async () => rows), requestTemporaryAccess: vi.fn(async () => undefined),
    answerTemporaryAccess: vi.fn(async () => undefined), endTemporaryAccess: vi.fn(async () => undefined),
  };
  const handlers = { onFail: vi.fn(), onChanged: vi.fn(), onSetSalary: vi.fn() };
  render(<TemporaryAccess client={client as unknown as RealBackendClient} me={owner} date={(iso) => iso} t={nb} {...handlers} {...props} />);
  return { client, ...handlers };
};

describe("temporary access to private finances", () => {
  it("shows the owner who asks, for what, why and for how long, and lets only them answer", async () => {
    const { client, onChanged } = setup([row()]);
    const request = await screen.findByRole("article", { name: "Fixture admin: Venter på svar" });
    for (const text of ["Lese og endre: Lønn, Privat gruppe med regninger og lån", "Begrunnelse: Synthetic support", "Varer i 1 time fra godkjenningen"]) expect(within(request).getByText(text)).toBeTruthy();
    fireEvent.click(within(request).getByRole("button", { name: "Godkjenn: Fixture admin" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith("Tilgangen er godkjent"));
    fireEvent.click(within(request).getByRole("button", { name: "Avvis: Fixture admin" }));
    await waitFor(() => expect(client.answerTemporaryAccess.mock.calls).toEqual([["a1", "APPROVED"], ["a1", "REJECTED"]]));
    cleanup();

    // The one who asked can withdraw, and nothing else; the same for another administrator.
    for (const me of [admin, { ...admin, userId: "u-admin2", participantId: "p-admin2" }]) {
      setup([row()], { me, person: person("OWNER_APPROVAL") });
      const waiting = await screen.findByRole("article", { name: /Fixture admin → Fixture owner/ });
      expect(within(waiting).getAllByRole("button").map((button) => button.textContent)).toEqual(["Trekk"]);
      cleanup();
    }
  });

  it("lets the owner end an open access, and shows how the others ended", async () => {
    const { client } = setup([
      row({ state: "ACTIVE" }), row({ id: "a2", state: "ENDED", endedReason: "OWNER_DEACTIVATED", endedAt: "2026-12-21" }),
      row({ id: "a3", state: "REJECTED" }), row({ id: "a4", state: "EXPIRED", endedReason: "EXPIRED" }),
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Avslutt tilgangen: Fixture admin" }));
    await waitFor(() => expect(client.endTemporaryAccess).toHaveBeenCalledWith("a1"));
    expect(screen.getByText("Kontoen til eieren ble deaktivert")).toBeTruthy();
    for (const state of ["Avsluttet", "Avvist", "Utløpt"]) expect(within(screen.getByRole("article", { name: `Fixture admin: ${state}` })).queryByRole("button")).toBeNull();
  });

  it("asks with a reason, a duration, a level and areas, and keeps the form when the server refuses", async () => {
    const { client, onFail, onChanged } = setup([], { me: admin, person: person("OWNER_APPROVAL") });
    expect(screen.getByText(/må godkjenne selv. Ingenting åpnes før det/)).toBeTruthy();
    const send = screen.getByRole("button", { name: "Send forespørsel" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    const reason = screen.getByLabelText(/^Begrunnelse/) as HTMLInputElement;
    fireEvent.change(reason, { target: { value: "Synthetic support" } });
    fireEvent.click(screen.getByLabelText("Lønn"));
    expect(send.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Kredittkort"));
    client.requestTemporaryAccess.mockRejectedValueOnce(new ApiError({ status: 409, code: "ACCESS_OWNER_DEACTIVATED", message: "" }));
    fireEvent.click(send);
    await waitFor(() => expect(onFail).toHaveBeenCalled());
    expect(reason.value).toBe("Synthetic support");
    expect(onChanged).not.toHaveBeenCalled();
    fireEvent.click(send);
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith("Forespørselen er sendt"));
    expect(client.requestTemporaryAccess).toHaveBeenLastCalledWith({ targetParticipantId: "p-owner", reason: "Synthetic support", durationMinutes: 30, accessLevel: "READ", scopeModules: ["credit_cards"] });
  });

  it("explains each kind of account, and offers a form only where the server would accept one", async () => {
    for (const [policy, text, button] of [
      ["NO_ACCOUNT", /never had a user account/, "Open access"], ["OWNER_APPROVAL", /must approve it themselves/, "Send request"],
      ["DEACTIVATED", /is deactivated/, null], ["NOT_ACTIVATED", /not in use yet/, null], ["UNKNOWN", /not known whether/, null], [undefined, /not known whether/, null],
    ] as const) {
      setup([], { me: admin, person: person(policy), t: english });
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.queryByRole("form") !== null).toBe(button !== null);
      if (button) expect(screen.getByRole("button", { name: button })).toBeTruthy();
      cleanup();
    }
  });

  it("offers the salary only to the administrator with open writing access to it", async () => {
    for (const [more, isOffered] of [[{ state: "ACTIVE" }, true], [{ state: "PENDING" }, false], [{ state: "ACTIVE", accessLevel: "READ" }, false], [{ state: "ACTIVE", scopeModules: ["audit"] }, false], [{ state: "ENDED" }, false]] as const) {
      setup([row(more as Partial<Row>)], { me: admin, person: person("OWNER_APPROVAL") });
      await screen.findByRole("article");
      expect(screen.queryByRole("button", { name: "Definer lønn for Fixture owner" }) !== null, JSON.stringify(more)).toBe(isOffered);
      cleanup();
    }
  });

  it("has words in both languages for every answer and notification, without details", () => {
    for (const code of ["ACCESS_OWNER_ONLY", "ACCESS_OWNER_DEACTIVATED", "ACCESS_OWNER_NOT_ACTIVATED", "ACCESS_OWNER_HISTORY_UNKNOWN", "ACCESS_TO_OWN_RECORDS", "ACCESS_NOT_PENDING", "ACCESS_REQUESTER_CHANGED", "ACCESS_SCOPE_INVALID", "REASON_REQUIRED", "SELF_APPROVAL_FORBIDDEN"]) {
      expect(codeMessage(code, nb), code).not.toBe(codeMessage("NO_SUCH_CODE", nb));
      expect(codeMessage(code, nb), code).not.toBe(codeMessage(code, english));
    }
    for (const kind of ["Requested", "Approved", "Rejected", "Ended"]) {
      const notice = { type: "PRIVATE_ACCESS", titleKey: `notifications.access${kind}`, params: { actorName: "Fixture admin", personName: "Fixture owner" } };
      expect(notificationTitle(notice, nb)).toMatch(/Fixture (admin|owner)/);
      expect(notificationTitle(notice, english)).not.toBe(notificationTitle(notice, nb));
    }
  });
});
