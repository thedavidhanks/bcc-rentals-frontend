// Client-safe availability helpers for the booking widget (Issue #32).
//
// Pure module: no `server-only`, env, DB or network imports, so it can be
// imported from the client BookingWidget and unit-tested directly. It mirrors
// the capacity check in lib/scheduler/client.ts (createReservation): a window is
// free for `quantity` more units when
//   SUM(quantity of non-cancelled reservations overlapping the window widened by
//   bufferMinutes on both sides) + quantity <= totalStock.
// It is a display convenience only. Preflight and createReservation's
// advisory lock -> capacity re-check -> insert remain the guarantee.
//
// All calendar days and wall-clock hours are in BCC time (America/New_York),
// the same zone lib/scheduler/policy.ts and lib/products/pricing.ts use, so a
// renter in another time zone sees the same days booked as the server does.

export const BCC_TIMEZONE = "America/New_York";

const MINUTE_MS = 60_000;

/** A reserved window as returned by GET /api/availability (no renter PII). */
export type BookedWindow = {
  startISO: string;
  endISO: string;
  quantity: number;
  status?: string;
};

export type AvailabilitySnapshot = {
  totalStock: number;
  reservations: BookedWindow[];
};

/** A calendar date in BCC time; month is 1-12. */
export type CalendarDate = { year: number; month: number; day: number };

const partsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: BCC_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function bccParts(date: Date) {
  const parts = partsFormatter.formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour") % 24,
    minute: get("minute"),
    second: get("second"),
  };
}

/** Offset (ms) of BCC time from UTC at `date`; negative in the US. */
function bccOffsetMs(date: Date): number {
  const p = bccParts(date);
  const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUTC - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * The instant at which the BCC wall clock reads `year-month-day hour:minute`.
 * Out-of-range values roll over like Date.UTC (day 32, hour 25, ...).
 */
export function bccWallTime(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  // Two passes settle the offset across a DST change.
  let ts = guess - bccOffsetMs(new Date(guess));
  ts = guess - bccOffsetMs(new Date(ts));
  return new Date(ts);
}

/** The BCC calendar date containing `date`. */
export function bccCalendarDate(date: Date): CalendarDate {
  const { year, month, day } = bccParts(date);
  return { year, month, day };
}

/**
 * Reads a react-day-picker Date (local midnight of the day the renter clicked)
 * as a calendar date. The picker's day cells are calendar days, not instants,
 * so the local Y/M/D is the BCC day the renter meant.
 */
export function calendarDateOf(local: Date): CalendarDate {
  return { year: local.getFullYear(), month: local.getMonth() + 1, day: local.getDate() };
}

/** A local Date at midnight of `cd`, for handing back to react-day-picker. */
export function localDateOf(cd: CalendarDate): Date {
  return new Date(cd.year, cd.month - 1, cd.day);
}

export function addCalendarDays(cd: CalendarDate, days: number): CalendarDate {
  const d = new Date(Date.UTC(cd.year, cd.month - 1, cd.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** `YYYY-MM-DD` key for a calendar date. */
export function dayKey(cd: CalendarDate): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${cd.year}-${pad(cd.month)}-${pad(cd.day)}`;
}

/** [start, end) of a BCC calendar day as ISO strings. */
export function bccDayWindow(cd: CalendarDate): { startISO: string; endISO: string } {
  return {
    startISO: bccWallTime(cd.year, cd.month, cd.day).toISOString(),
    endISO: bccWallTime(cd.year, cd.month, cd.day + 1).toISOString(),
  };
}

/**
 * Units already reserved in [startISO, endISO) widened by `bufferMinutes`,
 * summed exactly as the server does (half-open overlap, cancelled excluded).
 */
export function reservedInWindow(
  reservations: BookedWindow[],
  startISO: string,
  endISO: string,
  bufferMinutes = 0,
): number {
  const start = new Date(startISO).getTime() - bufferMinutes * MINUTE_MS;
  const end = new Date(endISO).getTime() + bufferMinutes * MINUTE_MS;
  let reserved = 0;
  for (const r of reservations) {
    if (r.status === "cancelled") continue;
    const rs = new Date(r.startISO).getTime();
    const re = new Date(r.endISO).getTime();
    if (re <= start || rs >= end) continue;
    reserved += r.quantity;
  }
  return reserved;
}

/** True when `quantity` more units fit in [startISO, endISO). */
export function isWindowAvailable(
  snapshot: AvailabilitySnapshot,
  startISO: string,
  endISO: string,
  bufferMinutes = 0,
  quantity = 1,
): boolean {
  const reserved = reservedInWindow(snapshot.reservations, startISO, endISO, bufferMinutes);
  return reserved + quantity <= snapshot.totalStock;
}

/**
 * Keys (`YYYY-MM-DD`) of the BCC days from `from` through `to` inclusive that
 * can't take one more full-day unit.
 */
export function bookedDays(
  snapshot: AvailabilitySnapshot,
  from: CalendarDate,
  to: CalendarDate,
  bufferMinutes = 0,
): Set<string> {
  const booked = new Set<string>();
  if (snapshot.reservations.length === 0) return booked;
  const last = dayKey(to);
  for (let cd = from, i = 0; i < 1000; cd = addCalendarDays(cd, 1), i++) {
    const key = dayKey(cd);
    const { startISO, endISO } = bccDayWindow(cd);
    if (!isWindowAvailable(snapshot, startISO, endISO, bufferMinutes)) booked.add(key);
    if (key >= last) break;
  }
  return booked;
}

/** [start, start + durationHours) for a BCC wall-clock start hour on `cd`. */
export function hourlyWindow(
  cd: CalendarDate,
  startHour: number,
  durationHours: number,
): { startISO: string; endISO: string } {
  return {
    startISO: bccWallTime(cd.year, cd.month, cd.day, startHour).toISOString(),
    endISO: bccWallTime(cd.year, cd.month, cd.day, startHour + durationHours).toISOString(),
  };
}

/**
 * Start hours on `cd` whose [start, start + durationHours) window, widened by
 * `bufferMinutes`, can't take one more unit.
 */
export function bookedStartHours(
  snapshot: AvailabilitySnapshot,
  cd: CalendarDate,
  hours: number[],
  durationHours: number,
  bufferMinutes = 0,
): Set<number> {
  const booked = new Set<number>();
  for (const h of hours) {
    const { startISO, endISO } = hourlyWindow(cd, h, durationHours);
    if (!isWindowAvailable(snapshot, startISO, endISO, bufferMinutes)) booked.add(h);
  }
  return booked;
}
