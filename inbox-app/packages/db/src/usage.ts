import type { Queryable } from "./db";
import type { InsightRange } from "./insights";

export type ModelPrice = { model: string; inputPerMillion: number; outputPerMillion: number };

export async function listModelPrices(db: Queryable, accountId: string): Promise<ModelPrice[]> {
  const rows = await db.query("select model, input_per_million, output_per_million from model_prices where mail_account_id = $1 order by model", [accountId]);
  return rows.map((row) => ({ model: row.model, inputPerMillion: Number(row.input_per_million), outputPerMillion: Number(row.output_per_million) }));
}

export async function setModelPrice(db: Queryable, accountId: string, price: ModelPrice): Promise<void> {
  await db.query(
    `insert into model_prices (mail_account_id, model, input_per_million, output_per_million) values ($1, $2, $3, $4)
     on conflict (mail_account_id, model) do update set input_per_million = excluded.input_per_million, output_per_million = excluded.output_per_million, updated_at = now()`,
    [accountId, price.model, price.inputPerMillion, price.outputPerMillion],
  );
}

export async function deleteModelPrice(db: Queryable, accountId: string, model: string): Promise<boolean> {
  return (await db.query("delete from model_prices where mail_account_id = $1 and model = $2 returning model", [accountId, model])).length > 0;
}

export type UsageDay = {
  day: string;
  /** Incoming emails looked at. */
  emails: number;
  /** Emails where a model was called. */
  modelCalls: number;
  /** Emails matched to a rule with no model call. */
  withoutModel: number;
  tokensIn: number;
  tokensOut: number;
  /** In US dollars, from the prices the user entered. Null when no model used that day has a price. */
  cost: number | null;
  /** False when some of the day's tokens belong to a model without a price, so `cost` is a part of the whole. */
  costComplete: boolean;
};

export type UsageModel = { model: string; modelCalls: number; tokensIn: number; tokensOut: number; price: ModelPrice | null; cost: number | null };

export type Usage = {
  days: UsageDay[];
  models: UsageModel[];
  totals: { emails: number; modelCalls: number; withoutModel: number; tokensIn: number; tokensOut: number; cost: number | null; costComplete: boolean };
};

export const tokenCost = (price: ModelPrice, tokensIn: number, tokensOut: number) => (tokensIn * price.inputPerMillion + tokensOut * price.outputPerMillion) / 1_000_000;

/** Token use per day and per model, straight from `decisions`. Cost only where the user gave a price. */
export async function usage(db: Queryable, range: InsightRange): Promise<Usage> {
  const args = [range.accountId, range.start, range.end, range.timezone];
  const incoming = "mail_account_id = $1 and created_at >= $2 and created_at < $3 and not (status = 'skipped' and rule_id is null)";
  const perDay = await db.query(
    `select to_char(created_at at time zone $4, 'YYYY-MM-DD') as day, count(*)::int as emails,
       count(*) filter (where model is null and source in ('static', 'pattern', 'thread'))::int as without_model
     from decisions where ${incoming} group by 1`,
    args,
  );
  const perDayModel = await db.query(
    `select to_char(created_at at time zone $4, 'YYYY-MM-DD') as day, model, count(*)::int as calls,
       coalesce(sum(tokens_in), 0)::bigint as tokens_in, coalesce(sum(tokens_out), 0)::bigint as tokens_out
     from decisions where ${incoming} and model is not null group by 1, 2`,
    args,
  );
  const prices = new Map((await listModelPrices(db, range.accountId)).map((price) => [price.model, price]));

  const days: UsageDay[] = range.days.map((day) => {
    const base = perDay.find((row) => row.day === day);
    const rows = perDayModel.filter((row) => row.day === day);
    const priced = rows.filter((row) => prices.has(row.model));
    return {
      day,
      emails: base?.emails ?? 0,
      modelCalls: rows.reduce((sum, row) => sum + row.calls, 0),
      withoutModel: base?.without_model ?? 0,
      tokensIn: rows.reduce((sum, row) => sum + Number(row.tokens_in), 0),
      tokensOut: rows.reduce((sum, row) => sum + Number(row.tokens_out), 0),
      cost: priced.length > 0 ? priced.reduce((sum, row) => sum + tokenCost(prices.get(row.model)!, Number(row.tokens_in), Number(row.tokens_out)), 0) : null,
      costComplete: priced.length === rows.length,
    };
  });

  const names = [...new Set(perDayModel.map((row) => row.model as string))].sort();
  const models: UsageModel[] = names.map((model) => {
    const rows = perDayModel.filter((row) => row.model === model);
    const tokensIn = rows.reduce((sum, row) => sum + Number(row.tokens_in), 0);
    const tokensOut = rows.reduce((sum, row) => sum + Number(row.tokens_out), 0);
    const price = prices.get(model) ?? null;
    return { model, modelCalls: rows.reduce((sum, row) => sum + row.calls, 0), tokensIn, tokensOut, price, cost: price ? tokenCost(price, tokensIn, tokensOut) : null };
  });

  const sum = (pick: (day: UsageDay) => number) => days.reduce((total, day) => total + pick(day), 0);
  const pricedModels = models.filter((model) => model.cost !== null);
  return {
    days,
    models,
    totals: {
      emails: sum((day) => day.emails), modelCalls: sum((day) => day.modelCalls), withoutModel: sum((day) => day.withoutModel),
      tokensIn: sum((day) => day.tokensIn), tokensOut: sum((day) => day.tokensOut),
      cost: pricedModels.length > 0 ? pricedModels.reduce((total, model) => total + model.cost!, 0) : null,
      costComplete: pricedModels.length === models.length,
    },
  };
}

const csvCell = (value: string | number) => {
  const text = String(value);
  // Model names and the like never start a formula, but guard anyway.
  const safe = /^[=+\-@]/.test(text) && typeof value !== "number" ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** The daily usage table as CSV. The cost column is empty where no price is known. */
export function usageCsv(data: Usage): string {
  const head = ["day", "emails", "ai_calls", "decided_without_ai", "tokens_in", "tokens_out", "cost_usd", "cost_covers_all_models"];
  const lines = data.days.map((day) =>
    [day.day, day.emails, day.modelCalls, day.withoutModel, day.tokensIn, day.tokensOut, day.cost === null ? "" : day.cost.toFixed(6), day.cost === null ? "" : day.costComplete ? "yes" : "no"].map(csvCell).join(","),
  );
  return [head.join(","), ...lines].join("\n") + "\n";
}
