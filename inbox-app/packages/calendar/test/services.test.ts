import { describe, expect, it } from "vitest";
import { allowedUrl, CalendarAccessLost, exchangeCode, GoogleCalendarReader, MicrosoftCalendarReader, readAllEvents, refreshTokens, SandboxCalendarReader, serviceKeys, type Fetch } from "../src/index";

const window = { from: new Date("2026-03-01T00:00:00Z"), to: new Date("2026-05-01T00:00:00Z") };
const stub = (...answers: unknown[]) => {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fetcher: Fetch = async (url, init) => { calls.push({ url: new URL(url), init: init! }); const next = answers.shift(); return next instanceof Response ? next : new Response(JSON.stringify(next)); };
  return { calls, fetcher };
};
const keys = { clientId: "id", clientSecret: ["not", "real"].join("-") };

describe("where requests may go", () => {
  it("allows only the listed hosts over https", () => {
    expect(allowedUrl("https://graph.microsoft.com/v1.0/me").hostname).toBe("graph.microsoft.com");
    for (const bad of ["http://graph.microsoft.com/", "https://graph.microsoft.com.evil.test/", "https://evil.test/", "https://user:pw@graph.microsoft.com/", "https://graph.microsoft.com:8443/", "https://127.0.0.1/", "file:///etc/passwd"]) expect(() => allowedUrl(bad), bad).toThrow();
  });
  it("is off until both keys are set", () => {
    expect(serviceKeys("google", {})).toBeNull();
    expect(serviceKeys("google", { CALENDAR_GOOGLE_CLIENT_ID: "a" })).toBeNull();
    expect(serviceKeys("microsoft", { CALENDAR_MICROSOFT_CLIENT_ID: "a", CALENDAR_MICROSOFT_CLIENT_SECRET: "b" })).toEqual({ clientId: "a", clientSecret: "b" });
  });
});

describe("Google", () => {
  it("asks for single dates page by page and reads timed and all-day events", async () => {
    const { calls, fetcher } = stub(
      { timeZone: "Asia/Kolkata", nextPageToken: "p2", items: [
        { id: "1", summary: "Call", start: { dateTime: "2026-03-26T09:00:00+05:30", timeZone: "Asia/Kolkata" }, end: { dateTime: "2026-03-26T09:30:00+05:30" }, transparency: "transparent" },
        { id: "2", summary: "Trip", start: { date: "2026-03-28" }, end: { date: "2026-03-30" } }, { id: "3", status: "cancelled" }, { id: "4", start: {}, end: {} }, { id: "5", eventType: "workingLocation", start: { date: "2026-03-28" }, end: { date: "2026-03-29" } }, null] },
      { items: [{ id: "6", start: { dateTime: "2026-04-01T10:00:00Z" }, end: { dateTime: "2026-04-01T11:00:00Z" }, status: "tentative" }] },
    );
    const events = await readAllEvents(new GoogleCalendarReader("key", fetcher), { calendarId: "me@x.test/../y", ...window });
    expect(events.map((event) => [event.id, event.title, event.startsAt.toISOString(), event.allDay, event.busy, event.tentative])).toEqual([
      ["1", "Call", "2026-03-26T03:30:00.000Z", false, false, false], ["2", "Trip", "2026-03-27T18:30:00.000Z", true, true, false], ["6", "", "2026-04-01T10:00:00.000Z", false, true, true],
    ]);
    expect(events[1]).toMatchObject({ startDate: "2026-03-28", endDate: "2026-03-30" });
    expect(calls[0]!.url.pathname).toBe("/calendar/v3/calendars/me%40x.test%2F..%2Fy/events");
    expect(Object.fromEntries(calls[1]!.url.searchParams)).toMatchObject({ singleEvents: "true", timeMin: "2026-03-01T00:00:00.000Z", timeMax: "2026-05-01T00:00:00.000Z", pageToken: "p2" });
    expect(calls[0]!.init).toMatchObject({ redirect: "error", headers: { authorization: "Bearer key" } });
  });
  it("says when access is lost, and never puts the key in an error", async () => {
    await expect(new GoogleCalendarReader("s3cret", stub(new Response("{}", { status: 401 })).fetcher).listCalendars()).rejects.toThrow(CalendarAccessLost);
    await expect(new GoogleCalendarReader("s3cret", async () => { throw new Error("connect failed for s3cret"); }).listCalendars()).rejects.toThrow("www.googleapis.com could not be reached.");
    await expect(new GoogleCalendarReader("k", stub(new Response("oops", { status: 500 })).fetcher).listCalendars()).rejects.toThrow("(500)");
  });
});

describe("Microsoft", () => {
  it("reads a calendar view, follows only its own next page and maps zones", async () => {
    const { calls, fetcher } = stub(
      { "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/calendars/c/calendarView?$skip=1", value: [{ id: "1", subject: "Review", start: { dateTime: "2026-03-26T08:00:00.0000000", timeZone: "UTC" }, end: { dateTime: "2026-03-26T09:00:00.0000000" }, originalStartTimeZone: "Romance Standard Time", showAs: "tentative", location: { displayName: "Room" }, body: { content: "Notes" } }] },
      { value: [{ id: "2", subject: "Off", isAllDay: true, start: { dateTime: "2026-03-28T00:00:00.0000000" }, end: { dateTime: "2026-03-29T00:00:00.0000000" }, showAs: "free" }, { id: "3", isCancelled: true }] },
    );
    const events = await readAllEvents(new MicrosoftCalendarReader("key", fetcher), { calendarId: "c", ...window });
    expect(events).toMatchObject([
      { id: "1", title: "Review", timezone: "Europe/Paris", tentative: true, busy: true, location: "Room", description: "Notes", startsAt: new Date("2026-03-26T08:00:00Z") }, { id: "2", allDay: true, startDate: "2026-03-28", endDate: "2026-03-29", busy: false },
    ]);
    expect(calls[0]!.url.searchParams.get("startDateTime")).toBe("2026-03-01T00:00:00.000Z");
    const evil = stub({ "@odata.nextLink": "https://evil.test/steal", value: [] });
    await expect(readAllEvents(new MicrosoftCalendarReader("key", evil.fetcher), { calendarId: "c", ...window })).rejects.toThrow("unexpected address");
    expect(evil.calls).toHaveLength(1);
  });
});

describe("keys", () => {
  it("sends the documented fields and keeps a replaced key", async () => {
    const { calls, fetcher } = stub({ access_token: "a", refresh_token: "r" }, { access_token: "b" });
    expect(await exchangeCode("google", keys, { code: "c", verifier: "v", redirectUri: "https://app.test/cb" }, fetcher)).toEqual({ accessToken: "a", refreshToken: "r" });
    expect(await refreshTokens("microsoft", keys, "r", fetcher)).toEqual({ accessToken: "b", refreshToken: null });
    expect(Object.fromEntries(new URLSearchParams(String(calls[0]!.init.body)))).toMatchObject({ grant_type: "authorization_code", code: "c", code_verifier: "v", redirect_uri: "https://app.test/cb" });
    expect(calls[1]!.url.href).toBe("https://login.microsoftonline.com/common/oauth2/v2.0/token");
    await expect(refreshTokens("google", keys, "r", stub(new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })).fetcher)).rejects.toThrow(CalendarAccessLost);
  });
});

describe("the sandbox service", () => {
  it("pages, and refuses a calendar it does not have", async () => {
    const rows = Array.from({ length: 230 }, (_, i) => ({ id: `e${i}`, title: `Event ${i}`, location: "", starts_at: new Date(window.from.getTime() + i * 1000), ends_at: new Date(window.from.getTime() + i * 1000 + 60_000) }));
    const reader = new SandboxCalendarReader({ events: async () => rows });
    expect(await readAllEvents(reader, { calendarId: "sandbox-private", ...window })).toHaveLength(230);
    await expect(readAllEvents(reader, { calendarId: "sandbox-private", ...window }, 100)).rejects.toThrow("more than 100");
    await expect(reader.listEvents({ calendarId: "other", ...window })).rejects.toThrow();
  });
});
