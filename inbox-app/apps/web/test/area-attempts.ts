import type { Db } from "@app/db";
import { BILLING_ATTEMPTS, billingFixtures } from "./billing-attempts";
import { CALENDAR_ATTEMPTS, calendarFixtures } from "./calendar-fixtures";
import { COMPANY_ATTEMPTS, companyFixtures } from "./company-attempts";
import { ACCOUNT, OWNER } from "./helpers";
import { MAIL_ATTEMPTS, mailFixtures } from "./mail-attempts";
import { TASK_ATTEMPTS, tasksFixtures } from "./tasks-attempts";
import { MEETING_ATTEMPTS, meetingFixtures } from "./meetings-attempts";
import { PEOPLE_ATTEMPTS, peopleFixtures } from "./people-isolation";
import { TEAM_ATTEMPTS, teamFixtures } from "./team-attempts";
import { TOOL_ATTEMPTS, toolFixtures } from "./tools-fixtures";

/** Every area's own part of auth-isolation-routes.test.ts, which is full. A new area adds its file here. */
export const areaFixtures = async (db: Db, put: Parameters<typeof calendarFixtures>[0]) => ({ ...(await calendarFixtures(put, ACCOUNT)), ...(await mailFixtures(db, ACCOUNT, OWNER)), ...(await meetingFixtures(put, ACCOUNT, db)), ...(await peopleFixtures(db)), ...(await teamFixtures(db)), ...(await toolFixtures(db, ACCOUNT)), ...(await tasksFixtures(db, put, ACCOUNT)), ...(await billingFixtures(db)), ...(await companyFixtures(db)) });
export const AREA_ATTEMPTS = [...CALENDAR_ATTEMPTS, ...MAIL_ATTEMPTS, ...MEETING_ATTEMPTS, ...PEOPLE_ATTEMPTS, ...TEAM_ATTEMPTS, ...TASK_ATTEMPTS, ...TOOL_ATTEMPTS, ...BILLING_ATTEMPTS, ...COMPANY_ATTEMPTS] as const;
