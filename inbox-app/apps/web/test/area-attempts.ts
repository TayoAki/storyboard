import type { Db } from "@app/db";
import { CALENDAR_ATTEMPTS, calendarFixtures } from "./calendar-fixtures";
import { ACCOUNT, OWNER } from "./helpers";
import { MAIL_ATTEMPTS, mailFixtures } from "./mail-attempts";
import { TASK_ATTEMPTS, tasksFixtures } from "./tasks-attempts";
import { TEAM_ATTEMPTS, teamFixtures } from "./team-attempts";

/** Every area's own part of auth-isolation-routes.test.ts, which is full. A new area adds its file here. */
export const areaFixtures = async (db: Db, put: Parameters<typeof calendarFixtures>[0]) => ({ ...(await calendarFixtures(put, ACCOUNT)), ...(await mailFixtures(db, ACCOUNT, OWNER)), ...(await teamFixtures(db)), ...(await tasksFixtures(db, put, ACCOUNT)) });
export const AREA_ATTEMPTS = [...CALENDAR_ATTEMPTS, ...MAIL_ATTEMPTS, ...TEAM_ATTEMPTS, ...TASK_ATTEMPTS] as const;
