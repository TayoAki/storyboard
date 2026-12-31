import type { Db } from "@app/db";
import { ACCOUNT, OWNER } from "./helpers";
import { MAIL_ATTEMPTS, mailFixtures } from "./mail-attempts";
import { TEAM_ATTEMPTS, teamFixtures } from "./team-attempts";

/** Every area's own part of auth-isolation-routes.test.ts, which is full. A new area adds its file here. */
export const areaFixtures = async (db: Db) => ({ ...(await mailFixtures(db, ACCOUNT, OWNER)), ...(await teamFixtures(db)) });
export const AREA_ATTEMPTS = [...MAIL_ATTEMPTS, ...TEAM_ATTEMPTS] as const;
