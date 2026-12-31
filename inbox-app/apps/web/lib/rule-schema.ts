import { z } from "zod";

const actionSchema = z.object({
  type: z.enum(["label", "archive", "mark_read", "star", "draft_reply", "reply", "forward"]),
  params: z.record(z.string(), z.string().max(5000)).optional(),
});

export const ruleSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    enabled: z.boolean().default(true),
    kind: z.enum(["standard", "lead_source"]).default("standard"),
    instructions: z.string().trim().max(2000).nullish(),
    conditions: z
      .object({ from: z.string().max(500).optional(), to: z.string().max(500).optional(), subject: z.string().max(500).optional(), body: z.string().max(500).optional() })
      .default({}),
    matchMode: z.enum(["all", "any"]).default("all"),
    trustLevel: z.enum(["suggest", "auto_reversible", "auto_all"]).default("auto_reversible"),
    actions: z.array(actionSchema).max(10).default([]),
    leadSource: z
      .object({
        trustedSenders: z.array(z.string().trim().min(3).max(200)).min(1).max(20),
        template: z.object({ subject: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(5000) }),
        dailyCap: z.number().int().min(1).max(200),
      })
      .nullish(),
  })
  .superRefine((rule, ctx) => {
    if (rule.kind === "lead_source" && !rule.leadSource) ctx.addIssue({ code: "custom", message: "A lead rule needs trusted senders and a template" });
    if (rule.kind === "standard" && rule.actions.length === 0) ctx.addIssue({ code: "custom", message: "Add at least one action" });
    const hasCondition = Object.values(rule.conditions).some((value) => value?.trim());
    if (rule.kind === "standard" && !hasCondition && !rule.instructions) ctx.addIssue({ code: "custom", message: "Add a condition or instructions" });
    for (const action of rule.actions) {
      if (action.type === "label" && !action.params?.label) ctx.addIssue({ code: "custom", message: "A label action needs a label name" });
      if (action.type === "forward" && !/^\S+@\S+\.\S+$/.test(action.params?.to ?? "")) ctx.addIssue({ code: "custom", message: "A forward action needs a recipient address" });
      if (action.type === "reply" && !action.params?.body) ctx.addIssue({ code: "custom", message: "A reply action needs fixed reply text" });
    }
  });
