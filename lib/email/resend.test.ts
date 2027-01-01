import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Order } from "@/lib/orders/store";
import type { Product } from "@/lib/products/types";

const send = vi.fn();
const mockEnv = vi.hoisted(() => ({
  RESEND_API_KEY: "re_test",
  EMAIL_FROM: "BCC <rentals@example.com>",
  STAFF_NOTIFICATION_EMAIL: "staff@example.com",
  PAYPAL_ENV: "live" as "sandbox" | "live",
}));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
  },
}));
vi.mock("@/lib/env", () => ({ env: mockEnv }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

import { sendBookingConfirmation, sendStaffNotification } from "./resend";

const order: Order = {
  id: "00000000-0000-4000-8000-000000000001",
  status: "confirmed",
  productSlug: "pavilion",
  // 9:00 PM - 11:00 PM EDT on Fri, Jul 3 (UTC: 01:00 - 03:00 on Jul 4)
  startISO: "2026-07-04T01:00:00Z",
  endISO: "2026-07-04T03:00:00Z",
  totalCents: 5000,
  customer: { firstName: "Jane", lastName: "Example", email: "jane@example.com", phone: "555-0100" },
  paymentProvider: "paypal",
  paymentRef: "CAPTURE-1",
  reservationRef: "RES-1",
  createdAt: 0,
  updatedAt: 0,
};

const product = { slug: "pavilion", name: "Pavilion", unit: "hourly" } as Product;

beforeEach(() => {
  mockEnv.PAYPAL_ENV = "live";
  send.mockReset();
  send.mockResolvedValue({ data: { id: "email-1" }, error: null });
});

describe("sendStaffNotification", () => {
  it("shows the rental time in Eastern time with a zone label", async () => {
    await sendStaffNotification({ order, product, referenceNumber: "RES-1" });
    expect(send).toHaveBeenCalledTimes(1);
    const msg = send.mock.calls[0][0];
    expect(msg.to).toBe("staff@example.com");
    expect(msg.subject).toBe("New rental: Pavilion — Jane Example");
    expect(msg.html).toContain(
      "<strong>From</strong></td><td>Fri, Jul 3, 2026 at 9:00 PM Eastern Daylight Time</td>",
    );
    expect(msg.html).toContain(
      "<strong>Until</strong></td><td>Fri, Jul 3, 2026 at 11:00 PM Eastern Daylight Time</td>",
    );
    expect(msg.html).not.toContain(order.startISO);
    expect(msg.html).not.toContain(order.endISO);
    // Only an HTML body is sent today.
    expect(msg.text).toBeUndefined();
  });

  it("shows a full-day rental as Eastern dates", async () => {
    await sendStaffNotification({
      order: { ...order, startISO: "2026-07-03T04:00:00.000Z", endISO: "2026-07-04T04:00:00.000Z" },
      product: { ...product, unit: "full-day" },
      referenceNumber: "RES-1",
    });
    const { html } = send.mock.calls[0][0];
    expect(html).toContain("<strong>From</strong></td><td>Fri, Jul 3, 2026</td>");
    expect(html).toContain("<strong>Through</strong></td><td>Fri, Jul 3, 2026</td>");
  });
});

describe("sendBookingConfirmation", () => {
  it("sends the renter the window in Eastern time", async () => {
    await sendBookingConfirmation({ order, product, referenceNumber: "RES-1" });
    const msg = send.mock.calls[0][0];
    expect(msg.to).toBe("jane@example.com");
    expect(msg.html).toContain("Friday, July 3, 2026 at 9:00 PM Eastern Daylight Time");
    expect(msg.html).toContain("Friday, July 3, 2026 at 11:00 PM Eastern Daylight Time");
    expect(msg.text).toBeUndefined();
  });
});

describe("test environment marker", () => {
  const footer = "It is not a real reservation and no payment was taken.";
  const emails = [
    {
      name: "renter confirmation",
      sendEmail: sendBookingConfirmation,
      subject: "Your BCC rental is confirmed — Pavilion",
      headline: "Your rental is confirmed",
    },
    {
      name: "staff notification",
      sendEmail: sendStaffNotification,
      subject: "New rental: Pavilion — Jane Example",
      headline: "New reservation — Pavilion",
    },
  ];

  describe.each(emails)("$name", ({ sendEmail, subject, headline }) => {
    it("marks the subject, headline and end of body when PayPal is sandbox", async () => {
      mockEnv.PAYPAL_ENV = "sandbox";
      await sendEmail({ order, product, referenceNumber: "RES-1" });
      const msg = send.mock.calls[0][0];
      expect(msg.subject).toBe(`[TEST] ${subject}`);
      expect(msg.html).toContain(`>TEST — ${headline}</h1>`);
      expect(msg.html).toMatch(/no payment was taken\.<\/strong><\/div>\s*<\/body>\s*<\/html>$/);
    });

    it("adds no marker when PayPal is live", async () => {
      await sendEmail({ order, product, referenceNumber: "RES-1" });
      const msg = send.mock.calls[0][0];
      expect(msg.subject).toBe(subject);
      expect(msg.html).toContain(`>${headline}</h1>`);
      expect(msg.html).not.toContain("TEST");
      expect(msg.html).not.toContain(footer);
    });
  });

  it("keeps the renter's address footer ahead of the test footer", async () => {
    mockEnv.PAYPAL_ENV = "sandbox";
    await sendBookingConfirmation({ order, product, referenceNumber: "RES-1" });
    const { html } = send.mock.calls[0][0];
    expect(html).toContain("Bachman Community Center · Walden, TN");
    expect(html.indexOf("Walden, TN")).toBeLessThan(html.indexOf(footer));
  });
});
