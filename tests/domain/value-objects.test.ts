import { describe, expect, it } from "vitest";
import {
  createBorrowWindow,
  createNeighborhood,
  createRatingScore,
  neighborhoodsMatch,
  windowsOverlap,
} from "@/domain/value-objects";

const NOW = new Date("2026-12-02T10:00:00.000Z");

describe("Value Objects — Domain Invariants", () => {
  describe("Neighborhood", () => {
    it("normalizes whitespace and casing for equality checks while preserving display label", () => {
      const a = createNeighborhood("  Maple   Heights ");
      const b = createNeighborhood("maple heights");
      expect(a.ok).toBe(true);
      expect(b.ok).toBe(true);
      if (!a.ok || !b.ok) return;

      expect(a.value.label).toBe("Maple Heights");
      expect(a.value.normalized).toBe("maple heights");
      expect(neighborhoodsMatch(a.value, b.value)).toBe(true);
    });

    it("rejects empty, 1-char, or oversized neighborhood names", () => {
      expect(createNeighborhood("   ").ok).toBe(false);
      expect(createNeighborhood("A").ok).toBe(false);
      expect(createNeighborhood("x".repeat(81)).ok).toBe(false);
    });
  });

  describe("BorrowWindow", () => {
    it("rejects invalid dates, inverted ranges, past start dates, and durations over 30 days", () => {
      const invalidDate = createBorrowWindow("not-a-date", "2026-12-05T10:00:00.000Z", NOW);
      expect(invalidDate.ok).toBe(false);

      const inverted = createBorrowWindow(
        "2026-12-05T10:00:00.000Z",
        "2026-12-05T10:00:00.000Z",
        NOW,
      );
      expect(inverted.ok).toBe(false);

      const inPast = createBorrowWindow(
        "2026-12-01T09:59:59.000Z",
        "2026-12-05T10:00:00.000Z",
        NOW,
      );
      expect(inPast.ok).toBe(false);

      const tooLong = createBorrowWindow(
        "2026-12-02T12:00:00.000Z",
        "2027-01-05T12:00:00.000Z",
        NOW,
      );
      expect(tooLong.ok).toBe(false);
    });

    it("treats half-open boundaries as non-overlapping and interior intersections as overlapping", () => {
      const w1 = createBorrowWindow("2026-12-03T10:00:00.000Z", "2026-12-05T10:00:00.000Z", NOW);
      const backToBack = createBorrowWindow(
        "2026-12-05T10:00:00.000Z",
        "2026-12-07T10:00:00.000Z",
        NOW,
      );
      const overlapping = createBorrowWindow(
        "2026-12-04T12:00:00.000Z",
        "2026-12-06T12:00:00.000Z",
        NOW,
      );

      expect(w1.ok && backToBack.ok && overlapping.ok).toBe(true);
      if (!w1.ok || !backToBack.ok || !overlapping.ok) return;

      expect(windowsOverlap(w1.value, backToBack.value)).toBe(false);
      expect(windowsOverlap(w1.value, overlapping.value)).toBe(true);
      expect(windowsOverlap(overlapping.value, w1.value)).toBe(true);
    });
  });

  describe("RatingScore", () => {
    it("accepts only integer scores 1 through 5", () => {
      for (const valid of [1, 2, 3, 4, 5]) {
        const res = createRatingScore(valid);
        expect(res.ok).toBe(true);
      }
      for (const invalid of [0, 6, -1, 3.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        const res = createRatingScore(invalid);
        expect(res.ok).toBe(false);
        if (!res.ok) expect(res.error.code).toBe("VALIDATION_ERROR");
      }
    });
  });
});
