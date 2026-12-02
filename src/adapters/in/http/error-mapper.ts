import type { DomainError, DomainErrorCode } from "@/domain/errors";

const STATUS_MAP: Record<DomainErrorCode, number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  SELF_BORROW_FORBIDDEN: 403,
  NEIGHBORHOOD_MISMATCH: 403,
  NOT_FOUND: 404,
  VALIDATION_ERROR: 400,
  TOOL_UNAVAILABLE: 409,
  LOAN_DATE_CONFLICT: 409,
  INVALID_STATE_TRANSITION: 409,
  REVIEW_NOT_ALLOWED: 409,
  DUPLICATE_REVIEW: 409,
};

export function domainErrorToHttpStatus(code: DomainErrorCode): number {
  return STATUS_MAP[code] ?? 400;
}

export function domainErrorResponse(error: DomainError) {
  return Response.json(
    {
      error: {
        code: error.code,
        message: error.message,
        details: error.details ?? null,
      },
    },
    { status: domainErrorToHttpStatus(error.code) },
  );
}
