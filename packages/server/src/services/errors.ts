import type { z } from "zod";

export type ServiceErrorCode =
  "not_found" | "forbidden" | "conflict" | "invalid" | "payload_too_large" | "rate_limited";

export class ServiceError extends Error {
  override name = "ServiceError";
  constructor(
    readonly code: ServiceErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

export class NotFoundError extends ServiceError {
  override name = "NotFoundError";
  constructor(message: string) {
    super("not_found", message);
  }
}

export class ForbiddenError extends ServiceError {
  override name = "ForbiddenError";
  constructor(message: string) {
    super("forbidden", message);
  }
}

export class ConflictError extends ServiceError {
  override name = "ConflictError";
  constructor(message: string, options?: { cause?: unknown }) {
    super("conflict", message, options);
  }
}

export class InvalidInputError extends ServiceError {
  override name = "InvalidInputError";
  constructor(
    message: string,
    readonly issues: readonly { path: string; message: string }[] = [],
  ) {
    super("invalid", message);
  }
}

export class PayloadTooLargeError extends ServiceError {
  override name = "PayloadTooLargeError";
  constructor(message: string) {
    super("payload_too_large", message);
  }
}

export class RateLimitedError extends ServiceError {
  override name = "RateLimitedError";
  constructor(
    message: string,
    readonly retryAfterSeconds: number,
  ) {
    super("rate_limited", message);
  }
}

export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issues = result.error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
  const summary = issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join("; ");
  throw new InvalidInputError(summary, issues);
}

export function isUniqueViolation(error: unknown): boolean {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    if ("code" in e && e.code === "23505") return true;
  }
  return false;
}

/** Runs `write`, and reports a unique value that is already taken as a conflict with `message`. */
export async function orConflict<T>(message: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (cause) {
    throw isUniqueViolation(cause) ? new ConflictError(message, { cause }) : cause;
  }
}
