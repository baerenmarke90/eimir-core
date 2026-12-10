/**
 * Provider returns that a running flow waits for itself.
 *
 * In the apps a provider return arrives as a delivered link. Sign-in and
 * re-authentication can share the same verified callback address, so a flow
 * that waits for its own return claims the state it started with. The
 * identity entry intake then leaves that delivery to the waiting flow instead
 * of treating it as a sign-in. Claims live in memory only.
 */
const claimedStates = new Set<string>();

/** Claim the return carrying `state`; the returned function releases it. */
export function claimOidcReturn(state: string): () => void {
  claimedStates.add(state);
  return () => {
    claimedStates.delete(state);
  };
}

/** Whether a delivered address is the return of a flow that claimed it. */
export function isClaimedOidcReturn(rawUrl: string): boolean {
  if (claimedStates.size === 0) return false;
  try {
    const state = new URL(rawUrl).searchParams.get('state');
    return state !== null && claimedStates.has(state);
  } catch {
    return false;
  }
}
