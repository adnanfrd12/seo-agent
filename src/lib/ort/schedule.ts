/**
 * When a tracker runs next (brief section 6 step 9). Always worked out in the tracker's time zone. Pure functions.
 * A weekly or two-weekly tracker runs on its chosen weekday, a monthly one on its chosen day (31 means the last day of the
 * month), whatever day the tracker was created. A tracker set up on 15 December with "the 3rd" first runs on 3 January.
 */
export interface ScheduleFields {
  id: string; schedule_every_days: number; schedule_weekday: number | null; schedule_month_day: number | null;
  window_start: string | null; window_end: string | null; timezone: string; weekdays: number[] | null; last_scheduled_at: string | null;
}

/** Is this an IANA time zone the runtime knows ("America/New_York", "UTC")? */
export function validTimeZone(tz: string | null | undefined): boolean {
  if (!tz || !tz.trim()) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}
/** The tracker's zone, or UTC when the stored one is not a zone (an old row): a bad zone never stops the schedule. */
export const safeTz = (tz: string | null | undefined) => (validTimeZone(tz) ? (tz as string) : "UTC");

const ymd = (d: Date, tz: string) => {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d).split("-").map(Number);
  return { y: p[0], m: p[1], d: p[2] };
};
const dayNum = (y: number, m: number, d: number) => Math.floor(Date.UTC(y, m - 1, d) / 864e5);
const fromDayNum = (n: number) => { const t = new Date(n * 864e5); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; };
const dow = (n: number) => (new Date(n * 864e5).getUTCDay());
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Local wall-clock time in a zone to a UTC instant. */
export function zonedToUtc(y: number, m: number, d: number, hh: number, mm: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date(guess));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asLocal = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"));
  return new Date(guess - (asLocal - guess));
}

const toMin = (t: string | null, fallback: number) => { if (!t) return fallback; const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
const seed = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

/**
 * The window as a start minute and a length. A window whose end is earlier than its start crosses midnight
 * (22:00 to 02:00 is 4 hours); a window shorter than 30 minutes is widened to 30.
 */
export function windowOf(f: Pick<ScheduleFields, "window_start" | "window_end">): { start: number; length: number } {
  const a = toMin(f.window_start, 120), b = toMin(f.window_end, 300);
  const length = (b - a + 1440) % 1440;
  return { start: a, length: length < 30 ? 30 : length };
}

/**
 * A minute inside the window, spread by the tracker's id so a client's trackers do not all start together (default window
 * 02:00 to 05:00). Counted from midnight of the window's first day: past 1440 means after midnight, the next day.
 */
export function minuteInWindow(f: Pick<ScheduleFields, "id" | "window_start" | "window_end">, dayKey: number): number {
  const w = windowOf(f);
  return w.start + (seed(`${f.id}:${dayKey}`) % w.length);
}

/** The next scheduled run after `now`. Null when the tracker only runs by hand. */
export function nextRunAt(f: ScheduleFields, now: Date): Date | null {
  const every = f.schedule_every_days;
  if (!every) return null;
  const tz = safeTz(f.timezone);
  const today = ymd(now, tz);
  const t0 = dayNum(today.y, today.m, today.d);
  const atTime = (n: number) => { const { y, m, d } = fromDayNum(n); const mins = minuteInWindow(f, n); return zonedToUtc(y, m, d, Math.floor(mins / 60), mins % 60, tz); };
  const allowed = (n: number) => !f.weekdays?.length || f.weekdays.includes(dow(n));
  const forward = (n: number) => { let k = n; for (let i = 0; i < 7 && !allowed(k); i++) k++; return k; };
  const lastSched = f.last_scheduled_at ? ymd(new Date(f.last_scheduled_at), tz) : null;
  let day: number;

  if (every === 30) {
    const md = f.schedule_month_day ?? 1;
    let { y, m } = today;
    const pick = (yy: number, mm: number) => dayNum(yy, mm, md >= 31 ? lastDay(yy, mm) : Math.min(md, lastDay(yy, mm)));
    day = pick(y, m);
    if (day <= t0 || (atTime(day).getTime() <= now.getTime())) { m++; if (m > 12) { m = 1; y++; } day = pick(y, m); }
  } else if (every === 7 || every === 14) {
    const wd = f.schedule_weekday ?? 1;
    if (lastSched) { day = dayNum(lastSched.y, lastSched.m, lastSched.d) + every; while (day <= t0 || atTime(day).getTime() <= now.getTime()) day += every; }
    else { day = t0 + 1; while (dow(day) !== wd) day++; if (dow(t0) === wd && atTime(t0).getTime() > now.getTime()) day = t0; }
  } else {
    day = lastSched ? dayNum(lastSched.y, lastSched.m, lastSched.d) + every : t0 + every;
    day = forward(day);
    while (day <= t0 && atTime(day).getTime() <= now.getTime()) day = forward(day + every);
  }
  return atTime(day);
}

/** Is the tracker's local time inside its window right now, on an allowed weekday? The tick uses this on top of next_run_at. */
export function insideWindow(f: Pick<ScheduleFields, "window_start" | "window_end" | "timezone" | "weekdays">, now: Date): boolean {
  const tz = safeTz(f.timezone);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", hour: "numeric", minute: "numeric", weekday: "short" }).formatToParts(now);
  const wdNow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.find((p) => p.type === "weekday")!.value);
  const mins = Number(parts.find((p) => p.type === "hour")!.value) * 60 + Number(parts.find((p) => p.type === "minute")!.value);
  const w = windowOf(f);
  const into = (mins - w.start + 1440) % 1440;
  if (into >= w.length) return false;
  // after midnight in a window that crosses it, the window (and its weekday) began yesterday
  const wd = mins < w.start ? (wdNow + 6) % 7 : wdNow;
  return !(f.weekdays?.length && !f.weekdays.includes(wd));
}

export const SCHEDULE_LABEL = (f: Pick<ScheduleFields, "schedule_every_days" | "schedule_weekday" | "schedule_month_day">) => {
  const wd = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const ord = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
  switch (f.schedule_every_days) {
    case 0: return "Only when you run it";
    case 1: return "Every day";
    case 3: return "Every 3 days";
    case 7: return `Every week, on ${wd[f.schedule_weekday ?? 1]}`;
    case 14: return `Every 2 weeks, on ${wd[f.schedule_weekday ?? 1]}`;
    default: return f.schedule_month_day && f.schedule_month_day >= 31 ? "Every month, on the last day" : `Every month, on the ${ord(f.schedule_month_day ?? 1)}`;
  }
};

/** The comparison a tracker's list opens with: a monthly tracker compares with last month, a weekly one with last week. */
export function defaultCompare(t: { schedule_every_days?: number | null }): 1 | 7 | 30 {
  const d = Number(t.schedule_every_days ?? 7);
  return d >= 28 ? 30 : d >= 7 ? 7 : d >= 1 ? 1 : 30;
}
