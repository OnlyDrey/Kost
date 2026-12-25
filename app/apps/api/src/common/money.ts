import {
  CallHandler,
  ExecutionContext,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { map, type Observable } from "rxjs";
import { DomainException } from "./errors";

/**
 * Recursively converts BigInt monetary minor-unit values to decimal strings
 * and Date instances to UTC ISO-8601 strings for deterministic JSON serialization.
 */
export function serializeJsonValue(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (Buffer.isBuffer(value)) return value;
  if (Array.isArray(value)) {
    return value.map((item) => serializeJsonValue(item));
  }
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    result[key] = serializeJsonValue(val);
  }
  return result;
}

@Injectable()
export class BigIntSerializationInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map((data) => serializeJsonValue(data)));
  }
}

/** Beyond this a client cannot hold the amount exactly, and refuses to load it. */
const MAX_MINOR = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Parses an integer minor-unit amount from a string, number, or bigint.
 * Rejects floating-point numbers and malformed strings.
 */
export function parseMinorUnits(
  input: string | number | bigint,
  fieldName = "amountMinor",
  opts?: { allowNegative?: boolean; allowZero?: boolean },
): bigint {
  const allowNegative = opts?.allowNegative ?? false;
  const allowZero = opts?.allowZero ?? true;

  let value: bigint;
  if (typeof input === "bigint") {
    value = input;
  } else if (typeof input === "number") {
    if (!Number.isSafeInteger(input)) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_MONEY_AMOUNT",
        `${fieldName} must be an integer minor-unit value.`,
        { fieldErrors: [{ field: fieldName, code: "INVALID_INTEGER", message: "Must be integer minor units" }] },
      );
    }
    value = BigInt(input);
  } else if (typeof input === "string") {
    const trimmed = input.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_MONEY_AMOUNT",
        `${fieldName} must be a signed integer minor-unit string.`,
        { fieldErrors: [{ field: fieldName, code: "INVALID_MONEY_STRING", message: "Must be integer minor units string" }] },
      );
    }
    value = BigInt(trimmed);
  } else {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_MONEY_AMOUNT",
      `${fieldName} is required.`,
    );
  }

  if (value > MAX_MINOR || value < -MAX_MINOR) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_MONEY_AMOUNT",
      `${fieldName} is outside the supported range.`,
      { fieldErrors: [{ field: fieldName, code: "OUT_OF_RANGE", message: "Amount is too large" }] },
    );
  }

  if (!allowNegative && value < 0n) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "NEGATIVE_MONEY_NOT_ALLOWED",
      `${fieldName} cannot be negative.`,
      { fieldErrors: [{ field: fieldName, code: "MIN_VALUE", message: "Cannot be negative" }] },
    );
  }
  if (!allowZero && value === 0n) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "ZERO_MONEY_NOT_ALLOWED",
      `${fieldName} must be non-zero.`,
      { fieldErrors: [{ field: fieldName, code: "NON_ZERO", message: "Must be non-zero" }] },
    );
  }
  return value;
}

export function parseOptionalMinorUnits(
  input: string | number | bigint | null | undefined,
  fieldName = "amountMinor",
  opts?: { allowNegative?: boolean; allowZero?: boolean },
): bigint | null {
  if (input === null || input === undefined) return null;
  return parseMinorUnits(input, fieldName, opts);
}
