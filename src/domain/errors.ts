export type DomainErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "SELF_BORROW_FORBIDDEN"
  | "TOOL_UNAVAILABLE"
  | "NEIGHBORHOOD_MISMATCH"
  | "LOAN_DATE_CONFLICT"
  | "INVALID_STATE_TRANSITION"
  | "REVIEW_NOT_ALLOWED"
  | "DUPLICATE_REVIEW";

export class DomainError extends Error {
  constructor(
    public readonly code: DomainErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export function domainError(
  code: DomainErrorCode,
  message: string,
  details?: Record<string, unknown>,
): DomainError {
  return new DomainError(code, message, details);
}
