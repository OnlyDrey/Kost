import { expect, it, vi } from "vitest";
import { MaintenanceAdmission } from "./maintenance-admission";

it("waits for admitted operations and rejects new requests and jobs during maintenance", async () => {
  const gate = new MaintenanceAdmission();
  const active = gate.enter();
  const restoreRequest = gate.enter();
  const replace = vi.fn(async () => "done");
  const exclusive = restoreRequest.run(() => gate.runExclusive(replace));
  expect(gate.closed).toBe(true);
  expect(replace).not.toHaveBeenCalled();
  await expect(gate.runShared(async () => undefined)).rejects.toMatchObject({ status: 503 });
  active.finish();
  await expect(exclusive).resolves.toBe("done");
  restoreRequest.finish();
  expect(gate.closed).toBe(false);
  await expect(gate.runShared(async () => "available")).resolves.toBe("available");
});

it("fails closed on an undrained request and never runs the replacement", async () => {
  const gate = new MaintenanceAdmission();
  const active = gate.enter();
  const replace = vi.fn(async () => undefined);
  try {
    await expect(gate.runExclusive(replace, 1)).rejects.toMatchObject({ status: 503 });
    expect(replace).not.toHaveBeenCalled();
    expect(gate.closed).toBe(false);
  } finally {
    active.finish();
  }
});
