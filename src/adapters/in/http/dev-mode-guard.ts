/**
 * #1 Security Guard: Disables the local Dev/Memory REST APIs whenever Clerk + Convex
 * Cloud Mode is active so unauthenticated callers cannot spoof `x-lendloop-member-id`.
 */
export function isCloudModeServer(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.NEXT_PUBLIC_CONVEX_URL,
  );
}

export function guardDevRestRoute(): Response | null {
  if (!isCloudModeServer()) return null;
  return Response.json(
    {
      error: {
        code: "NOT_FOUND",
        message: "Local dev REST API is disabled in Clerk + Convex mode.",
      },
    },
    { status: 404 },
  );
}
