import { buildOpenApi } from "@/lib/api-v1/spec";

/** The API's description. Public: it holds nothing about any account. */
export function GET() {
  return new Response(JSON.stringify(buildOpenApi(), null, 2), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300" } });
}
