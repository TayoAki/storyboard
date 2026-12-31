import { z } from "zod";

export const APPROVAL_PROBLEM = "Choose what it covers, who approves, and whether one or two people have to.";
export const approvalSchema = z.object({
  ruleId: z.string().min(1).max(100).nullable(),
  covers: z.enum(["sends", "all"]),
  approverId: z.string().min(1).max(100).nullable(),
  approverRole: z.enum(["member", "admin", "owner"]),
  needed: z.union([z.literal(1), z.literal(2)]),
}).strict();
