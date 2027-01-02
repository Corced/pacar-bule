// In-memory fixed-window per identity: 60s buckets, request count + token count.
// Resets on restart. Fine at one instance; move to a shared store if that changes.
import type { Config } from "./config.ts";

const WINDOW_MS = 60_000;

export type Verdict = { allowed: true } | { allowed: false; retryAfter: number; reason: "rpm" | "tpm" };

type Window = { start: number; requests: number; tokens: number };

export type Limits = {
  /** Count this request against the window. Refuse before incrementing. */
  take(identity: string): Verdict;
  /** Add tokens actually spent. Called after the upstream answers. */
  charge(identity: string, tokens: number): void;
};

export function createLimits(config: Config, now: () => number = Date.now): Limits {
  // ponytail: one Map for the process, keyed by identity, so callers never share a counter.
  // Unbounded in identities, bounded in practice by the issued token list.
  const windows = new Map<string, Window>();

  const current = (identity: string): Window => {
    const t = now();
    const existing = windows.get(identity);
    if (existing && t - existing.start < WINDOW_MS) return existing;
    const fresh: Window = { start: t, requests: 0, tokens: 0 };
    windows.set(identity, fresh);
    return fresh;
  };

  const retryAfter = (window: Window): number =>
    Math.max(1, Math.ceil((window.start + WINDOW_MS - now()) / 1000));

  return {
    take(identity: string): Verdict {
      const window = current(identity);
      if (window.tokens >= config.rateLimitTpm) {
        return { allowed: false, reason: "tpm", retryAfter: retryAfter(window) };
      }
      if (window.requests >= config.rateLimitRpm) {
        return { allowed: false, reason: "rpm", retryAfter: retryAfter(window) };
      }
      window.requests += 1;
      return { allowed: true };
    },

    charge(identity: string, tokens: number): void {
      if (!Number.isFinite(tokens) || tokens <= 0) return;
      current(identity).tokens += tokens;
    },
  };
}
