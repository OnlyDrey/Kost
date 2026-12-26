import express from "express";
import { get } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";
import { admitRequests, MaintenanceAdmission } from "./maintenance-admission";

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

/** O6.3: a client that leaves must not keep every later restore waiting. */
it.each([
  ["answers", (res: express.Response) => res.json({ saved: true })],
  ["streams and ends", (res: express.Response) => { res.destroy(); res.end(); }],
])("holds a request whose client left until its handler %s", async (_name, answer) => {
  const gate = new MaintenanceAdmission();
  let respond: (() => void) | undefined;
  let closed = false;
  const app = express();
  app.use(admitRequests(gate));
  app.get("/slow", (_req, res) => {
    res.once("close", () => { closed = true; });
    respond = () => { answer(res); };
  });
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise((listening) => server.once("listening", listening));
    const client = get({ port: (server.address() as AddressInfo).port, host: "127.0.0.1", path: "/slow" });
    client.on("error", () => undefined);
    await expect.poll(() => respond).toBeTruthy();
    client.destroy();
    await expect.poll(() => closed).toBe(true);
    const replace = vi.fn(async () => undefined);
    await expect(gate.runExclusive(replace, 1)).rejects.toMatchObject({ status: 503 });
    expect(replace).not.toHaveBeenCalled();
    respond!();
    await gate.runExclusive(replace, 1_000);
    expect(replace).toHaveBeenCalledOnce();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
