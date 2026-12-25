// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { HttpClient } from "./http-client";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const respond = (status: number, body: string | null) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));
/** A request that only settles when its abort signal fires. */
const hang = () => vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) =>
  new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))))));
const client = () => new HttpClient("/api/v1");

it.each(["<html>proxy page</html>", '{"items":['])("rejects a malformed success body: %s", async (body) => {
  respond(200, body);
  await expect(client().request("GET", "/expenses")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("accepts an empty 204", async () => {
  respond(204, null);
  await expect(client().request("DELETE", "/me/avatar")).resolves.toBeUndefined();
});

it.each([
  [401, '{"code":"UNAUTHENTICATED"}', "UNAUTHENTICATED", false],
  [403, '{"code":"FORBIDDEN"}', "FORBIDDEN", false],
  [409, '{"code":"VERSION_CONFLICT","currentVersion":3}', "VERSION_CONFLICT", false],
  [502, "<html>bad gateway</html>", "BACKEND_UNREACHABLE", true],
])("distinguishes status %i", async (status, body, code, isNetworkError) => {
  respond(status, body);
  await expect(client().request("GET", "/expenses")).rejects.toMatchObject({ status, code, isNetworkError });
});

it.each([["GET", 15_000], ["POST", 60_000]] as const)("interrupts a hung %s at its deadline", async (method, ms) => {
  vi.useFakeTimers();
  hang();
  const outcome = expect(client().request(method, "/expenses"))
    .rejects.toMatchObject({ code: "REQUEST_INTERRUPTED", isNetworkError: true });
  await vi.advanceTimersByTimeAsync(ms);
  await outcome;
});

it("interrupts a read superseded by its caller", async () => {
  hang();
  const superseded = new AbortController();
  const outcome = expect(client().request("GET", "/expenses", { signal: superseded.signal }))
    .rejects.toMatchObject({ code: "REQUEST_INTERRUPTED" });
  superseded.abort();
  await outcome;
});
