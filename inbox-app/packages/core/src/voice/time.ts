import { addDays, localDay, weekdayOf, zonedTimeToUtc } from "../digest";
import { snoozeUntil } from "../snooze";

/**
 * "Monday at nine", "in two hours", "tomorrow evening": a moment from spoken
 * words, in the person's time zone. Null when any word of it is not
 * understood: a half-understood time would bring mail back at the wrong one.
 */
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50 };
const PARTS: Record<string, string> = { morning: "08:00", noon: "12:00", lunchtime: "12:00", midday: "12:00", afternoon: "14:00", evening: "18:00", tonight: "20:00", night: "20:00" };

/** "twenty five" and "a" as digits. */
function digits(text: string): string {
  return text
    .replace(new RegExp(`\\b(${Object.keys(TENS).join("|")})[ -](${ONES.slice(1, 10).join("|")})\\b`, "g"), (_, ten: string, one: string) => String(TENS[ten]! + ONES.indexOf(one)))
    .replace(new RegExp(`\\b(${[...ONES, ...Object.keys(TENS)].join("|")})\\b`, "g"), (word) => String(TENS[word] ?? ONES.indexOf(word)))
    .replace(/\bhalf an hour\b/g, "30 minutes").replace(/\b(\d+) and a half hours\b/g, (_, n: string) => `${Number(n) * 60 + 30} minutes`)
    .replace(/\b(?:a|an)(?= (?:minute|hour|day|week|month|couple)\b)/g, "1").replace(/\b1 couple(?: of)?\b/g, "2");
}
const two = (value: number) => String(value).padStart(2, "0");

/** "HH:MM" from "9", "9:30", "9 30 am", "half past 9", "quarter to 5". Without am or pm, 1 to 6 is the afternoon. */
function clock(text: string): string | null {
  if (PARTS[text]) return PARTS[text]!;
  const past = /^(half|quarter|\d{1,2})(?: minutes)? (past|to) (\d{1,2})( ?[ap]m)?$/.exec(text);
  const plain = /^(\d{1,2})(?:[:. ]?(\d{2}))?(?: ?o'?clock)?(?: ?([ap])\.?m\.?)?$/.exec(text);
  let hour: number, minute: number, half: string | undefined;
  if (past) {
    const count = past[1] === "half" ? 30 : past[1] === "quarter" ? 15 : Number(past[1]);
    hour = Number(past[3]) - (past[2] === "to" ? 1 : 0);
    minute = past[2] === "to" ? 60 - count : count;
    half = past[4]?.trim()[0];
  } else if (plain) {
    hour = Number(plain[1]);
    minute = Number(plain[2] ?? 0);
    half = plain[3];
  } else return null;
  if (half === "p" && hour < 12) hour += 12;
  else if (half === "a" && hour === 12) hour = 0;
  else if (!half && hour >= 1 && hour <= 6) hour += 12;
  return hour < 24 && minute >= 0 && minute < 60 ? `${two(hour)}:${two(minute)}` : null;
}

export function spokenTime(words: string, now: Date, timezone: string): Date | null {
  let text = digits(words.toLowerCase().replace(/[,!?]/g, " ").replace(/\.(?!\d|m)/g, " ").replace(/\b([ap])\.m\.?/g, "$1m").replace(/\s+/g, " ").trim()).replace(/^(?:until|till|to|on|for|by) /, "").replace(/^the /, "");
  if (/^(?:later|later today|a bit later|later on)$/.test(text)) return snoozeUntil("later", now, timezone);
  if (/^(?:this |the )?weekend$/.test(text)) return snoozeUntil("weekend", now, timezone);
  if (/^next week$/.test(text)) return snoozeUntil("week", now, timezone);
  const today = localDay(now, timezone);

  const ahead = /^(?:in )?(\d+) (minute|hour|day|week|month)s?(?: from now)?(?: at (.+))?$/.exec(text);
  if (ahead) {
    const count = Number(ahead[1]);
    const unit = ahead[2]!;
    if (count < 1) return null;
    if (unit === "minute" || unit === "hour") return ahead[3] ? null : new Date(Math.ceil((now.getTime() + count * (unit === "hour" ? 3_600_000 : 60_000)) / 60_000) * 60_000);
    const time = ahead[3] ? clock(ahead[3]) : "08:00";
    return time && count <= 400 ? zonedTimeToUtc(addDays(today, count * (unit === "day" ? 1 : unit === "week" ? 7 : 30)), time, timezone) : null;
  }

  let day: string | null = null;
  const take = (pattern: RegExp, found: (match: RegExpExecArray) => string | null) => {
    const match = day === null ? pattern.exec(text) : null;
    if (!match) return;
    const named = found(match);
    if (!named) return;
    day = named;
    text = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`.replace(/\s+/g, " ").trim();
  };
  take(/\bthe day after tomorrow\b|\bday after tomorrow\b/, () => addDays(today, 2));
  take(/\btomorrow\b/, () => addDays(today, 1));
  take(/\b(?:this|today)(?= ?(?:morning|afternoon|evening|$|at\b))|\btoday\b|\btonight\b/, (match) => (match[0] === "tonight" ? (text = `${text} tonight`, today) : today));
  take(new RegExp(`\\b(?:(next|this) )?(${DAYS.join("|")})\\b(?: (next week))?`), (match) => {
    let count = (DAYS.indexOf(match[2]!) - weekdayOf(today) + 7) % 7 || 7;
    // "Monday next week" is the one after this week's end, also when said on a Wednesday.
    if (match[3] && count < ((1 - weekdayOf(today) + 7) % 7 || 7)) count += 7;
    return addDays(today, count);
  });
  take(new RegExp(`\\b(?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTHS.join("|")})\\b|\\b(${MONTHS.join("|")}) (?:the )?(\\d{1,2})(?:st|nd|rd|th)?\\b`), (match) => {
    const month = MONTHS.indexOf((match[2] ?? match[3])!) + 1;
    const date = Number(match[1] ?? match[4]);
    for (const year of [Number(today.slice(0, 4)), Number(today.slice(0, 4)) + 1]) {
      const named = `${year}-${two(month)}-${two(date)}`;
      if (named > today && date >= 1 && addDays(named, 0) === named) return named;
    }
    return null;
  });
  text = text.replace(/^(?:on|in the|at|the|in|this) /, "").replace(/\b(?:on|in the)\b/g, "").replace(/\s+/g, " ").trim();
  // "tonight at 9", "tomorrow evening at 7": the part of the day says which seven.
  const both = /^(?:at )?(morning|afternoon|evening|tonight|night) (?:at )?(.+)$|^(?:at )?(.+?) (?:in the |at )?(morning|afternoon|evening|tonight|night)$/.exec(text);
  if (both) {
    const part = (both[1] ?? both[4])!;
    const said = (both[2] ?? both[3])!.replace(/^at /, "");
    text = /[ap]m$/.test(said) ? said : `${said} ${part === "morning" ? "am" : "pm"}`;
  }
  text = text.replace(/^at /, "");
  const time = text === "" ? (day ? "08:00" : null) : clock(text);
  if (!time) return null;
  const at = zonedTimeToUtc(day ?? today, time, timezone);
  if (at.getTime() > now.getTime() + 60_000) return at;
  // "At nine", said at ten: tomorrow. "Today at nine" has simply passed.
  return day === null ? zonedTimeToUtc(addDays(today, 1), time, timezone) : null;
}
