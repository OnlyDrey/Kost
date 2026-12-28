// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Person } from "@kost/contracts";
import { validateUsername } from "@kost/domain";
import { ApiError } from "./api/http-client";
import type { RealBackendClient } from "./api/real-adapter";
import { AccountRecovery, RecoveryEnrolment } from "./components/AccountRecovery";
import { proofOf } from "./api/real-adapter";
import { ActivateAccountScreen, ResetPasswordScreen } from "./auth/AuthScreens";
import { EditProfileModal } from "./components/EditProfileModal";
import { UserAccountModal } from "./components/UserAccountModal";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const t = (nb: string) => nb;
const roleLabel = (role: string) =>
  role === "Administrator"
    ? "Administrator"
    : role === "Member"
      ? "Medlem"
      : role === "Viewer"
        ? "Leser"
        : role === "Group Manager"
          ? "Gruppeadministrator"
          : "Deltaker";

const baseAdmin: Person = {
  id: "p-aksel",
  userId: "u-aksel",
  name: "Aksel",
  firstName: "Aksel",
  middleName: "Bjørk",
  lastName: "Nordås",
  hasAccount: true,
  accountStatus: "active",
  role: "Administrator",
  username: "aksel",
  email: "aksel@example.test",
  totpEnabled: true,
  activeSessionCount: 2,
  userVersion: 1,
  salary: 70000000,
  tax: 30,
  components: [],
  active: true,
};

const baseParticipantOnly: Person = {
  id: "p-mina",
  name: "Mina",
  firstName: "Mina",
  middleName: "Kristine",
  lastName: "Nordås",
  hasAccount: false,
  accountStatus: "participant_only",
  role: "Member",
  username: "",
  salary: 60000000,
  tax: 30,
  components: [],
  active: true,
};

const needs = (details: Record<string, unknown>) => new ApiError({ status: 400, code: "RECOVERY_PROOF_REQUIRED", message: "More is needed.", details });

describe("User & Account Lifecycle Frontend (18.6)", () => {
  it("validates usernames consistently across empty, length, invalid chars, reserved, and valid values", () => {
    expect(validateUsername("")).toMatchObject({ valid: false, reason: "EMPTY" });
    expect(validateUsername("ab")).toMatchObject({ valid: false, reason: "TOO_SHORT" });
    expect(validateUsername("a".repeat(41))).toMatchObject({ valid: false, reason: "TOO_LONG" });
    expect(validateUsername("@mina")).toMatchObject({ valid: false, reason: "INVALID_CHARS" });
    expect(validateUsername("mina k")).toMatchObject({ valid: false, reason: "INVALID_CHARS" });
    expect(validateUsername("system")).toMatchObject({ valid: false, reason: "RESERVED" });
    expect(validateUsername("  Mina_N.1  ")).toEqual({
      valid: true,
      username: "Mina_N.1",
      usernameNorm: "mina_n.1",
    });
  });

  it("drives participant-to-account creation with live availability feedback, inline reauth retry, and one-time activation link", async () => {
    let reauthenticated = false;
    const mockClient = {
      checkUsernameAvailability: vi.fn(async (username: string) => {
        if (username.toLowerCase() === "aksel") {
          return { valid: true, available: false, normalized: "aksel", reason: "TAKEN" as const };
        }
        return { valid: true, available: true, normalized: username.toLowerCase() };
      }),
      createParticipantAccount: vi.fn(async () => {
        if (!reauthenticated) {
          throw new ApiError({
            message: "Reauth required",
            status: 403,
            code: "REAUTH_REQUIRED",
          });
        }
        return {
          id: "u-mina",
          participantId: "p-mina",
          username: "mina_n",
          email: "mina@example.test",
          displayName: "Mina",
          role: { id: "r-member", key: "member", name: "Member" },
          accountStatus: "PENDING_ACTIVATION" as const,
          activationToken: "act-token-once-123456",
          activationExpiresAt: "2026-12-27T12:00:00.000Z",
          activationPath: "/#/activate-account?token=act-token-once-123456",
        };
      }),
      reauthenticate: vi.fn(async () => {
        reauthenticated = true;
      }),
    } as unknown as RealBackendClient;

    const onRefreshWorkspace = vi.fn(async () => {});
    const onToast = vi.fn();

    render(
      <UserAccountModal
        person={baseParticipantOnly}
        people={[baseAdmin, baseParticipantOnly]}
        isRealMode
        isCurrentUser={false}
        actorTotpEnabled={false}
        realClient={mockClient}
        roleLabel={roleLabel}
        t={t}
        onSavePersonal={vi.fn()}
        onRefreshWorkspace={onRefreshWorkspace}
        onToast={onToast}
        onClose={vi.fn()}
      />,
    );

    // Displays composed full name and "Ingen brukerkonto" without any invented @username
    expect(screen.getByText("Mina Kristine Nordås")).toBeTruthy();
    expect(screen.getAllByText("Ingen brukerkonto").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/@/)).toBeNull();
    expect(screen.getByText("Tilgang til Kost")).toBeTruthy();

    // Open account creation form
    fireEvent.click(screen.getByRole("button", { name: "Opprett brukerkonto" }));

    const usernameInput = screen.getByLabelText("Brukernavn *") as HTMLInputElement;
    fireEvent.change(usernameInput, { target: { value: "aksel" } });
    await waitFor(() =>
      expect(screen.getByText("Brukernavnet er allerede i bruk.")).toBeTruthy(),
    );

    // Switch to available username
    fireEvent.change(usernameInput, { target: { value: "mina_n" } });
    await waitFor(() =>
      expect(screen.getByText("Brukernavnet er tilgjengelig.")).toBeTruthy(),
    );

    fireEvent.change(screen.getByLabelText("E-post (valgfritt)"), {
      target: { value: "mina@example.test" },
    });

    // Submit triggers REAUTH_REQUIRED inline verification
    fireEvent.click(screen.getByRole("button", { name: "Opprett brukerkonto" }));
    await waitFor(() =>
      expect(screen.getByText("Bekreft identiteten din")).toBeTruthy(),
    );

    fireEvent.change(screen.getByLabelText("Ditt passord"), {
      target: { value: "AkselSecurePassword123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Bekreft og fortsett" }));

    // Account created -> displays one-time activation link and pending status
    await waitFor(() =>
      expect(screen.getByText("Engangslenke for kontoaktivering")).toBeTruthy(),
    );
    expect(screen.getByText("act-token-once-123456")).toBeTruthy();
    // The administrator is told what the link is worth, and not to use or keep it.
    expect(screen.getByText(/Alle som får tak i den, kan ta over kontoen\. Ikke åpne den selv, og ikke ta vare på den\./)).toBeTruthy();
    expect(screen.getAllByText("Venter på aktivering").length).toBeGreaterThanOrEqual(1);
    expect(onRefreshWorkspace).toHaveBeenCalledTimes(1);
  });

  it("offers account creation for a legacy invite and never reports a failed save as successful", async () => {
    const invited: Person = { ...baseParticipantOnly, accountStatus: "pending_activation" };
    const toast = vi.fn();
    render(
      <UserAccountModal
        person={invited}
        people={[baseAdmin, invited]}
        isRealMode
        isCurrentUser={false}
        actorTotpEnabled={false}
        roleLabel={roleLabel}
        t={t}
        onSavePersonal={async () => { throw new Error("Save rejected"); }}
        onToast={toast}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Opprett brukerkonto" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Lagre personopplysninger" }));
    expect(await screen.findByText("Save rejected")).toBeTruthy();
    expect(toast).not.toHaveBeenCalled();
  });

  it("supports active account management: username edit, 2FA reset confirmation, and deactivation/reactivation", async () => {
    const activeMarta: Person = {
      ...baseParticipantOnly,
      userId: "u-mina",
      hasAccount: true,
      accountStatus: "active",
      username: "mina_n",
      email: "mina@example.test",
      totpEnabled: true,
      activeSessionCount: 1,
      userVersion: 2,
    };

    const mockClient = {
      checkUsernameAvailability: vi.fn(async (u: string) => ({
        valid: true,
        available: true,
        normalized: u.toLowerCase(),
      })),
      adminUpdateUser: vi.fn(async () => ({
        id: "u-mina",
        participantId: "p-mina",
        username: "mina.nordas",
        email: "mina@example.test",
        isActive: true,
        accountStatus: "ACTIVE",
        version: 3,
      })),
      recoveryStatus: vi.fn(async () => ({ userId: "u-mina", hasFactor: true, recovery: null })),
      startRecovery: vi.fn(async () => ({
        userId: "u-mina", resetToken: "synthetic-code",
        expiresAt: "2026-12-24T06:30:00.000Z", resetPath: "/#/reset-password?token=synthetic-code",
      })),
      updateUserStatus: vi.fn(async (_id: string, isActive: boolean) => ({
        id: "u-mina",
        isActive,
        deactivatedAt: isActive ? null : "2026-12-24T06:00:00.000Z",
        accountStatus: isActive ? "ACTIVE" : "DISABLED",
      })),
    } as unknown as RealBackendClient;

    render(
      <UserAccountModal
        person={activeMarta}
        people={[baseAdmin, activeMarta]}
        isRealMode
        isCurrentUser={false}
        actorTotpEnabled={false}
        realClient={mockClient}
        roleLabel={roleLabel}
        t={t}
        onSavePersonal={vi.fn()}
        onRefreshWorkspace={vi.fn(async () => {})}
        onToast={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    // Change username
    const usernameInput = screen.getByLabelText("Brukernavn");
    fireEvent.change(usernameInput, { target: { value: "mina.nordas" } });
    await waitFor(() =>
      expect(screen.getByText("Brukernavnet er tilgjengelig.")).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Lagre kontoinformasjon" }));
    await waitFor(() => expect(mockClient.adminUpdateUser).toHaveBeenCalledTimes(1));

    // Recovery requires confirmation, and gives a link the member completes with a factor of their own
    const recover = await screen.findByRole("button", { name: "Gjenopprett kontoen" });
    await waitFor(() => expect((recover as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(recover);
    expect(screen.queryByRole("button", { name: /Fjern tofaktor|mistet både/ })).toBeNull();
    expect(screen.getByText("Start gjenoppretting av kontoen?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Bekreft" }));
    await waitFor(() => expect(mockClient.startRecovery).toHaveBeenCalledWith("u-mina"));
    expect(await screen.findByText(/Ikke be om å få se dem/)).toBeTruthy();
    expect(screen.getByText("synthetic-code")).toBeTruthy();

    // Disable login requires confirmation explaining financial data preservation
    fireEvent.click(screen.getByRole("button", { name: "Deaktiver innlogging" }));
    expect(screen.getByText("Deaktiver innlogging?")).toBeTruthy();
    expect(
      screen.getByText(/Deltakeren og all økonomisk historikk bevares/i),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Bekreft" }));
    await waitFor(() =>
      expect(mockClient.updateUserStatus).toHaveBeenCalledWith("u-mina", false),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Aktiver innlogging" })).toBeTruthy(),
    );
  });

  it("supports self-service username editing in EditProfileModal with inline reauth", async () => {
    let reauthed = false;
    const mockClient = {
      checkUsernameAvailability: vi.fn(async (u: string) => ({
        valid: true,
        available: true,
        normalized: u.toLowerCase(),
      })),
      updateMyProfile: vi.fn(async () => {
        if (!reauthed) {
          throw new ApiError({
            message: "Reauth required",
            status: 403,
            code: "REAUTH_REQUIRED",
          });
        }
        return { id: "u-aksel", username: "aksel_bn", email: "aksel@example.test", version: 2 };
      }),
      reauthenticate: vi.fn(async () => {
        reauthed = true;
      }),
    } as unknown as RealBackendClient;

    const onSavedReal = vi.fn(async () => {});
    const onClose = vi.fn();

    render(
      <EditProfileModal
        person={baseAdmin}
        people={[baseAdmin]}
        isRealMode
        totpEnabled={false}
        realClient={mockClient}
        t={t}
        onSaveMock={vi.fn()}
        onSavedReal={onSavedReal}
        onToast={vi.fn()}
        onClose={onClose}
      />,
    );

    const usernameInput = screen.getByLabelText("Brukernavn");
    fireEvent.change(usernameInput, { target: { value: "aksel_bn" } });
    await waitFor(() =>
      expect(screen.getByText("Brukernavnet er tilgjengelig.")).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Lagre" }));

    await waitFor(() =>
      expect(screen.getByText("Bekreft identiteten din")).toBeTruthy(),
    );
    fireEvent.change(screen.getByLabelText("Passord"), {
      target: { value: "AkselSecurePassword123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Bekreft og lagre" }));

    await waitFor(() => expect(onSavedReal).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("compares and reapplies an own-name draft that another session has overtaken (O5.9)", async () => {
    const saves: Array<Record<string, unknown>> = [];
    const mockClient = {
      checkUsernameAvailability: vi.fn(),
      updateMyProfile: vi.fn(async (payload: Record<string, unknown>) => {
        saves.push(payload);
        if (payload.version !== 4) {
          throw new ApiError({ message: "Changed", status: 409, code: "VERSION_CONFLICT" });
        }
        return { id: "u-aksel", username: "aksel", email: null, version: 5 };
      }),
    } as unknown as RealBackendClient;
    const loadLatest = vi.fn(async () => ({
      person: { ...baseAdmin, firstName: "Sam", lastName: "Fjell" },
      version: 4,
    }));
    const onClose = vi.fn();

    render(
      <EditProfileModal
        person={{ ...baseAdmin, firstName: "Robin", lastName: "Fjell" }}
        version={3}
        loadLatest={loadLatest}
        people={[baseAdmin]}
        isRealMode
        totpEnabled={false}
        realClient={mockClient}
        t={t}
        onSaveMock={vi.fn()}
        onToast={vi.fn()}
        onClose={onClose}
      />,
    );

    fireEvent.change(screen.getByLabelText("Etternavn"), { target: { value: "Vik" } });
    fireEvent.click(screen.getByRole("button", { name: "Lagre" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Endret av noen andre" })).toBeTruthy());
    expect(onClose).not.toHaveBeenCalled();

    // Their first name is taken over, the own last name is kept, and nothing is sent until saved again.
    fireEvent.click(screen.getByRole("button", { name: "Bruk mine endringer på nytt" }));
    expect((screen.getByLabelText("Fornavn *") as HTMLInputElement).value).toBe("Sam");
    expect((screen.getByLabelText("Etternavn") as HTMLInputElement).value).toBe("Vik");
    expect(saves).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Lagre" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(saves[1]).toMatchObject({ firstName: "Sam", lastName: "Vik", version: 4 });
  });

  it("renders ActivateAccountScreen and ResetPasswordScreen with password policy validation and completion flow", async () => {
    const mockClient = {
      activateAccount: vi.fn(async () => ({
        activated: true,
        userId: "u-mina",
        username: "mina_n",
      })),
      confirmRecovery: vi.fn(async (_token: string, given: { newPassword?: string }) => {
        if (!given.newPassword) throw needs({ needsProof: true, totpEnabled: false });
        return { reset: true, totpRemoved: false, codesLeft: 9 };
      }),
    } as unknown as RealBackendClient;

    const chrome = {
      lang: "nb" as const,
      onChangeLang: vi.fn(),
      theme: "dark" as const,
      onChangeTheme: vi.fn(),
      t,
    };

    const onDone = vi.fn();
    render(
      <ActivateAccountScreen
        {...chrome}
        client={mockClient}
        initialToken="one-time-token-xyz"
        onDone={onDone}
      />,
    );

    fireEvent.change(screen.getByLabelText("Nytt passord"), {
      target: { value: "MinaStrongPassword123!" },
    });
    fireEvent.change(screen.getByLabelText("Bekreft passord"), {
      target: { value: "MinaStrongPassword123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aktiver konto" }));

    await waitFor(() => expect(screen.getByText("Kontoen er aktivert")).toBeTruthy());
    expect(screen.getByText(/Kontoen @mina_n er nå klar til bruk/i)).toBeTruthy();

    cleanup();
    render(
      <ResetPasswordScreen
        {...chrome}
        client={mockClient}
        initialToken="reset-token-xyz"
        onDone={onDone}
      />,
    );
    fireEvent.change(await screen.findByLabelText("Nytt passord"), {
      target: { value: "MinaNewResetPassword123!" },
    });
    fireEvent.change(screen.getByLabelText(/^Gjenopprettingskode/), { target: { value: "abcd-efgh" } });
    fireEvent.change(screen.getByLabelText("Bekreft passord"), {
      target: { value: "MinaNewResetPassword123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Oppdater passord" }));
    await waitFor(() => expect(screen.getByText("Passordet er oppdatert")).toBeTruthy());
    expect(mockClient.confirmRecovery).toHaveBeenLastCalledWith("reset-token-xyz", { newPassword: "MinaNewResetPassword123!", code: "abcd-efgh" });
    expect(screen.getByText(/Du har 9 ubrukte gjenopprettingskoder/)).toBeTruthy();

    // Somebody who has lost the authenticator app as well can turn it off with one of their codes.
    cleanup();
    const lostPhone = {
      confirmRecovery: vi.fn(async (_token: string, given: { newPassword?: string }) => {
        if (!given.newPassword) throw needs({ needsProof: true, totpEnabled: true });
        return { reset: true, totpRemoved: true, codesLeft: 8 };
      }),
    } as unknown as RealBackendClient;
    render(<ResetPasswordScreen {...chrome} client={lostPhone} initialToken="lost-phone" onDone={onDone} />);
    fireEvent.change(await screen.findByLabelText(/^Tofaktorkode eller gjenopprettingskode/), { target: { value: "ABCD-EFGH-JKLM-NPQR" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Jeg har mistet autentiseringsappen/ }));
    for (const label of ["Nytt passord", "Bekreft passord"]) fireEvent.change(screen.getByLabelText(label), { target: { value: "MinaNewResetPassword123!" } });
    fireEvent.click(screen.getByRole("button", { name: "Oppdater passord" }));
    expect(await screen.findByText(/Tofaktorinnlogging er slått av/)).toBeTruthy();
    expect(lostPhone.confirmRecovery).toHaveBeenLastCalledWith("lost-phone", { newPassword: "MinaNewResetPassword123!", code: "ABCD-EFGH-JKLM-NPQR", removeTotp: true });
  });

  it("offers no recovery of an account without a factor of its own, and lets an administrator stop one", async () => {
    let status = { userId: "u-mina", hasFactor: false, recovery: null as object | null };
    const client = {
      recoveryStatus: vi.fn(async () => status),
      startRecovery: vi.fn(),
      cancelRecovery: vi.fn(async () => { status = { ...status, recovery: null }; return { cancelled: true }; }),
    } as unknown as RealBackendClient;
    const onReady = vi.fn();
    const props = { userId: "u-mina", client, busy: false, onRun: (action: () => Promise<void>) => action(), onReady, onToast: vi.fn(), t };
    const view = render(<AccountRecovery {...props} />);
    expect(await screen.findByText("Kontoen kan ikke gjenopprettes")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    view.unmount();

    status = { userId: "u-mina", hasFactor: true, recovery: { requestedAt: "2026-12-24T06:00:00.000Z", expiresAt: "2026-12-24T06:30:00.000Z" } };
    render(<AccountRecovery {...props} />);
    fireEvent.click(await screen.findByRole("button", { name: "Stopp gjenoppretting" }));
    await waitFor(() => expect(screen.queryByText(/pågår/)).toBeNull());
    expect(client.startRecovery).not.toHaveBeenCalled();
  });

  it("asks for recovery codes until there are some, and sends each code as what it is", () => {
    const onMake = vi.fn();
    const view = render(<RecoveryEnrolment me={{ totpEnabled: false, unusedRecoveryCodes: 0 }} onMake={onMake} t={t} />);
    expect(screen.getByRole("status").textContent).toContain("kan ingen hjelpe deg inn igjen");
    fireEvent.click(screen.getByRole("button", { name: "Lag gjenopprettingskoder" }));
    expect(onMake).toHaveBeenCalledTimes(1);
    view.rerender(<RecoveryEnrolment me={{ totpEnabled: true, unusedRecoveryCodes: 0 }} onMake={onMake} t={t} />);
    expect(screen.getByRole("status").textContent).toContain("Mister du telefonen");
    view.rerender(<RecoveryEnrolment me={{ totpEnabled: false, unusedRecoveryCodes: 1 }} onMake={onMake} t={t} />);
    expect(screen.queryByRole("status")).toBeNull();
    expect([proofOf("123 456"), proofOf(" abcd-efgh "), proofOf("")]).toEqual([{ totpCode: "123456" }, { recoveryCode: "abcd-efgh" }, {}]);
  });
});
