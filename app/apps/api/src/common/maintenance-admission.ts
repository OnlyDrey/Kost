import { AsyncLocalStorage } from "node:async_hooks";
import type { NextFunction, Request, Response } from "express";
import { DomainException } from "./errors";

// This process serves a single SQLite installation. An operator must stop
// other processes sharing its volume before using the offline restore CLI.
export class MaintenanceAdmission {
  private readonly scope = new AsyncLocalStorage<symbol>();
  private readonly active = new Set<symbol>();
  private readonly changes = new Set<() => void>();
  private exclusive = false;

  get closed(): boolean {
    return this.exclusive;
  }

  private unavailable(): DomainException {
    return new DomainException(503, "MAINTENANCE_MODE", "Database maintenance is in progress.");
  }

  enter(): { run<T>(work: () => T): T; finish(): void } {
    if (this.exclusive) throw this.unavailable();
    const token = Symbol();
    this.active.add(token);
    return {
      run: work => this.scope.run(token, work),
      finish: () => {
        if (!this.active.delete(token)) return;
        for (const changed of this.changes) changed();
      },
    };
  }

  async runShared<T>(work: () => Promise<T>): Promise<T> {
    const current = this.scope.getStore();
    if (current && this.active.has(current)) return work();
    const admission = this.enter();
    try { return await admission.run(work); }
    finally { admission.finish(); }
  }

  async runExclusive<T>(work: () => Promise<T>, maxWait = 5000): Promise<T> {
    if (this.exclusive) throw this.unavailable();
    this.exclusive = true;
    const ownToken = this.scope.getStore();
    const remaining = () => this.active.size - (ownToken && this.active.has(ownToken) ? 1 : 0);
    try {
      if (remaining()) {
        await new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            clearTimeout(timeout);
            this.changes.delete(changed);
          };
          const changed = () => { if (!remaining()) { cleanup(); resolve(); } };
          const timeout = setTimeout(() => {
            cleanup();
            reject(new DomainException(503, "MAINTENANCE_DRAIN_TIMEOUT", "Could not safely stop active operations."));
          }, maxWait);
          this.changes.add(changed);
          changed();
        });
      }
      return await work();
    } finally {
      this.exclusive = false;
    }
  }
}

/**
 * Holds a place for each request until the server is done with it.
 *
 * A closed socket is not proof that its write has finished, so a client leaving
 * does not free the place by itself. `finish` is never emitted for a client that
 * left first, which is why ending the response is watched as well. A request
 * that cannot drain fails the restore; the database is not replaced under it.
 */
export const admitRequests = (admission: MaintenanceAdmission) =>
  (req: Request, res: Response, next: NextFunction): void => {
    if (admission.closed) {
      res.status(503).json({ code: "MAINTENANCE_MODE", message: "Database maintenance is in progress." });
      return;
    }
    const place = admission.enter();
    const end = res.end.bind(res) as (...args: unknown[]) => Response;
    res.end = ((...args: unknown[]) => {
      const ended = end(...args);
      if (res.destroyed) place.finish();
      return ended;
    }) as Response["end"];
    res.once("finish", place.finish);
    res.once("close", () => { if (res.writableEnded) place.finish(); });
    // A request whose body never arrived in full never reached its handler, so
    // nothing is writing for it: a cut-off upload must not block a later restore.
    req.once("close", () => { if (!req.complete) place.finish(); });
    place.run(next);
  };

export const databaseAdmission = new MaintenanceAdmission();
