import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { Request, Response } from "express";
import { StructuredLogger } from "./logger";

export interface FieldError {
  field: string;
  code: string;
  message: string;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  fieldErrors?: FieldError[];
  currentVersion?: number;
  details?: Record<string, unknown>;
  requestId: string;
}

export class DomainException extends HttpException {
  public readonly code: string;
  public readonly fieldErrors?: FieldError[];
  public readonly currentVersion?: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    status: HttpStatus,
    code: string,
    message: string,
    opts?: {
      fieldErrors?: FieldError[];
      currentVersion?: number;
      details?: Record<string, unknown>;
    },
  ) {
    super({ code, message, ...opts }, status);
    this.code = code;
    this.fieldErrors = opts?.fieldErrors;
    this.currentVersion = opts?.currentVersion;
    this.details = opts?.details;
  }
}

export function throwVersionConflict(currentVersion: number, entity = "Record"): never {
  throw new DomainException(
    HttpStatus.CONFLICT,
    "VERSION_CONFLICT",
    `${entity} was modified by another request. Reload and retry.`,
    { currentVersion },
  );
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(
    private readonly logger: StructuredLogger,
    private readonly isProduction: boolean,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { requestId?: string }>();
    const requestId = request.requestId ?? "unknown";

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: ApiErrorBody = {
      code: "INTERNAL_ERROR",
      message: "An unexpected error occurred.",
      requestId,
    };

    if (exception instanceof DomainException) {
      status = exception.getStatus();
      body = {
        code: exception.code,
        message: exception.message,
        ...(exception.fieldErrors ? { fieldErrors: exception.fieldErrors } : {}),
        ...(exception.currentVersion !== undefined
          ? { currentVersion: exception.currentVersion }
          : {}),
        ...(exception.details ? { details: exception.details } : {}),
        requestId,
      };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const raw = exception.getResponse();
      if (typeof raw === "string") {
        body = {
          code: this.statusToCode(status),
          message: raw,
          requestId,
        };
      } else if (raw && typeof raw === "object") {
        const obj = raw as Record<string, unknown>;
        const msg = obj["message"];
        if (Array.isArray(msg)) {
          body = {
            code: "VALIDATION_ERROR",
            message: "Request validation failed.",
            fieldErrors: msg.map((m) => ({
              field: "body",
              code: "INVALID",
              message: String(m),
            })),
            requestId,
          };
        } else {
          body = {
            code: typeof obj["code"] === "string" ? obj["code"] : this.statusToCode(status),
            message: typeof msg === "string" ? msg : "Request failed.",
            requestId,
          };
        }
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === "P2002") {
        status = HttpStatus.CONFLICT;
        body = {
          code: "UNIQUE_CONFLICT",
          message: "A record with the same unique identifier already exists.",
          requestId,
        };
      } else if (exception.code === "P2025") {
        status = HttpStatus.NOT_FOUND;
        body = {
          code: "NOT_FOUND",
          message: "Requested record was not found.",
          requestId,
        };
      } else if (exception.code === "P2003") {
        status = HttpStatus.BAD_REQUEST;
        body = {
          code: "FOREIGN_KEY_VIOLATION",
          message: "Referenced record does not exist or cannot be removed while in use.",
          requestId,
        };
      }
    }

    if (status >= 500) {
      const prismaCode =
        typeof (exception as { code?: unknown })?.code === "string"
          ? (exception as { code: string }).code
          : undefined;
      this.logger.error("Unhandled exception", {
        requestId,
        method: request.method,
        path: request.originalUrl ?? request.path,
        status,
        env: this.isProduction ? "production" : "development",
        error:
          exception instanceof Error
            ? {
                name: exception.name,
                message: exception.message,
                ...(prismaCode ? { code: prismaCode } : {}),
                ...(exception.stack ? { stack: exception.stack } : {}),
              }
            : String(exception),
      });
    } else {
      this.logger.warn("Handled client error", {
        requestId,
        method: request.method,
        path: request.path,
        status,
        code: body.code,
      });
    }

    response.status(status).json(body);
  }

  private statusToCode(status: number): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return "BAD_REQUEST";
      case HttpStatus.UNAUTHORIZED:
        return "UNAUTHENTICATED";
      case HttpStatus.FORBIDDEN:
        return "FORBIDDEN";
      case HttpStatus.NOT_FOUND:
        return "NOT_FOUND";
      case HttpStatus.CONFLICT:
        return "CONFLICT";
      case HttpStatus.TOO_MANY_REQUESTS:
        return "RATE_LIMITED";
      default:
        return "HTTP_ERROR";
    }
  }
}
