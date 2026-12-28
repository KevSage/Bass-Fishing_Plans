// src/lib/catch-local.ts
/** Matching unsent catches on this phone against the server's list. */

type Matchable = { clientId?: string; caughtAt: string; lakeName: string; weight?: number };

/**
 * Is this unsent catch already on the server? By client_id when both copies
 * have one (exact). Otherwise the older match: same time, lake and weight.
 */
export function isOnServer(local: Matchable, server: Matchable[]): boolean {
  if (local.clientId && server.some((e) => e.clientId === local.clientId)) return true;
  return server.some((e) =>
    (!local.clientId || !e.clientId) &&
    e.caughtAt === local.caughtAt && e.lakeName === local.lakeName && e.weight === local.weight);
}
