// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RealBackupSummary } from "../api/real-adapter";
import { BackupManagement } from "./BackupManagement";

afterEach(cleanup);

const backup = (id: string, extra: Partial<RealBackupSummary> = {}): RealBackupSummary => ({
  id, fileName: `fixture-${id}.sqlite.kostenc`, sizeBytes: 2048, isEncrypted: true, availability: "DOWNLOAD",
  createdAt: `2026-12-0${id}T03:00:00.000Z`, status: "COMPLETED", trigger: "SCHEDULED", ...extra,
});
const on = { enabled: true, keyConfigured: true, keyId: "0011223344556677" };

function show(props: Partial<Parameters<typeof BackupManagement>[0]> = {}) {
  const calls = { onCreate: vi.fn(), onEncryptionChange: vi.fn(), notify: vi.fn() };
  render(
    <BackupManagement backups={[]} unavailable={false} encryption={on} when={(instant) => instant.slice(0, 10)}
      t={(_, en) => en} {...calls} {...props} />,
  );
  return calls;
}
const rows = () => within(screen.getByRole("table")).getAllByRole("row").slice(1);

describe("backup management", () => {
  it("never lets the setting for new backups speak for an earlier one", () => {
    show({ backups: [
      backup("3"),
      backup("2", { isEncrypted: false, availability: "SERVER_ONLY", trigger: "MANUAL" }),
      backup("1", { isEncrypted: false, availability: "MISSING", trigger: "PRE_MIGRATION" }),
    ] });
    expect(screen.getByText("On")).toBeTruthy();
    expect(rows().map((row) => row.textContent)).toEqual([
      "2026-12-03Automatic2 KBEncrypted",
      "2026-12-02Manual2 KBNot encryptedOn the server only",
      "2026-12-01Before an upgrade2 KBNot encryptedFile missing",
    ]);
  });

  it("does not call an earlier encrypted backup open when the setting is off", () => {
    show({ encryption: { ...on, enabled: false }, backups: [backup("1")] });
    expect(screen.getByText("Off")).toBeTruthy();
    expect(screen.getByText(/New backups are stored unencrypted/)).toBeTruthy();
    expect(rows()[0]!.textContent).toContain("Encrypted");
    expect(rows()[0]!.textContent).not.toContain("Not encrypted");
  });

  it("does not say that encryption works without a key, and warns in plain view", () => {
    show({ encryption: { enabled: true, keyConfigured: false, keyId: null } });
    expect(screen.getByText("Key missing")).toBeTruthy();
    expect(screen.queryByText("On")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("No backups are made");
  });

  it("turns encryption off only after the consequence is accepted, and forgets a cancelled answer", () => {
    const { onEncryptionChange } = show();
    const turnOff = () => fireEvent.click(screen.getByRole("button", { name: "Turn off encryption" }));
    const confirm = () => screen.getByRole("button", { name: "Confirm: turn off" }) as HTMLButtonElement;
    turnOff();
    expect(confirm().disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(confirm().disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    turnOff();
    expect(confirm().disabled).toBe(true);
    expect(onEncryptionChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(confirm());
    expect(onEncryptionChange.mock.calls).toEqual([[false]]);
  });

  it("keeps the whole file name in the details and copies it", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { notify } = show({ backups: [backup("1", { sizeBytes: 3_450_000 })] });
    expect(screen.queryByText("fixture-1.sqlite.kostenc")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Details of the backup from 2026-12-01" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("fixture-1.sqlite.kostenc")).toBeTruthy();
    expect(dialog.getByText("3.3 MB")).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Copy file name" }));
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith("File name copied"));
    expect(writeText).toHaveBeenCalledWith("fixture-1.sqlite.kostenc");
  });

  it("shows the newest five first and the rest on request", () => {
    show({ backups: ["7", "6", "5", "4", "3", "2", "1"].map((id) => backup(id)) });
    expect(rows()).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "Show all 7" }));
    expect(rows()).toHaveLength(7);
  });

  it("tells a list that could not be loaded apart from an empty one", () => {
    show({ unavailable: true });
    expect(screen.getByText("The list of backups could not be loaded.")).toBeTruthy();
    cleanup();
    show();
    expect(screen.getByText("No backups yet.")).toBeTruthy();
  });

  it("explains how long backups are kept behind an information button", () => {
    show();
    expect(screen.queryByRole("note")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "How long backups are kept" }));
    expect(screen.getByRole("note").textContent).toContain("the newest intact one is always kept");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("note")).toBeNull();
  });
});
