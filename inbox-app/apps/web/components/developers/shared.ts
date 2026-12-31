// Shared by the developers screens and their routes. Plain data only: no "use client".
import type { ApiKey, ApiRequestRow } from "@app/db";

export type KeyView = {
  id: string; name: string; prefix: string; scopes: string[]; state: "active" | "expired" | "revoked"; rateLimit: number;
  createdAt: string; expiresAt: string | null; revokedAt: string | null; lastUsedAt: string | null; useCount: number; rotatedFrom: string | null;
};

const iso = (value: Date | null) => (value ? new Date(value).toISOString() : null);

/** A key as the screens show it. The secret is not in the database, so it cannot be here. */
export const toKeyView = (key: ApiKey): KeyView => ({
  id: key.id, name: key.name, prefix: key.prefix, scopes: key.scopes, state: key.state, rateLimit: key.rateLimit,
  createdAt: iso(key.createdAt)!, expiresAt: iso(key.expiresAt), revokedAt: iso(key.revokedAt), lastUsedAt: iso(key.lastUsedAt), useCount: key.useCount, rotatedFrom: key.rotatedFrom,
});

export type RequestView = { id: string; requestId: string; method: string; path: string; status: number; durationMs: number; resource: string | null; errorCode: string | null; createdAt: string };
export const toRequestView = (row: ApiRequestRow): RequestView => ({ ...row, createdAt: new Date(row.createdAt).toISOString() });

export const STATE_BADGE = {
  active: { tone: "good", label: "Active" },
  expired: { tone: "warn", label: "Expired" },
  revoked: { tone: "neutral", label: "Revoked" },
} as const;
