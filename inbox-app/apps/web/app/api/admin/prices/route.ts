import { getDb, removeServicePrice, setServicePrice } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { asOperator, line, reason } from "../shared";

const price = z.number({ error: "A price is a number of dollars per million tokens." }).min(0, "A price cannot be below zero.").max(100_000, "That price is too high to be true.");
const model = line("The model", 200);
const schema = z.object({ model, inputPerMillion: price, outputPerMillion: price, reason });

/** What the service pays for a model. Customers' own prices are not touched. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return asOperator(request, schema, (operator, { reason: why, ...input }) => setServicePrice(getDb(), operator, input, why));
}

export async function DELETE(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return asOperator(request, z.object({ model, reason }), (operator, body) => removeServicePrice(getDb(), operator, body.model, body.reason));
}
