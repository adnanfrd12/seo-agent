/**
 * Tracker schedules (pure, so the form, the tick and the tests share one rule). A schedule is a slot in the client's
 * time zone: every N days, a weekday, or a day of the month (a month without that day runs on its last day), at an hour.
 * The next run counts from the slot, never from when a run happened to start, and only scheduled runs move it.
 */
export type ScheduleKind = "once" | "days" | "weekly" | "monthly";
export interface Schedule {
  kind: ScheduleKind;
  /** days kind: every N days */
  everyDays: number | null;
  /** weekly kind: 0 Sunday to 6 Saturday */
  weekday: number | null;
  /** monthly kind: 1 to 31 */
  dayOfMonth: number | null;
  /** 0 to 23 in `tz`; null on trackers saved before schedules had an hour (the next run then keeps the old slot's time) */
  hour: number | null;
  tz: string;
}

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** A tracker row's schedule; trackers saved before schedule_kind existed read as "every N days" or "once". */
export function scheduleOf(t: { schedule_kind?: string | null; rerun_every_days?: number | null; schedule_weekday?: number | null; schedule_day_of_month?: number | null; run_hour?: number | null; schedule_tz?: string | null }, clientTz: string): Schedule {
  const kind = (["once", "days", "weekly", "monthly"].includes(t.schedule_kind ?? "") ? t.schedule_kind : t.rerun_every_days ? "days" : "once") as ScheduleKind;
  return { kind, everyDays: t.rerun_every_days ?? null, weekday: t.schedule_weekday ?? null, dayOfMonth: t.schedule_day_of_month ?? null, hour: t.run_hour ?? null, tz: validTz(t.schedule_tz) ?? validTz(clientTz) ?? "UTC" };
}

export function validTz(tz: string | null | undefined): string | null {
  if (!tz) return null;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return tz; } catch { return null; }
}

interface Local { y: number; m: number; d: number; h: number; min: number; wd: number }
const FMT = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = FMT.get(tz);
  if (!f) { f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", weekday: "short" }); FMT.set(tz, f); }
  return f;
}
/** Wall-clock parts of an instant in a time zone. */
export function localParts(t: Date, tz: string): Local {
  const p = Object.fromEntries(fmt(tz).formatToParts(t).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute, wd: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) };
}
function offsetMs(t: number, tz: string) {
  const l = localParts(new Date(t), tz);
  const asUtc = Date.UTC(l.y, l.m - 1, l.d, l.h, l.min, new Date(t).getUTCSeconds());
  return Math.round((asUtc - t) / 60_000) * 60_000;
}
/** The instant a wall-clock time has in a time zone (a time skipped by a clock change moves to the next valid hour). */
export function zonedTime(y: number, m: number, d: number, h: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, h);
  let t = guess - offsetMs(guess, tz);
  const o2 = offsetMs(t, tz);
  if (guess - o2 !== t) t = guess - o2;
  return new Date(t);
}
export const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** A calendar date moved by n days (no time zone involved). */
function addDays(y: number, m: number, d: number, n: number) { const t = new Date(Date.UTC(y, m - 1, d + n)); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; }

/**
 * The first slot strictly after `after`. `anchor` is the slot the schedule last ran at (days kind: the next one is N days
 * on from it). Once returns null.
 */
export function nextSlot(s: Schedule, after: Date, anchor?: Date | null): Date | null {
  const tz = s.tz || "UTC";
  const now = localParts(after, tz);
  const hourOf = (fallback: Date | null | undefined) => s.hour ?? (fallback ? localParts(fallback, tz).h : now.h);
  if (s.kind === "once") return null;
  if (s.kind === "days") {
    const n = Math.max(1, s.everyDays ?? 1);
    const h = hourOf(anchor);
    if (anchor) {
      const a = localParts(anchor, tz);
      let k = 1;
      // a tick that was down for a long time jumps to the first slot still ahead instead of running every missed one
      const behind = Math.floor((after.getTime() - anchor.getTime()) / (n * 864e5));
      if (behind > 1) k = behind;
      for (let i = 0; i < 400; i++, k++) {
        const c = addDays(a.y, a.m, a.d, n * k);
        const t = zonedTime(c.y, c.m, c.d, h, tz);
        if (t > after) return t;
      }
    }
    const today = zonedTime(now.y, now.m, now.d, h, tz);
    if (today > after) return today;
    const c = addDays(now.y, now.m, now.d, 1);
    return zonedTime(c.y, c.m, c.d, h, tz);
  }
  if (s.kind === "weekly") {
    const wd = Math.min(6, Math.max(0, s.weekday ?? 1));
    const h = hourOf(anchor);
    const diff = (wd - now.wd + 7) % 7;
    for (const extra of [0, 7, 14]) {
      const c = addDays(now.y, now.m, now.d, diff + extra);
      const t = zonedTime(c.y, c.m, c.d, h, tz);
      if (t > after) return t;
    }
    return null;
  }
  // monthly: the day of the month, or the month's last day when it is shorter
  const dom = Math.min(31, Math.max(1, s.dayOfMonth ?? 1));
  const h = hourOf(anchor);
  let y = now.y, m = now.m;
  for (let i = 0; i < 14; i++) {
    const t = zonedTime(y, m, Math.min(dom, daysIn(y, m)), h, tz);
    if (t > after) return t;
    m++; if (m > 12) { m = 1; y++; }
  }
  return null;
}

/** How many runs a schedule makes in 30 days, for the cost per month. */
export function runsPerMonth(s: Schedule): number | null {
  if (s.kind === "days") return 30 / Math.max(1, s.everyDays ?? 1);
  if (s.kind === "weekly") return 30 / 7;
  if (s.kind === "monthly") return 1;
  return null;
}

const hh = (h: number | null) => (h == null ? "" : ` at ${String(h).padStart(2, "0")}:00`);
const ord = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

/** "Every 7 days at 09:00", "Weekly on Monday at 09:00", "Monthly on the 31st at 09:00", "Once, manual". */
export function scheduleText(s: Schedule): string {
  if (s.kind === "days") return `Every ${s.everyDays === 1 ? "day" : `${s.everyDays ?? 1} days`}${hh(s.hour)}`;
  if (s.kind === "weekly") return `Weekly on ${WEEKDAYS[s.weekday ?? 1]}${hh(s.hour)}`;
  if (s.kind === "monthly") return `Monthly on the ${ord(s.dayOfMonth ?? 1)}${hh(s.hour)}${(s.dayOfMonth ?? 1) > 28 ? " (or the month's last day)" : ""}`;
  return "Once, manual";
}
