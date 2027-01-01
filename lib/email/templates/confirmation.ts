import type { ProductUnit } from "@/lib/products/types";
import { formatRentalWindow } from "@/lib/time/format";

type Args = {
  customerName: string;
  productName: string;
  startISO: string;
  endISO: string;
  /** Product unit, so full-day rentals show as dates. Inferred when omitted. */
  unit?: ProductUnit;
  totalFormatted: string;
  referenceNumber: string;
  orderId: string;
  /** Marks the headline and appends the test footer. */
  isTest?: boolean;
};

export const TEST_SUBJECT_PREFIX = "[TEST] ";
export const TEST_HEADLINE_PREFIX = "TEST — ";

/** Shared by the renter and staff emails. Static text, so nothing to escape. */
export const TEST_FOOTER_HTML = `<div style="background: #fff8c5; border: 1px solid #d4a72c; border-radius: 6px; color: #111; font-size: 16px; margin-top: 24px; padding: 12px 16px;"><strong>This is a test email from the BCC rentals test environment. It is not a real reservation and no payment was taken.</strong></div>`;

function escape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderConfirmationHtml(args: Args): string {
  // BCC (Eastern) time, never the server's zone (Cloud Run runs in UTC).
  const when = formatRentalWindow({
    startISO: args.startISO,
    endISO: args.endISO,
    unit: args.unit,
    style: "long",
  });
  return `<!doctype html>
<html>
  <body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #111;">
    <h1 style="font-size: 22px; margin-bottom: 8px;">${args.isTest ? TEST_HEADLINE_PREFIX : ""}Your rental is confirmed</h1>
    <p>Hi ${escape(args.customerName)},</p>
    <p>Thanks for renting from the Bachman Community Center. Here are your details:</p>
    <table style="width: 100%; border-collapse: collapse; margin: 16px 0;">
      <tr><td style="padding: 6px 0;"><strong>Item</strong></td><td>${escape(args.productName)}</td></tr>
      <tr><td style="padding: 6px 0;"><strong>From</strong></td><td>${escape(when.from)}</td></tr>
      <tr><td style="padding: 6px 0;"><strong>${when.endLabel}</strong></td><td>${escape(when.until)}</td></tr>
      <tr><td style="padding: 6px 0;"><strong>Total paid</strong></td><td>${escape(args.totalFormatted)}</td></tr>
      <tr><td style="padding: 6px 0;"><strong>Reference</strong></td><td>${escape(args.referenceNumber)}</td></tr>
      <tr><td style="padding: 6px 0;"><strong>Order ID</strong></td><td>${escape(args.orderId)}</td></tr>
    </table>
    <p>If you need to change or cancel, reply to this email or contact <a href="mailto:reservations@bachmancc.org">reservations@bachmancc.org</a>.</p>
    <p style="color: #666; font-size: 12px; margin-top: 32px;">Bachman Community Center · Walden, TN · <a href="https://bachmancc.org">bachmancc.org</a></p>${args.isTest ? `\n    ${TEST_FOOTER_HTML}` : ""}
  </body>
</html>`;
}
