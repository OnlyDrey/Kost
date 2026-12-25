import { Injectable, NestMiddleware } from "@nestjs/common";
import { randomUUID } from "crypto";
import type { NextFunction, Request, Response } from "express";

const REDACTED_KEYS = new Set([
  "password",
  "currentpassword",
  "newpassword",
  "passwordhash",
  "token",
  "sessiontoken",
  "tokenhash",
  "secret",
  "totpsecret",
  "encryptedsecret",
  "totpcode",
  "recoverycode",
  "recoverycodes",
  "authorization",
  "cookie",
  "set-cookie",
  "x-csrf-token",
  "x-setup-token",
  "x-setup-session",
  "csrftoken",
  "setuptoken",
  "activationcode",
  "rawcode",
  "kost_setup_session",
  "encryptionkey",
  "app_encryption_key",
  "setup_bootstrap_token",
  "backuppassword",
]);

const LEVEL_WEIGHT: Record<string, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export function redactSensitive(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (REDACTED_KEYS.has(k.toLowerCase())) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = redactSensitive(v, depth + 1);
    }
  }
  return out;
}

/**
 * The fields of a failure that are safe to log. Messages are left out: database
 * and domain errors quote the names, amounts and arguments that caused them.
 */
export function describeError(error: unknown): { name: string; code?: string; frames?: string[] } {
  if (!(error instanceof Error)) return { name: "NonError" };
  const code = (error as { code?: unknown }).code;
  // Drop the message first so that nothing inside it can pass for a stack frame.
  const frames = (error.stack ?? "").split(error.message || "\0").pop()!
    .split("\n").filter((line) => /^\s+at /.test(line)).map((line) => line.trim());
  return {
    name: error.name,
    ...(typeof code === "string" ? { code } : {}),
    ...(frames.length ? { frames } : {}),
  };
}

@Injectable()
export class StructuredLogger {
  private levelWeight: number;

  constructor(level = process.env["LOG_LEVEL"] ?? "info") {
    this.levelWeight = LEVEL_WEIGHT[level] ?? LEVEL_WEIGHT["info"]!;
  }

  setLevel(level: string): void {
    this.levelWeight = LEVEL_WEIGHT[level] ?? LEVEL_WEIGHT["info"]!;
  }

  private emit(level: "debug" | "info" | "warn" | "error", message: string, meta?: Record<string, unknown>): void {
    if ((LEVEL_WEIGHT[level] ?? 20) < this.levelWeight) return;
    if (process.env["NODE_ENV"] === "test" && level !== "error") return;
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...(meta ? (redactSensitive(meta) as Record<string, unknown>) : {}),
    };
    const line = JSON.stringify(entry);
    if (level === "error") {
      process.stderr.write(`${line}\n`);
    } else {
      process.stdout.write(`${line}\n`);
    }
  }

  debug(message: string, meta?: Record<string, unknown>): void {
    this.emit("debug", message, meta);
  }
  info(message: string, meta?: Record<string, unknown>): void {
    this.emit("info", message, meta);
  }
  warn(message: string, meta?: Record<string, unknown>): void {
    this.emit("warn", message, meta);
  }
  error(message: string, meta?: Record<string, unknown>): void {
    this.emit("error", message, meta);
  }
}

@Injectable()
export class RequestCorrelationMiddleware implements NestMiddleware {
  use(req: Request & { requestId?: string }, res: Response, next: NextFunction): void {
    const incoming = req.header("x-request-id");
    const requestId =
      incoming && /^[a-zA-Z0-9._-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    next();
  }
}
