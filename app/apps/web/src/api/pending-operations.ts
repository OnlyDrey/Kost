/**
 * Writes that carry an operation identity and have not been answered (PD-21), so
 * that they can be asked about after the browser has been restarted. Only the
 * account's ID, the random identity and the time are stored: no amounts, names,
 * form contents or credentials.
 */
import { recordedOperations } from "@kost/contracts";

export const PENDING_STORAGE_KEY = "kost.unconfirmed-operations";
const LOCK_PREFIX = "kost-operation:";
const LIMIT = 50;

export interface PendingOperation {
  owner: string;
  key: string;
  at: number;
}

export interface OperationTracker {
  /** The server accepted it. */
  confirmed(): void;
  /** No usable answer: it may or may not have been recorded. */
  unanswered(): void;
  /** The server refused this attempt. An earlier unanswered one stays open. */
  refused(): void;
}

const routes = Object.values(recordedOperations)
  .map((route) => new RegExp(`^${route.replace(/:\w+/g, "[^/]+")}$`));

/** Only writes the server keeps a receipt for: anything else could be wrongly reported as not recorded. */
export const isRecordedRoute = (path: string) => routes.some((route) => route.test(path.split("?")[0]!));

function read(): PendingOperation[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PENDING_STORAGE_KEY) ?? "[]");
    return (Array.isArray(stored) ? stored : []).filter((row): row is PendingOperation =>
      typeof row?.owner === "string" && typeof row?.key === "string" && typeof row?.at === "number");
  } catch {
    return [];
  }
}

function write(rows: PendingOperation[]): void {
  try {
    if (rows.length) localStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify(rows));
    else localStorage.removeItem(PENDING_STORAGE_KEY);
  } catch {
    // Without storage the protection covers this page only, as before.
  }
}

/** Tells other tabs that this one is still working on the identity. Ends with the tab. */
function lock(key: string): () => void {
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  void navigator.locks?.request(LOCK_PREFIX + key, () => held)?.catch(() => undefined);
  return () => release();
}

async function lockedByTabs(): Promise<Set<string>> {
  try {
    const state = await navigator.locks?.query();
    return new Set((state?.held ?? []).map((row) => row.name ?? "")
      .filter((name) => name.startsWith(LOCK_PREFIX)).map((name) => name.slice(LOCK_PREFIX.length)));
  } catch {
    return new Set();
  }
}

export class PendingOperations {
  /** The signed-in account's ID; empty when nobody is known to be signed in. */
  owner = "";
  /** Identities this page may still send again. They are not looked up while it holds them. */
  private readonly held = new Map<string, { uncertain: boolean; unlock: () => void }>();
  private readonly released = new Set<string>();

  begin(path: string, key: string): OperationTracker | undefined {
    if (!this.owner || !isRecordedRoute(path)) return undefined;
    let entry = this.held.get(key);
    if (!entry) {
      entry = { uncertain: false, unlock: lock(key) };
      this.held.set(key, entry);
      this.released.delete(key);
      write([...read().filter((row) => row.key !== key), { owner: this.owner, key, at: Date.now() }].slice(-LIMIT));
    }
    const attempt = entry;
    return {
      confirmed: () => this.forget([key]),
      unanswered: () => { attempt.uncertain = true; },
      refused: () => { if (!attempt.uncertain) this.forget([key]); },
    };
  }

  /** This page will not send the identity again, so it can be looked up. */
  release(key: string): void {
    const entry = this.held.get(key);
    if (!entry) return;
    this.held.delete(key);
    this.released.add(key);
    entry.unlock();
  }

  releaseAll(): void {
    for (const key of [...this.held.keys()]) this.release(key);
  }

  forget(keys: string[]): void {
    for (const key of keys) this.release(key);
    write(read().filter((row) => !keys.includes(row.key)));
  }

  /** This account's unanswered writes that no open page is still handling. */
  async unresolved(): Promise<PendingOperation[]> {
    if (!this.owner) return [];
    const owner = this.owner;
    const elsewhere = await lockedByTabs();
    return read().filter((row) => row.owner === owner && !this.held.has(row.key) &&
      (this.released.has(row.key) || !elsewhere.has(row.key)));
  }
}
