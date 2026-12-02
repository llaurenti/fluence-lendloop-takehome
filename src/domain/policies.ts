import { domainError, type DomainError } from "./errors";
import { err, ok, type Result } from "./result";
import type { Actor, Tool } from "./types";
import { neighborhoodsMatch, type Neighborhood } from "./value-objects";

/**
 * Pluggable Neighborhood Visibility & Borrowing Policy.
 * - "same_neighborhood": Stage 1 default — members only browse & borrow within their own neighborhood.
 * - "all_with_filter":   Stage 2 evolution — cross-neighborhood discovery with optional filter.
 */
export type NeighborhoodAccessPolicy = "same_neighborhood" | "all_with_filter";

export function assertNeighborhoodBorrowAllowed(
  actor: Actor,
  tool: Tool,
  policy: NeighborhoodAccessPolicy,
): Result<void, DomainError> {
  if (policy === "all_with_filter") return ok(undefined);

  if (!neighborhoodsMatch(actor.neighborhood, tool.neighborhood)) {
    return err(
      domainError(
        "NEIGHBORHOOD_MISMATCH",
        `This tool is only available to neighbors in ${tool.neighborhood.label}.`,
        {
          actorNeighborhood: actor.neighborhood.label,
          toolNeighborhood: tool.neighborhood.label,
        },
      ),
    );
  }
  return ok(undefined);
}

/**
 * Resolves the effective neighborhood constraint for catalog search.
 * Under `same_neighborhood`, always scopes to the actor's own neighborhood
 * (unless the actor is an admin explicitly querying another neighborhood).
 */
export function resolveEffectiveSearchNeighborhood(
  actor: Actor | null,
  requestedNeighborhood: Neighborhood | undefined,
  policy: NeighborhoodAccessPolicy,
): Neighborhood | undefined {
  if (policy === "all_with_filter") {
    return requestedNeighborhood;
  }
  if (!actor) return requestedNeighborhood;
  if (actor.role === "admin" && requestedNeighborhood) {
    return requestedNeighborhood;
  }
  return actor.neighborhood;
}
