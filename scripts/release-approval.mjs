#!/usr/bin/env node
/**
 * The owner's part in publishing an image from the manual workflow.
 *
 *   node scripts/release-approval.mjs request <version> <environment>
 *       Refuses before anything is built when the request cannot be published: another
 *       version or branch than the repository's, a stable version, or an environment without
 *       a required reviewer. GitHub creates a missing environment without any protection.
 *   node scripts/release-approval.mjs ask <release-record.json> <high-findings.json>
 *       Writes to the run's summary what is to be approved and the comment that approves it.
 *   node scripts/release-approval.mjs confirm <environment> <digest>
 *       Refuses unless a reviewer approved this run with that comment.
 *   node scripts/release-approval.mjs record <release-record.json> <high-findings.json> <reference> <reviewer> <out.json>
 *       The release record, completed with what was published and who accepted the findings.
 *
 * Reads GitHub's API with GITHUB_TOKEN and changes nothing there.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { tagsFor } from "./release-rehearsal.mjs";

export const BRANCH = "v3.0.0";

/** What the reviewer writes: it names the image, so an approval cannot be meant for another one. */
export const comment = (digest) => {
  if (!/^sha256:[0-9a-f]{64}$/.test(digest ?? "")) throw new Error(`not a digest: ${digest}`);
  return `accept ${digest.slice(0, 19)}`;
};

export function requestProblems({ version, repositoryVersion, ref, environment, branches }) {
  const problems = [];
  if (version !== repositoryVersion) problems.push(`asked for ${version}, but this commit is ${repositoryVersion}`);
  if (!/-beta\.[1-9]\d*$/.test(repositoryVersion) || tagsFor(repositoryVersion).length !== 1) problems.push(`${repositoryVersion} is not a beta; this workflow publishes nothing else`);
  if (ref !== `refs/heads/${BRANCH}`) problems.push(`runs on ${ref}, not on ${BRANCH}`);
  if (!environment) return [...problems, "the environment does not exist, and GitHub would create it unprotected"];
  const reviewers = environment.protection_rules?.find((rule) => rule.type === "required_reviewers")?.reviewers ?? [];
  if (!reviewers.length) problems.push("the environment has no required reviewer");
  const allowed = (branches ?? []).map((branch) => branch.name);
  if (!environment.deployment_branch_policy?.custom_branch_policies || allowed.length !== 1 || allowed[0] !== BRANCH) {
    problems.push(`the environment must allow the branch ${BRANCH} only`);
  }
  return problems;
}

/** The login of the reviewer who approved this image in this environment, or null. */
export function reviewerOf(approvals, environment, digest) {
  const wanted = comment(digest);
  const found = approvals.find((approval) => approval.state === "approved"
    && approval.environments?.some((each) => each.name === environment)
    && (approval.comment ?? "").split(/\r?\n/).some((line) => line.trim() === wanted));
  return found?.user?.login ?? null;
}

async function github(path, { missing } = {}) {
  const response = await fetch(`${process.env.GITHUB_API_URL}/repos/${process.env.GITHUB_REPOSITORY}/${path}`, {
    headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
  });
  if (response.status === 404 && missing !== undefined) return missing;
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}`);
  return response.json();
}

const read = (path) => JSON.parse(readFileSync(path, "utf8"));

async function main([command, ...args]) {
  if (command === "request" && args.length === 2) {
    const [version, name] = args;
    const path = `environments/${encodeURIComponent(name)}`;
    const environment = await github(path, { missing: null });
    const branches = environment ? (await github(`${path}/deployment-branch-policies`, { missing: {} })).branch_policies : [];
    const repositoryVersion = read(new URL("../app/package.json", import.meta.url)).version;
    const problems = requestProblems({ version, repositoryVersion, ref: process.env.GITHUB_REF, environment, branches });
    if (problems.length) throw new Error(`nothing will be built:\n- ${problems.join("\n- ")}`);
    console.log(`${version} may be published after approval in ${name}`);
  } else if (command === "ask" && args.length === 2) {
    const [record, findings] = args.map(read);
    const lines = [`## Approval of ${record.version}`, "", `Image \`${record.rehearsalDigest}\`, commit \`${record.revision}\`.`, "",
      `${findings.length} High finding(s) without a fix remain in it. Approving accepts them for this image.`, "",
      ...(findings.length ? ["| CVE | Package | Version |", "|---|---|---|", ...findings.map((found) => `| ${found.id} | ${found.package} | ${found.version} |`), ""] : []),
      "To publish, approve the waiting job with exactly this comment:", "", "```text", comment(record.rehearsalDigest), "```", ""];
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n"));
    else console.log(lines.join("\n"));
  } else if (command === "confirm" && args.length === 2) {
    const [environment, digest] = args;
    const reviewer = reviewerOf(await github(`actions/runs/${process.env.GITHUB_RUN_ID}/approvals`), environment, digest);
    if (!reviewer) throw new Error(`no reviewer approved this image. Run the failed job again and approve it with the comment: ${comment(digest)}`);
    console.log(`approved by ${reviewer}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `reviewer=${reviewer}\n`);
  } else if (command === "record" && args.length === 5) {
    const [record, findings] = args.slice(0, 2).map(read);
    const [reference, reviewer, out] = args.slice(2);
    const { rehearsalDigest, ...rest } = record;
    writeFileSync(out, `${JSON.stringify({ ...rest, published: true, reference, digest: rehearsalDigest, publishedAt: new Date().toISOString(), highFindingsAcceptedBy: reviewer, highFindings: findings }, null, 2)}\n`);
    console.log(`${reference}@${rehearsalDigest} recorded`);
  } else {
    console.error("Usage: release-approval.mjs request <version> <environment> | ask <record> <findings> | confirm <environment> <digest> | record <record> <findings> <reference> <reviewer> <out>");
    return 2;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
    console.error(`release-approval: ${error.message}`);
    process.exit(1);
  });
}
