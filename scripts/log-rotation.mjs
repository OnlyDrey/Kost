// One log stream in size-limited files: name.log is being written, name.1.log is the newest
// rotated one. Nothing here ever removes or renames away the file being written except to
// rotate it, and a failure never stops the caller: the line is kept and the step retried.
import { appendFileSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";

const DAY_MS = 86_400_000;
/** An unfinished line is held back up to this long, so that rotation does not cut it in two. */
const MAX_HELD_BYTES = 64 * 1024;

export function createRotatingLog(path, {
  maxBytes, keep, maxAgeDays,
  warn = () => {},
  files = { appendFileSync, readdirSync, renameSync, rmSync, statSync },
}) {
  const extension = extname(path);
  const stem = path.slice(0, path.length - extension.length);
  const rotated = (index) => `${stem}.${index}${extension}`;
  const sizeOf = (file) => {
    try { return files.statSync(file).size; } catch { return null; }
  };
  let size = sizeOf(path) ?? 0;
  /** After a failed rotation, how large the file grows before the next attempt. */
  let retryAt = 0;

  /** Removes rotated files past their age or number; only this stream's numbered files. */
  function prune(now = Date.now()) {
    const prefix = `${basename(stem)}.`;
    let entries;
    try { entries = files.readdirSync(dirname(path)); } catch { return; }
    for (const entry of entries) {
      if (!entry.startsWith(prefix) || !entry.endsWith(extension)) continue;
      const index = entry.slice(prefix.length, entry.length - extension.length);
      if (!/^[1-9]\d*$/.test(index)) continue;
      const file = join(dirname(path), entry);
      try {
        if (Number(index) > keep || now - files.statSync(file).mtimeMs > maxAgeDays * DAY_MS) files.rmSync(file);
      } catch {
        warn(`could not remove ${entry}; will try again`);
      }
    }
  }

  function rotate() {
    if (size < retryAt) return false;
    try {
      // Shift only up to the first free number. An attempt that failed half way leaves a gap,
      // so repeating it cannot push older files off the end.
      let free = 1;
      while (free < keep && sizeOf(rotated(free)) !== null) free++;
      files.rmSync(rotated(free), { force: true });
      for (let index = free; index > 1; index--) files.renameSync(rotated(index - 1), rotated(index));
      files.renameSync(path, rotated(1));
    } catch {
      // Set first: the warning may be written to this very stream.
      retryAt = size + Math.ceil(maxBytes / 10);
      warn(`could not rotate ${basename(path)}; still writing to it`);
      return false;
    }
    size = 0;
    retryAt = 0;
    prune();
    return true;
  }

  function append(bytes) {
    try {
      // Opened and closed each time, so no handle of ours stands in the way of rotation.
      files.appendFileSync(path, bytes);
      size += bytes.length;
    } catch {
      // A full disk or a locked file must not stop the program whose output this is.
    }
  }

  /** Writes bytes, rotating between lines so that no file grows past the limit. */
  function place(bytes) {
    let rest = bytes;
    while (rest.length) {
      const room = maxBytes - size;
      if (rest.length <= room) return append(rest);
      const lines = room > 0 ? rest.lastIndexOf(10, room - 1) + 1 : 0;
      // Whole lines that still fit; a line longer than a whole file is split.
      const take = lines > 0 ? lines : size === 0 ? maxBytes : 0;
      if (take) append(rest.subarray(0, take));
      rest = rest.subarray(take);
      if (rest.length && !rotate()) return append(rest);
    }
  }

  let held = Buffer.alloc(0);

  return {
    prune,
    /** Puts the previous run's output aside and starts with an empty file. */
    start() {
      if (size > 0) rotate();
      append(Buffer.alloc(0));
      prune();
    },
    /** Takes output as it arrives, which may be in the middle of a line. */
    write(chunk) {
      const data = held.length ? Buffer.concat([held, chunk]) : chunk;
      const complete = data.lastIndexOf(10) + 1;
      const ready = data.length - complete > MAX_HELD_BYTES ? data.length : complete;
      held = Buffer.from(data.subarray(ready));
      place(data.subarray(0, ready));
    },
    /** Writes what is left of an unfinished last line. */
    end() {
      place(held);
      held = Buffer.alloc(0);
    },
  };
}
