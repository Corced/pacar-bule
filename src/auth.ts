import { createHash, timingSafeEqual } from "node:crypto";

// Identity is a short hash of the token: stable per caller, reveals nothing.
export const identityOf = (token: string): string =>
  createHash("sha256").update(token).digest("hex").slice(0, 12);

/** Bearer token -> identity, or null. Compares every candidate, no early exit. */
export function authenticate(header: string | undefined, clientTokens: string[]): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec((header ?? "").trim());
  if (!match) return null;
  const token = match[1]!;
  const presented = createHash("sha256").update(token).digest();
  let ok = false;
  for (const candidate of clientTokens) {
    if (timingSafeEqual(presented, createHash("sha256").update(candidate).digest())) ok = true;
  }
  return ok ? identityOf(token) : null;
}
