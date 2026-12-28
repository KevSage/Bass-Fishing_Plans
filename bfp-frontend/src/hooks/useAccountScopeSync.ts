// src/hooks/useAccountScopeSync.ts
/**
 * Keeps lib/account-scope in step with the signed-in account (Clerk on web,
 * native auth in the app). Mounted once, in App.
 */
import { useEffect } from "react";
import { usePlatformAuth, usePlatformUser } from "@/hooks/usePlatformAuth";
import { setAccount } from "@/lib/account-scope";

export function useAccountScopeSync(): void {
  const { isLoaded, isSignedIn } = usePlatformAuth();
  const { user, isLoaded: userLoaded } = usePlatformUser();
  // Email is the account key everywhere else (server, waypoints); the user id only if a login has none
  const email = user?.primaryEmailAddress?.emailAddress || (user?.id ? `id:${user.id}` : null);

  useEffect(() => {
    if (!isLoaded || !userLoaded) return;      // still loading: keep the remembered account
    // Development-only previews (/dev/*) run signed out with a sample account; leave it alone
    if (import.meta.env.DEV && typeof window !== "undefined" && window.location.pathname.startsWith("/dev/")) return;
    if (!isSignedIn) setAccount(null);
    else if (email) setAccount(email);
  }, [isLoaded, userLoaded, isSignedIn, email]);
}
