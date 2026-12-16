import { describe, expect, it } from "vitest";
import {
  formatBccDate,
  formatBccDateTime,
  formatBccTime,
  formatRentalWindow,
} from "./format";

// 2026-07-04T01:00:00Z is 9:00 PM EDT on Fri, Jul 3 — a different hour AND a
// different day from UTC, so a UTC (or host-zone) render can't pass by luck.
// Run with TZ=UTC and TZ=Asia/Tokyo: output must be identical.

describe("formatBccDate / formatBccTime / formatBccDateTime", () => {
  it("formats in Eastern Daylight Time in summer", () => {
    const iso = "2026-07-04T01:00:00Z";
    expect(formatBccDate(iso)).toBe("Fri, Jul 3, 2026");
    expect(formatBccDate(iso, "long")).toBe("Friday, July 3, 2026");
    expect(formatBccTime(iso)).toBe("9:00 PM Eastern Daylight Time");
    expect(formatBccDateTime(iso)).toBe("Fri, Jul 3, 2026 at 9:00 PM Eastern Daylight Time");
  });

  it("formats in Eastern Standard Time in winter", () => {
    const iso = "2026-01-10T02:30:00Z";
    expect(formatBccDateTime(iso)).toBe("Fri, Jan 9, 2026 at 9:30 PM Eastern Standard Time");
  });

  it("handles noon and midnight hour labels", () => {
    expect(formatBccTime("2026-07-03T16:00:00Z")).toBe("12:00 PM Eastern Daylight Time");
    expect(formatBccTime("2026-07-03T04:00:00Z")).toBe("12:00 AM Eastern Daylight Time");
  });

  it("follows the DST change (Nov 1, 2026 fall back)", () => {
    expect(formatBccTime("2026-11-01T05:30:00Z")).toBe("1:30 AM Eastern Daylight Time");
    expect(formatBccTime("2026-11-01T06:30:00Z")).toBe("1:30 AM Eastern Standard Time");
  });

  it("follows the DST change (Mar 8, 2026 spring forward)", () => {
    // 2:00 AM EST jumps straight to 3:00 AM EDT — 2:30 AM never occurs.
    expect(formatBccTime("2026-03-08T06:30:00Z")).toBe("1:30 AM Eastern Standard Time");
    expect(formatBccTime("2026-03-08T07:30:00Z")).toBe("3:30 AM Eastern Daylight Time");
  });
});

describe("formatRentalWindow", () => {
  it("hourly: date + time + zone on both ends, 'Until'", () => {
    expect(
      formatRentalWindow({
        startISO: "2026-07-04T01:00:00Z",
        endISO: "2026-07-04T03:00:00Z",
        unit: "hourly",
      }),
    ).toEqual({
      endLabel: "Until",
      from: "Fri, Jul 3, 2026 at 9:00 PM Eastern Daylight Time",
      until: "Fri, Jul 3, 2026 at 11:00 PM Eastern Daylight Time",
    });
  });

  it("full-day: one day shows the same Eastern date on both ends, 'Through'", () => {
    // BCC midnight Jul 3 -> BCC midnight Jul 4 (EDT = UTC-4)
    expect(
      formatRentalWindow({
        startISO: "2026-07-03T04:00:00.000Z",
        endISO: "2026-07-04T04:00:00.000Z",
        unit: "full-day",
      }),
    ).toEqual({ endLabel: "Through", from: "Fri, Jul 3, 2026", until: "Fri, Jul 3, 2026" });
  });

  it("full-day: multi-day window across DST ends on the last booked day", () => {
    // Oct 31 (EDT) .. Nov 1 inclusive; exclusive end is Nov 2 00:00 EST (UTC-5)
    expect(
      formatRentalWindow({
        startISO: "2026-10-31T04:00:00.000Z",
        endISO: "2026-11-02T05:00:00.000Z",
        unit: "full-day",
        style: "long",
      }),
    ).toEqual({
      endLabel: "Through",
      from: "Saturday, October 31, 2026",
      until: "Sunday, November 1, 2026",
    });
  });

  it("infers full-day from BCC-midnight bounds when the unit is unknown", () => {
    expect(
      formatRentalWindow({ startISO: "2026-07-03T04:00:00.000Z", endISO: "2026-07-05T04:00:00.000Z" }),
    ).toEqual({ endLabel: "Through", from: "Fri, Jul 3, 2026", until: "Sat, Jul 4, 2026" });
  });

  it("treats non-midnight bounds as hourly when the unit is unknown", () => {
    expect(
      formatRentalWindow({ startISO: "2026-07-04T01:00:00Z", endISO: "2026-07-04T03:00:00Z" })
        .endLabel,
    ).toBe("Until");
  });

  it("respects an explicit hourly unit even when bounds land on BCC midnight", () => {
    // A midnight-to-midnight hourly booking (e.g. an overnight slot) must not
    // be reinterpreted as full-day just because both ends are on the hour.
    expect(
      formatRentalWindow({
        startISO: "2026-07-03T04:00:00.000Z",
        endISO: "2026-07-04T04:00:00.000Z",
        unit: "hourly",
      }),
    ).toEqual({
      endLabel: "Until",
      from: "Fri, Jul 3, 2026 at 12:00 AM Eastern Daylight Time",
      until: "Sat, Jul 4, 2026 at 12:00 AM Eastern Daylight Time",
    });
  });

  it("full-day: multi-day window across spring-forward DST ends on the last booked day", () => {
    // Mar 7 (EST) .. Mar 8 inclusive; exclusive end is Mar 9 00:00 EDT (UTC-4)
    expect(
      formatRentalWindow({
        startISO: "2026-03-07T05:00:00.000Z",
        endISO: "2026-03-09T04:00:00.000Z",
        unit: "full-day",
      }),
    ).toEqual({ endLabel: "Through", from: "Sat, Mar 7, 2026", until: "Sun, Mar 8, 2026" });
  });
});
