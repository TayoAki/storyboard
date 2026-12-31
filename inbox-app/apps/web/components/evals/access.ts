import { NextResponse } from "next/server";
import { devPagesEnabled } from "@/lib/nav";

export const missing = () => NextResponse.json({ error: "That run no longer exists." }, { status: 404 });

/** Second check of every eval route, after `devAccessDenied()`: developer screens are off in production, and these routes spend tokens. */
export const evalsHidden = (): NextResponse | null => (devPagesEnabled() ? null : NextResponse.json({ error: "Not found" }, { status: 404 }));
