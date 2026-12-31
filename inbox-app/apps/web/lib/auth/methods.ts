import type { SignInMethodId } from "@app/db";
import { googleConfig } from "./google";
import { devLoginEnabled } from "./policy";

type Env = Record<string, string | undefined>;

/**
 * A way to sign in. Each method proves who someone is in its own route and
 * then finishes through `startSession` (lib/auth/session.ts); nothing else
 * differs between them. To add one (Microsoft, a magic link), add an entry
 * here, a route under app/api/auth/<id>/ and its id to SignInMethodId.
 */
export type SignInMethod = {
  id: SignInMethodId;
  label: string;
  /** "form": the sign-in screen posts to `path`. "redirect": the browser is sent to `path`, which leaves for the provider. */
  kind: "form" | "redirect";
  path: string;
  /** Decided from the server's environment only. Nothing in a request can make a method available. */
  available(env?: Env): boolean;
};

export const SIGN_IN_METHODS: SignInMethod[] = [
  { id: "google", label: "Continue with Google", kind: "redirect", path: "/api/auth/google/start", available: (env = process.env) => googleConfig(env) !== null },
  { id: "dev", label: "Development sign-in", kind: "form", path: "/api/auth/dev", available: (env = process.env) => devLoginEnabled(env) },
];

export const availableSignInMethods = (env: Env = process.env) => SIGN_IN_METHODS.filter((method) => method.available(env));
export const signInMethod = (id: SignInMethodId) => SIGN_IN_METHODS.find((method) => method.id === id)!;
