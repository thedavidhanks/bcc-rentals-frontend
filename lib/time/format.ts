// Client-safe display formatting for reservation times in BCC time
// (America/New_York), shared by the confirmation page and the emails.
//
// Pure module: no `server-only`, env, DB or network imports. Everything is
// formatted with Intl.DateTimeFormat pinned to BCC_TIMEZONE, never the host's
// local zone (Cloud Run runs in UTC). Output is assembled from formatToParts so
// it doesn't depend on ICU spacing quirks (newer ICU puts U+202F before "PM").
//
// Display only: stored ISO strings are never changed here.

import { BCC_TIMEZONE } from "@/lib/scheduler/availability";
import type { ProductUnit } from "@/lib/products/types";

export type DateStyle = "short" | "long";

const dateFormatters: Record<DateStyle, Intl.DateTimeFormat> = {
  short: new Intl.DateTimeFormat("en-US", {
    timeZone: BCC_TIMEZONE,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }),
  long: new Intl.DateTimeFormat("en-US", {
    timeZone: BCC_TIMEZONE,
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }),
};

const timeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: BCC_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZoneName: "long",
});

const midnightFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: BCC_TIMEZONE,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((p) => p.type === type)?.value ?? "";
}

/** BCC calendar date of `iso`: "Fri, Jul 3, 2026" or "Friday, July 3, 2026". */
export function formatBccDate(iso: string, style: DateStyle = "short"): string {
  const parts = dateFormatters[style].formatToParts(new Date(iso));
  return `${part(parts, "weekday")}, ${part(parts, "month")} ${part(parts, "day")}, ${part(parts, "year")}`;
}

/** BCC wall-clock time of `iso` with its zone: "9:00 PM Eastern Daylight Time". */
export function formatBccTime(iso: string): string {
  const parts = timeFormatter.formatToParts(new Date(iso));
  const period = part(parts, "dayPeriod").toUpperCase();
  return `${part(parts, "hour")}:${part(parts, "minute")} ${period} ${part(parts, "timeZoneName")}`;
}

/** "Fri, Jul 3, 2026 at 9:00 PM Eastern Daylight Time". */
export function formatBccDateTime(iso: string, style: DateStyle = "short"): string {
  return `${formatBccDate(iso, style)} at ${formatBccTime(iso)}`;
}

/** True when `iso` falls exactly on a BCC midnight. */
function isBccMidnight(iso: string): boolean {
  const parts = midnightFormatter.formatToParts(new Date(iso));
  return (
    Number(part(parts, "hour")) % 24 === 0 &&
    Number(part(parts, "minute")) === 0 &&
    Number(part(parts, "second")) === 0
  );
}

export type RentalWindowDisplay = {
  /** Label for the end row: "Until" (exclusive instant) or "Through" (last day). */
  endLabel: "Until" | "Through";
  from: string;
  until: string;
};

/**
 * Display strings for a reservation window in BCC time.
 *
 * Full-day rentals are stored as [BCC midnight, BCC midnight of the day after
 * the last day), so they show as dates "From <first day>" / "Through <last
 * day>" — formatting the exclusive end as a date would show one day too many,
 * and formatting either end as a time would show a meaningless midnight.
 * Hourly rentals show full date + time + zone on both ends.
 *
 * `unit` comes from the product; when the product is unknown, a window whose
 * ends both fall on BCC midnight is treated as full-day.
 */
export function formatRentalWindow(input: {
  startISO: string;
  endISO: string;
  unit?: ProductUnit;
  style?: DateStyle;
}): RentalWindowDisplay {
  const { startISO, endISO, style = "short" } = input;
  const fullDay =
    input.unit === "full-day" ||
    (input.unit === undefined && isBccMidnight(startISO) && isBccMidnight(endISO));
  const startMs = new Date(startISO).getTime();
  const endMs = new Date(endISO).getTime();

  if (fullDay && endMs > startMs) {
    const lastDayISO = new Date(endMs - 1).toISOString();
    return {
      endLabel: "Through",
      from: formatBccDate(startISO, style),
      until: formatBccDate(lastDayISO, style),
    };
  }
  return {
    endLabel: "Until",
    from: formatBccDateTime(startISO, style),
    until: formatBccDateTime(endISO, style),
  };
}
