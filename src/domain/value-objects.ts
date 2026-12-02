import { domainError, type DomainError } from "./errors";
import { err, ok, type Result } from "./result";

const MAX_BORROW_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Value Object: Neighborhood
 * Preserves human-readable display label while normalizing casing and spacing
 * for consistent policy comparisons.
 */
export interface Neighborhood {
  readonly label: string;
  readonly normalized: string;
}

export function createNeighborhood(raw: string): Result<Neighborhood, DomainError> {
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (collapsed.length < 2 || collapsed.length > 80) {
    return err(
      domainError(
        "VALIDATION_ERROR",
        "Neighborhood must be between 2 and 80 characters.",
      ),
    );
  }
  return ok({
    label: collapsed,
    normalized: collapsed.toLowerCase(),
  });
}

export function neighborhoodsMatch(a: Neighborhood, b: Neighborhood): boolean {
  return a.normalized === b.normalized;
}

/**
 * Value Object: BorrowWindow
 * Half-open time interval [startDate, dueDate) in ISO-8601 UTC.
 * Enforces start < due, non-past start relative to Clock, and <= 30 days.
 */
export interface BorrowWindow {
  readonly startDate: string;
  readonly dueDate: string;
}

export function createBorrowWindow(
  startIso: string,
  dueIso: string,
  now: Date,
): Result<BorrowWindow, DomainError> {
  const start = new Date(startIso);
  const due = new Date(dueIso);

  if (Number.isNaN(start.getTime()) || Number.isNaN(due.getTime())) {
    return err(domainError("VALIDATION_ERROR", "Borrow window dates must be valid ISO-8601 timestamps."));
  }
  if (start.getTime() < now.getTime()) {
    return err(domainError("VALIDATION_ERROR", "Borrow start date cannot be in the past."));
  }
  if (due.getTime() <= start.getTime()) {
    return err(domainError("VALIDATION_ERROR", "Borrow due date must be strictly after start date."));
  }
  const durationDays = (due.getTime() - start.getTime()) / MS_PER_DAY;
  if (durationDays > MAX_BORROW_DAYS) {
    return err(
      domainError(
        "VALIDATION_ERROR",
        `Borrow duration cannot exceed ${MAX_BORROW_DAYS} days.`,
        { maxDays: MAX_BORROW_DAYS },
      ),
    );
  }

  return ok({
    startDate: start.toISOString(),
    dueDate: due.toISOString(),
  });
}

/** Half-open interval intersection: [a.start, a.due) overlaps [b.start, b.due). */
export function windowsOverlap(a: BorrowWindow, b: BorrowWindow): boolean {
  const aStart = Date.parse(a.startDate);
  const aDue = Date.parse(a.dueDate);
  const bStart = Date.parse(b.startDate);
  const bDue = Date.parse(b.dueDate);
  return aStart < bDue && bStart < aDue;
}

/**
 * Value Object: RatingScore
 * Strictly integer 1..5.
 */
export type RatingScore = 1 | 2 | 3 | 4 | 5;

export function createRatingScore(value: number): Result<RatingScore, DomainError> {
  if (!Number.isInteger(value) || value < 1 || value > 5) {
    return err(domainError("VALIDATION_ERROR", "Rating must be an integer between 1 and 5."));
  }
  return ok(value as RatingScore);
}
