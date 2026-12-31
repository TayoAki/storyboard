import { fillAdminSample, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { asOperator } from "../shared";

/** Made-up customers to look at. Never on a real service. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  if (process.env.NODE_ENV === "production") return new Response(null, { status: 404 });
  return asOperator(request, z.unknown(), (operator) => fillAdminSample(getDb(), operator));
}
