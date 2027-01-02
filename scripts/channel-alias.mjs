#!/usr/bin/env node
// A repeated older run must never downgrade a moving prerelease channel.
import { pathToFileURL } from "node:url";

export function aliasDecision(candidate, current = "") {
  const parse = (version) => {
    const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-(alpha|beta)\.([1-9]\d*)$/.exec(version);
    if (!match || match[0] !== version || version.length > 128) throw new Error(`Not an alpha/beta release: ${version}`);
    return { channel: match[4], numbers: [match[1], match[2], match[3], match[5]].map(BigInt) };
  };
  const next = parse(candidate);
  if (!current) return "advance";
  const previous = parse(current);
  if (previous.channel !== next.channel) throw new Error("Channel alias points to another release channel");
  for (let i = 0; i < next.numbers.length; i++) {
    if (next.numbers[i] > previous.numbers[i]) return "advance";
    if (next.numbers[i] < previous.numbers[i]) return "keep";
  }
  return "same";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4) throw new Error("Usage: channel-alias.mjs <candidate> <current-or-empty>");
    console.log(aliasDecision(process.argv[2], process.argv[3]));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
