import { AppsError, appsFromEnv, getApp, getDb, keepOwnConfig, logAdmin, type AdminResult } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { asOperator } from "../../shared";

const schema = z.object({ credentials: z.record(z.string().regex(/^[\w.-]{1,80}$/), z.string().trim().max(10_000)) }).strict();
const no = (message: string): AdminResult => ({ ok: false, code: "refused", message });

/** Keep the details of an app registered with a service. They go to Composio and are not stored, logged or answered here. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { slug } = await params;
  return asOperator(request, schema, async (operator, { credentials }) => {
    const client = appsFromEnv();
    const app = await getApp(getDb(), slug);
    if (!client || !app) return no(client ? "That app is not in the list." : "COMPOSIO_API_KEY is missing.");
    try {
      const wanted = await client.setupFields(slug);
      if (!wanted) return no("This app has no such way of signing in.");
      const known = new Set(wanted.fields.map((field) => field.name));
      const given = Object.fromEntries(Object.entries(credentials).filter(([name, value]) => known.has(name) && value));
      const lacking = wanted.fields.filter((field) => field.required && !given[field.name]);
      if (lacking.length) return no(`Still missing: ${lacking.map((field) => field.label).join(", ")}.`);
      await keepOwnConfig(getDb(), slug, await client.ownSettings(slug, wanted.scheme, given));
      await logAdmin(getDb(), operator, { action: "app_registered", reason: "Saved the details of an app registered with the service.", detail: { app: slug } });
      return { ok: true };
    } catch (error) {
      return no(error instanceof AppsError ? error.message : "Composio could not be reached.");
    }
  });
}
