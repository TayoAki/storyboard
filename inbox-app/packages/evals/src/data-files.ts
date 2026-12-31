import adversarial from "../data/adversarial.json";
import ambiguous from "../data/ambiguous.json";
import authoring from "../data/authoring.json";
import autoreply from "../data/autoreply.json";
import calendar from "../data/calendar.json";
import cold from "../data/cold.json";
import customer from "../data/customer.json";
import drafts from "../data/drafts.json";
import fields from "../data/fields.json";
import internal from "../data/internal.json";
import judge from "../data/judge.json";
import leadForm from "../data/lead-form.json";
import leadIndividual from "../data/lead-individual.json";
import newsletter from "../data/newsletter.json";
import personal from "../data/personal.json";
import receipt from "../data/receipt.json";
import security from "../data/security.json";
import several from "../data/several.json";
import shipping from "../data/shipping.json";
import tasks from "../data/tasks.json";
import teamtool from "../data/teamtool.json";

/** Every data file, by name. `authoring`, `drafts`, `judge`, `several`, `fields` and `tasks` have their own formats; the rest are emails for the standard rule set. */
export const FILES: Record<string, unknown[]> = {
  adversarial, ambiguous, authoring, autoreply, calendar, cold, customer, drafts, fields, internal, judge, "lead-form": leadForm, "lead-individual": leadIndividual,
  newsletter, personal, receipt, security, several, shipping, tasks, teamtool,
};
