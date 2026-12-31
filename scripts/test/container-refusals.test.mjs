// node --test "scripts/test/*.test.mjs"   (no Docker: containers are played by plain objects)
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { test } from "node:test";
import { nothingListens, partRunner, refusals } from "../container-refusals.mjs";

const REASON = "Kost API failed to start: STATIC_WEB_DIR has no index.html. Build the web app before starting Kost.";
const refusedForWeb = { code: 1, log: REASON };

async function listening(use) {
  const server = createServer((socket) => socket.destroy()).listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  const { port } = server.address();
  try { return await use(port); } finally { await new Promise((done) => server.close(done)); }
}
const freePort = () => listening(async (port) => port);

/** Runs every refusal against containers that behave well, except for what `web` and `broken` say. */
async function play({ web = refusedForWeb, port, broken } = {}) {
  const results = new Map();
  const containers = new Map();
  const removed = [];
  let newerStarts = 0;
  const check = (label, passes) => { results.set(label, Boolean(passes)); return Boolean(passes); };
  const output = (name) => containers.get(name)?.log ?? "";
  const remove = (name) => { containers.delete(name); removed.push(name); };
  const tools = {
    prefix: "test", port: port ?? await freePort(), check, output, remove,
    runPart: partRunner({ check, containers: { [Symbol.iterator]: () => containers.keys() }, output, remove }),
    docker: () => ({ stdout: "" }), volume: (name) => name, inVolume: () => "", hashOf: () => "same",
    start(name) {
      if (name === broken) throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
      if (name === "newer") newerStarts++;
      const container = name === "no-web" ? web
        : name === "newer" && newerStarts === 1 ? { code: null, log: "" }
          : { code: 1, log: "No migration was started" };
      containers.set(name, container);
      return { name, started: true };
    },
    state: (name) => ({ Status: containers.get(name).code === null ? "running" : "exited", OOMKilled: Boolean(containers.get(name).outOfMemory) }),
    exitCode: async (name) => containers.get(name).code,
    ready: async (name) => containers.get(name).code === null,
  };
  await refusals(tools);
  return { results, failed: [...results].filter(([, passes]) => !passes).map(([label]) => label), containers, removed };
}

const LAST = "a database from a newer release stops the start";

test("every refusal passes when the server refuses for the right reason", async () => {
  const { results, failed, containers } = await play();
  assert.deepEqual(failed, []);
  assert.equal(results.size, 13);
  assert.equal(containers.size, 0);
});

test("a server that comes up without the web app fails the check", async () => {
  await listening(async (port) => {
    const { failed, results } = await play({ web: { code: null, log: "Kost API listening" }, port });
    assert.deepEqual(failed, ["starting without the web app is refused", "the log gives the missing web app as the reason", "nothing listens after that refusal"]);
    assert.equal(results.get(LAST), true);
  });
});

test("a start that ends for another reason does not pass as the expected refusal", async () => {
  assert.deepEqual((await play({ web: { code: 1, log: "Cannot find module" } })).failed, ["the log gives the missing web app as the reason"]);
  for (const web of [{ code: 137, log: REASON }, { code: 0, log: REASON }, { ...refusedForWeb, outOfMemory: true }]) {
    assert.deepEqual((await play({ web })).failed, ["starting without the web app is refused"]);
  }
});

test("a part that breaks off is a failure with its cause, and the others still run", async () => {
  for (const [broken, title] of [["no-key", "missing application key"], ["no-web", "missing web app"], ["corrupt", "damaged database"]]) {
    const { failed, results } = await play({ broken });
    assert.deepEqual(failed, [`the ${title} checks run to the end`]);
    assert.equal(results.get(LAST), true);
  }
});

test("only a refused connection counts as nothing listening", async () => {
  assert.equal(await nothingListens(await freePort()), true);
  assert.equal(await listening(nothingListens), false);
  await assert.rejects(nothingListens(-1));
});
