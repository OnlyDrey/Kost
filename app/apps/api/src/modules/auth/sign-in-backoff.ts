/**
 * Slows down one address that keeps failing for one user name (IPA-23). The account's own lock
 * stops guessing from everywhere; without this, the same address could renew that lock for ever and
 * keep the owner out. Each new round of failures doubles the wait. Kept in memory: a restart forgets it.
 */
const FORGET_AFTER = 24 * 60 * 60_000;
const MAX_WAIT = 24 * 60 * 60_000;
const MAX_ENTRIES = 5_000;

export class SignInBackoff {
  private readonly entries = new Map<string, { failures: number; rounds: number; until: number; seen: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  isWaiting(origin: string): boolean {
    return (this.entries.get(origin)?.until ?? 0) > this.now();
  }

  failed(origin: string, attempts: number, waitMs: number): void {
    const now = this.now();
    const known = this.entries.get(origin);
    const entry = known && now - Math.max(known.seen, known.until) < FORGET_AFTER ? known : { failures: 0, rounds: 0, until: 0, seen: now };
    entry.seen = now;
    if (++entry.failures >= attempts) {
      entry.until = now + Math.min(waitMs * 2 ** entry.rounds, MAX_WAIT);
      entry.failures = 0;
      entry.rounds++;
    }
    // The least recently used goes first.
    this.entries.delete(origin);
    this.entries.set(origin, entry);
    if (this.entries.size > MAX_ENTRIES) this.entries.delete(this.entries.keys().next().value!);
  }

  succeeded(origin: string): void {
    this.entries.delete(origin);
  }
}
