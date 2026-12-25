import { AsyncLocalStorage } from "node:async_hooks";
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

export const databaseAdmission = new MaintenanceAdmission();
