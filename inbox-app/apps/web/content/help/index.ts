import { ANSWERS } from "./answers";
import { BILLING } from "./billing";
import { CALENDAR } from "./calendar";
import { CONTROL } from "./control";
import { DATA } from "./data";
import { MAIL } from "./mail";
import { RULES } from "./rules";
import { MORE_RULES } from "./rules-more";
import { SECURITY } from "./security";
import { START } from "./start";
import { TASKS } from "./tasks";
import { TIDY } from "./tidy";
import { TROUBLE } from "./trouble";
import type { Article } from "./types";

/** Every help article. The order within a topic is the order on the page. */
export const ARTICLES: readonly Article[] = [...START, ...RULES, ...MORE_RULES, ...CONTROL, ...ANSWERS, ...MAIL, ...TASKS, ...CALENDAR, ...TIDY, ...DATA, ...SECURITY, ...BILLING, ...TROUBLE];
