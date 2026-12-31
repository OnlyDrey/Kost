/**
 * The configurations and databases that the image must refuse to start with, for
 * test-container.mjs. Apart from it so that the handling can be tested without Docker.
 */
import { connect } from "node:net";

/**
 * Runs one part of the checks and removes its containers. A part that breaks off is a failure,
 * with its container logs shown, and does not keep the next part from running.
 */
export function partRunner({ check, containers, output, remove }) {
  return async (title, part) => {
    try {
      await part();
    } catch (error) {
      check(`the ${title} checks run to the end`, false, [error.message, error.cause?.code].filter(Boolean).join(", "));
      for (const name of containers) console.log(output(name).slice(-4000));
    }
    for (const name of [...containers]) remove(name);
  };
}

/** True only when the connection is refused. An answer is false, and any other failure is thrown. */
export function nothingListens(port) {
  return new Promise((done, failed) => {
    const socket = connect({ host: "127.0.0.1", port, timeout: 5000 });
    socket.once("connect", () => { socket.destroy(); done(false); });
    socket.once("timeout", () => socket.destroy(new Error("the connection was neither accepted nor refused")));
    socket.once("error", (error) => (error.code === "ECONNREFUSED" ? done(true) : failed(error)));
  });
}

/** Configurations that must not serve requests. */
export async function refusals({ prefix, port, runPart, check, docker, start, remove, volume, state, output, ready, exitCode, inVolume, hashOf }) {
  const refused = async (label, name, options) => {
    const container = start(name, options).name;
    check(label, (await exitCode(container)) > 0);
  };

  await runPart("missing application key", () =>
    refused("starting without an application key is refused", "no-key", { env: { APP_ENCRYPTION_KEY: undefined } }));

  await runPart("missing origin", () =>
    refused("starting without the allowed origin is refused", "no-origin", { env: { CORS_ORIGINS: undefined } }));

  await runPart("read-only data", () =>
    refused("starting with a data volume that cannot be written is refused", "read-only-data", { args: ["--tmpfs", "/data:ro"] }));

  // A mistyped or absent bind path: Docker creates it for root, and the server must not start on it.
  await runPart("missing bind path", () =>
    refused("starting with a bind path that did not exist is refused", "missing-bind", { args: ["-v", `/tmp/${prefix}-no-such-directory-${process.pid}:/data`] }));

  await runPart("broken entrypoint", async () => {
    const entry = start("broken-entrypoint", { args: ["--entrypoint", "/app/no-such-entrypoint"] });
    check("a broken entrypoint does not come up", !entry.started || (await exitCode(entry.name)) > 0);
  });

  // An empty folder in place of the web build. The server gives this reason and ends, so no request
  // is made here; that files lost after the start make it not ready is tested in the API.
  await runPart("missing web app", async () => {
    const { name } = start("no-web", { args: ["--tmpfs", "/app/public"] });
    const code = await exitCode(name);
    const { Status: status, OOMKilled: outOfMemory } = state(name);
    check("starting without the web app is refused", code === 1 && status === "exited" && !outOfMemory, `${status}, exit code ${code}`);
    check("the log gives the missing web app as the reason", output(name).includes("STATIC_WEB_DIR has no index.html"));
    check("nothing listens after that refusal", await nothingListens(port));
  });

  await runPart("damaged database", async () => {
    const corrupt = volume("corrupt-data");
    inVolume(`require("node:fs").writeFileSync("/data/kost.db","not a database ".repeat(500))`, [`${corrupt}:/data`]);
    const original = hashOf(corrupt, "/data/kost.db");
    const { name } = start("corrupt", { data: corrupt });
    check("a damaged database stops the start", (await exitCode(name)) > 0);
    check("the refusal is stated in the log", output(name).includes("No migration was started"));
    check("the damaged database is left untouched", hashOf(corrupt, "/data/kost.db") === original);
  });

  await runPart("newer database", async () => {
    const newer = volume("newer-data");
    let { name } = start("newer", { data: newer });
    if (!check("an installation for the newer-schema case becomes ready", await ready(name))) return;
    docker(["stop", name]);
    remove(name);
    inVolume(
      `const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync("/data/kost.db");` +
      `db.exec("INSERT INTO _prisma_migrations (id,checksum,migration_name,started_at,finished_at,applied_steps_count) VALUES ('x','x','29990101000000_from_the_future',datetime('now'),datetime('now'),1)");db.close()`,
      [`${newer}:/data`],
    );
    ({ name } = start("newer", { data: newer }));
    check("a database from a newer release stops the start", (await exitCode(name)) > 0);
  });
}
