import "server-only";
import { checkG2BulkPlayer } from "@/lib/suppliers/g2bulk";

export const VERIFICATION_DEADLINE_MS = 11_000;
// Reserve the rest of the verification deadline for WebBuilder on transient failures.
const G2BULK_LOOKUP_MS = 2_500;

// A nickname lookup does not establish eligibility for a specific WebBuilder product.
export async function lookupG2BulkPlayer(
  code: string,
  userId: string,
  serverId: string | undefined,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const lookupSignal = AbortSignal.any([signal, AbortSignal.timeout(G2BULK_LOOKUP_MS)]);
  const result = await checkG2BulkPlayer(code, userId, serverId, lookupSignal).catch(() => null);
  signal.throwIfAborted();
  if (!result || lookupSignal.aborted) return null;
  if (result.isInvalidId) {
    return { success: false as const, unavailable: false, message: serverId
      ? "Player account not found. Please check your Player ID and Zone ID."
      : "Player account not found. Please check your Player ID." };
  }
  if (!result.success || !result.playerName?.trim()) return null;
  return { success: true as const, playerName: result.playerName.trim(), region: result.region };
}
