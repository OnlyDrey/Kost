import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpClient } from "./http-client";

afterEach(() => vi.unstubAllGlobals());

const answer = (status: number, body: object = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function stub(...outcomes: Array<Response | "lost">) {
  const fetch = vi.fn(async () => {
    const next = outcomes.shift()!;
    if (next === "lost") throw new TypeError("connection lost");
    return next;
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("retry of reads", () => {
  it.each([["a lost connection", "lost" as const], ["a gateway error", answer(502)]])("repeats a read once after %s", async (_, first) => {
    const fetch = stub(first, answer(200, { ok: true }));
    await expect(new HttpClient("/api/v1").request("GET", "/household")).resolves.toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("gives up after the second failure", async () => {
    const fetch = stub("lost", "lost", answer(200));
    await expect(new HttpClient("/api/v1").request("GET", "/household")).rejects.toMatchObject({ status: 0 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each(["POST", "PATCH", "PUT", "DELETE"] as const)("never repeats a %s", async (method) => {
    const fetch = stub("lost", answer(200));
    await expect(new HttpClient("/api/v1").request(method, "/expenses", { body: {} })).rejects.toMatchObject({ status: 0 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not repeat an answer the server meant", async () => {
    const fetch = stub(answer(503, { code: "MAINTENANCE" }), answer(200));
    await expect(new HttpClient("/api/v1").request("GET", "/household")).rejects.toMatchObject({ code: "MAINTENANCE" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not repeat a read that was cancelled", async () => {
    const fetch = stub("lost", answer(200));
    const controller = new AbortController();
    controller.abort();
    await expect(new HttpClient("/api/v1").request("GET", "/household", { signal: controller.signal }))
      .rejects.toMatchObject({ code: "REQUEST_INTERRUPTED" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
