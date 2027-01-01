import { describe, expect, it } from "vitest";
import { renderConfirmationHtml } from "./confirmation";

const base = {
  customerName: "Jane Example",
  productName: "Pavilion",
  totalFormatted: "$50.00",
  referenceNumber: "REF-1",
  orderId: "00000000-0000-4000-8000-000000000001",
};

describe("renderConfirmationHtml", () => {
  it("shows an hourly window in Eastern time, not UTC", () => {
    const html = renderConfirmationHtml({
      ...base,
      startISO: "2026-07-04T01:00:00Z",
      endISO: "2026-07-04T03:00:00Z",
      unit: "hourly",
    });
    expect(html).toContain("Friday, July 3, 2026 at 9:00 PM Eastern Daylight Time");
    expect(html).toContain("Friday, July 3, 2026 at 11:00 PM Eastern Daylight Time");
    expect(html).toContain("<strong>Until</strong>");
    expect(html).not.toContain("July 4");
    expect(html).not.toContain("1:00 AM");
  });

  it("shows a full-day window as Eastern dates through the last day", () => {
    const html = renderConfirmationHtml({
      ...base,
      startISO: "2026-07-03T04:00:00.000Z",
      endISO: "2026-07-05T04:00:00.000Z",
      unit: "full-day",
    });
    expect(html).toContain("Friday, July 3, 2026");
    expect(html).toContain("<strong>Through</strong></td><td>Saturday, July 4, 2026</td>");
    expect(html).not.toContain("July 5");
    expect(html).not.toContain("AM");
  });
});

describe("renderConfirmationHtml test marker", () => {
  const args = { ...base, startISO: "2026-07-04T01:00:00Z", endISO: "2026-07-04T03:00:00Z" };
  const footer = "It is not a real reservation and no payment was taken.";

  it("prefixes the headline and appends the footer when isTest is true", () => {
    const html = renderConfirmationHtml({ ...args, isTest: true });
    expect(html).toContain(">TEST — Your rental is confirmed</h1>");
    expect(html).toContain(footer);
    expect(html.indexOf("Walden, TN")).toBeLessThan(html.indexOf(footer));
  });

  it("adds neither when isTest is false", () => {
    const html = renderConfirmationHtml({ ...args, isTest: false });
    expect(html).toContain(">Your rental is confirmed</h1>");
    expect(html).not.toContain("TEST");
    expect(html).not.toContain(footer);
  });

  it("defaults isTest to false", () => {
    expect(renderConfirmationHtml(args)).toBe(renderConfirmationHtml({ ...args, isTest: false }));
  });
});
