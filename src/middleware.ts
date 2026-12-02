import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { clerkMiddleware } from "@clerk/nextjs/server";

const clerkHandler = clerkMiddleware();

/**
 * Dual-mode middleware:
 * - When Clerk keys are configured: attaches Clerk auth session to requests
 *   (routes enforce auth/HMAC explicitly inside Convex mutations and API routes).
 * - When Clerk keys are unset (local Dev/Memory prototype): passes straight through.
 */
export default function middleware(req: NextRequest, evt: NextFetchEvent) {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || !process.env.CLERK_SECRET_KEY) {
    return NextResponse.next();
  }
  return clerkHandler(req, evt);
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
