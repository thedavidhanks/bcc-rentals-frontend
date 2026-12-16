import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  bccCalendarDate,
  bccDayWindow,
  bccWallTime,
  bookedDays,
  bookedStartHours,
  isWindowAvailable,
  reservedInWindow,
  type AvailabilitySnapshot,
} from "./availability";

const JAN = (day: number) => ({ year: 2026, month: 1, day });
const HOURS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

describe("bccWallTime / bccDayWindow (America/New_York)", () => {
  it("maps a BCC wall-clock time to the right instant in winter (EST, UTC-5)", () => {
    expect(bccWallTime(2026, 1, 20, 9).toISOString()).toBe("2026-01-20T14:00:00.000Z");
  });

  it("maps a BCC wall-clock time to the right instant in summer (EDT, UTC-4)", () => {
    expect(bccWallTime(2026, 7, 4, 0).toISOString()).toBe("2026-07-04T04:00:00.000Z");
  });

  it("gives a 23-hour day on the spring DST change", () => {
    const { startISO, endISO } = bccDayWindow({ year: 2026, month: 3, day: 8 });
    expect(startISO).toBe("2026-03-08T05:00:00.000Z");
    expect(endISO).toBe("2026-03-09T04:00:00.000Z");
  });

  it("reads the BCC calendar date of an instant, not the UTC date", () => {
    // 03:00Z on Jan 21 is still 22:00 on Jan 20 in New York.
    expect(bccCalendarDate(new Date("2026-01-21T03:00:00Z"))).toEqual(JAN(20));
  });
});

describe("unique item (totalStock 1)", () => {
  const snapshot: AvailabilitySnapshot = {
    totalStock: 1,
    reservations: [
      // Full BCC day Jan 20 (EST).
      { startISO: "2026-01-20T05:00:00.000Z", endISO: "2026-01-21T05:00:00.000Z", quantity: 1, status: "confirmed" },
    ],
  };

  it("marks only the booked day", () => {
    expect([...bookedDays(snapshot, JAN(18), JAN(23))]).toEqual(["2026-01-20"]);
  });

  it("rejects a range that spans the booked day", () => {
    const start = bccDayWindow(JAN(19)).startISO;
    const end = bccDayWindow(JAN(21)).endISO;
    expect(isWindowAvailable(snapshot, start, end)).toBe(false);
  });

  it("allows the days that only touch the booking (half-open intervals)", () => {
    const before = bccDayWindow(JAN(19));
    const after = bccDayWindow(JAN(21));
    expect(isWindowAvailable(snapshot, before.startISO, before.endISO)).toBe(true);
    expect(isWindowAvailable(snapshot, after.startISO, after.endISO)).toBe(true);
  });

  it("ignores cancelled reservations", () => {
    const cancelled: AvailabilitySnapshot = {
      totalStock: 1,
      reservations: [{ ...snapshot.reservations[0], status: "cancelled" }],
    };
    expect(bookedDays(cancelled, JAN(18), JAN(23)).size).toBe(0);
  });
});

describe("fungible item", () => {
  const day = bccDayWindow(JAN(20));
  const resv = (quantity: number) => ({
    startISO: day.startISO,
    endISO: day.endISO,
    quantity,
    status: "confirmed",
  });

  it("is available while reserved + 1 <= totalStock", () => {
    const snapshot = { totalStock: 10, reservations: [resv(4), resv(5)] };
    expect(reservedInWindow(snapshot.reservations, day.startISO, day.endISO)).toBe(9);
    expect(isWindowAvailable(snapshot, day.startISO, day.endISO)).toBe(true);
    expect(bookedDays(snapshot, JAN(19), JAN(21)).size).toBe(0);
  });

  it("is booked once reserved quantity reaches totalStock", () => {
    const snapshot = { totalStock: 10, reservations: [resv(4), resv(6)] };
    expect(isWindowAvailable(snapshot, day.startISO, day.endISO)).toBe(false);
    expect([...bookedDays(snapshot, JAN(19), JAN(21))]).toEqual(["2026-01-20"]);
  });

  it("sums every overlapping reservation across a range, like createReservation", () => {
    // Stock 2, one unit out on Jan 19 and another on Jan 21: each day is free,
    // but a Jan 19–21 range overlaps both and the server would reject it.
    const snapshot: AvailabilitySnapshot = {
      totalStock: 2,
      reservations: [
        { ...bccDayWindow(JAN(19)), quantity: 1 },
        { ...bccDayWindow(JAN(21)), quantity: 1 },
      ],
    };
    expect(bookedDays(snapshot, JAN(18), JAN(22)).size).toBe(0);
    expect(
      isWindowAvailable(snapshot, bccDayWindow(JAN(19)).startISO, bccDayWindow(JAN(21)).endISO),
    ).toBe(false);
  });
});

describe("hourly item with a buffer", () => {
  // 14:00–16:00 BCC time on Jan 20.
  const snapshot: AvailabilitySnapshot = {
    totalStock: 1,
    reservations: [
      {
        startISO: bccWallTime(2026, 1, 20, 14).toISOString(),
        endISO: bccWallTime(2026, 1, 20, 16).toISOString(),
        quantity: 1,
        status: "confirmed",
      },
    ],
  };

  it("without a buffer, only start hours whose window overlaps are booked", () => {
    const booked = bookedStartHours(snapshot, JAN(20), HOURS, 2, 0);
    expect([...booked]).toEqual([13, 14, 15]);
  });

  it("a buffer blocks the adjacent hours", () => {
    const booked = bookedStartHours(snapshot, JAN(20), HOURS, 2, 30);
    // 12:00–14:00 now touches the booking within 30 min; so does 16:00–18:00.
    expect([...booked]).toEqual([12, 13, 14, 15, 16]);
  });

  it("changing the duration changes which start hours are booked", () => {
    expect([...bookedStartHours(snapshot, JAN(20), HOURS, 4, 0)]).toEqual([11, 12, 13, 14, 15]);
    expect([...bookedStartHours(snapshot, JAN(20), HOURS, 1, 0)]).toEqual([14, 15]);
  });

  it("other days are unaffected", () => {
    expect(bookedStartHours(snapshot, JAN(21), HOURS, 2, 30).size).toBe(0);
  });
});

describe("reservation crossing midnight in America/New_York", () => {
  // 22:00 Jan 20 → 02:00 Jan 21 Eastern (03:00Z → 07:00Z on Jan 21 in UTC).
  const snapshot: AvailabilitySnapshot = {
    totalStock: 1,
    reservations: [
      {
        startISO: "2026-01-21T03:00:00.000Z",
        endISO: "2026-01-21T07:00:00.000Z",
        quantity: 1,
        status: "confirmed",
      },
    ],
  };

  it("books both BCC days it touches, not the UTC days", () => {
    // In UTC this reservation sits entirely on Jan 21; in New York it
    // covers the end of Jan 20 and the start of Jan 21.
    expect([...bookedDays(snapshot, JAN(19), JAN(22))]).toEqual(["2026-01-20", "2026-01-21"]);
  });

  it("blocks the late-evening start hour on Jan 20 but not the morning of Jan 21", () => {
    expect(bookedStartHours(snapshot, JAN(20), [20, 21], 2, 0)).toEqual(new Set([21]));
    expect(bookedStartHours(snapshot, JAN(21), [9, 10], 2, 0).size).toBe(0);
  });
});

describe("client-safe boundary", () => {
  it("does not import server-only, env, or the DB-backed scheduler client", () => {
    const source = readFileSync(path.join(__dirname, "availability.ts"), "utf-8");
    expect(source).not.toMatch(/from\s+["']server-only["']|import\s+["']server-only["']/);
    expect(source).not.toMatch(/@\/lib\/env|\.\/client|\.\/db/);
  });
});
