/**
 * Clerk JWT configuration for Convex.
 * Set CLERK_JWT_ISSUER_DOMAIN in Convex env vars:
 *   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-app>.clerk.accounts.dev
 */
const authConfig = {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN ?? "",
      applicationID: "convex",
    },
  ],
};

export default authConfig;
