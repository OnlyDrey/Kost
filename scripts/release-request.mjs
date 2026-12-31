#!/usr/bin/env node
/**
 * Who may start the manual workflow, what it may publish, and the record of what it published.
 *
 *   node scripts/release-request.mjs request [<version>]
 *       Refuses a run that the repository's owner did not start by hand, or that somebody else
 *       started again. With a version, also refuses any but this commit's own beta on the
 *       release branch. That start is the owner's authorization; no other approval follows.
 *       The publishing job runs this too: starting only the failed jobs again leaves out the
 *       first job, and gives the run the rights of the person who started it at first.
 *   node scripts/release-request.mjs record <release-record.json> <high-findings.json> <reference> <out.json>
 *       The release record, completed with what was published, who started the run and the risk
 *       policy that allowed the high findings left in the image.
 *
 * Reads GitHub's own GITHUB_* variables, which a workflow cannot overwrite.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { tagsFor } from "./release-rehearsal.mjs";
import { readPolicy } from "./scan-gate.mjs";

export const BRANCH = "v3.0.0";

/** Why this run may not go on; empty when it may. GitHub's logins ignore case. */
export function requestProblems({ version, repositoryVersion, event, ref, owner, actor, triggeringActor }) {
  const problems = [];
  const isOwner = (login) => Boolean(owner) && login?.toLowerCase() === owner.toLowerCase();
  if (event !== "workflow_dispatch") problems.push(`started by ${event || "an unknown event"}, not by hand`);
  if (!isOwner(actor)) problems.push(`started by ${actor || "nobody known"}, who is not the repository's owner`);
  if (!isOwner(triggeringActor)) problems.push(`this attempt was started by ${triggeringActor || "nobody known"}, who is not the repository's owner`);
  if (!version) return problems;
  if (version !== repositoryVersion) problems.push(`asked for ${version}, but this commit is ${repositoryVersion}`);
  if (!/-beta\.[1-9]\d*$/.test(repositoryVersion) || tagsFor(repositoryVersion).length !== 1) problems.push(`${repositoryVersion} is not a beta; this workflow publishes nothing else`);
  if (ref !== `refs/heads/${BRANCH}`) problems.push(`runs on ${ref}, not on ${BRANCH}`);
  return problems;
}

const read = (path) => JSON.parse(readFileSync(path, "utf8"));

function main([command, ...args]) {
  const env = process.env;
  if (command === "request" && args.length <= 1) {
    const version = args[0] ?? "";
    const problems = requestProblems({
      version, repositoryVersion: read(new URL("../app/package.json", import.meta.url)).version,
      event: env.GITHUB_EVENT_NAME, ref: env.GITHUB_REF, owner: env.GITHUB_REPOSITORY_OWNER,
      actor: env.GITHUB_ACTOR, triggeringActor: env.GITHUB_TRIGGERING_ACTOR,
    });
    if (problems.length) {
      const reason = `refused: ${problems.join("; ")}`;
      // An annotation can be read without opening the log.
      if (env.GITHUB_ACTIONS) console.log(`::error title=Request::${reason}`);
      throw new Error(reason);
    }
    console.log(version ? `the owner started this run; ${version} is published if every check passes` : "the owner started this run; it checks only and publishes nothing");
  } else if (command === "record" && args.length === 4) {
    const [record, findings] = args.slice(0, 2).map(read);
    const [reference, out] = args.slice(2);
    const { rehearsalDigest, ...rest } = record;
    const { approvedOn, expiresOn } = readPolicy();
    writeFileSync(out, `${JSON.stringify({
      ...rest, published: true, reference, digest: rehearsalDigest, publishedAt: new Date().toISOString(),
      startedBy: env.GITHUB_TRIGGERING_ACTOR ?? null, riskPolicy: { approvedOn, expiresOn }, highFindings: findings,
    }, null, 2)}\n`);
    console.log(`${reference}@${rehearsalDigest} recorded`);
  } else {
    console.error("Usage: release-request.mjs request [<version>] | record <record> <findings> <reference> <out>");
    return 2;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`release-request: ${error.message}`);
    process.exitCode = 1;
  }
}
