import { z } from "zod";

/**
 * US phone helpers shared by the booking widget (client) and the order schema
 * (server). Client-safe: this module must NOT import "server-only".
 *
 * Decisions (Issue #33): US numbers only, displayed and stored as
 * `(423) 122-4567`. Non-digits are stripped, one leading `1` (from a `+1 …`
 * paste or browser autofill) is dropped, and input is capped at 10 digits.
 */

export const US_PHONE_DIGITS = 10;

/** The full formatted value: `(ddd) ddd-dddd`. */
export const US_PHONE_PATTERN = /^\(\d{3}\) \d{3}-\d{4}$/;

/** Shared schema for a complete, formatted US phone number. */
export const usPhoneSchema = z
  .string()
  .regex(US_PHONE_PATTERN, "Enter a 10-digit US phone number, formatted (ddd) ddd-dddd");

/** Strips non-digits, drops one leading `1`, and caps the result at 10 digits. */
export function phoneDigits(input: string): string {
  let digits = input.replace(/\D/g, "");
  if (digits.startsWith("1")) digits = digits.slice(1);
  return digits.slice(0, US_PHONE_DIGITS);
}

/**
 * Formats progressively, adding each separator as soon as its group is
 * reached: "", "(4", "(42", "(423) ", "(423) 1", …, "(423) 122-", …,
 * "(423) 122-4567".
 */
export function formatUSPhone(input: string): string {
  const d = phoneDigits(input);
  if (d.length === 0) return "";
  if (d.length < 3) return `(${d}`;
  if (d.length < 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

/** True only when the input holds exactly 10 digits (after normalising). */
export function isCompleteUSPhone(input: string): boolean {
  return phoneDigits(input).length === US_PHONE_DIGITS;
}

/**
 * Next field value for an input change. Because separators are added eagerly,
 * deleting the trailing separator in "(423) " or "(423) 122-" would reformat
 * straight back to the same value and trap the renter. When the new value is
 * shorter but holds the same digits (only a separator was removed), the digit
 * just before the removed separator is dropped too, so backspace keeps moving.
 */
export function nextPhoneValue(previous: string, raw: string): string {
  const prevDigits = phoneDigits(previous);
  if (raw.length < previous.length && phoneDigits(raw) === prevDigits) {
    // First position where the values differ = where the separator was removed.
    let i = 0;
    while (i < raw.length && raw[i] === previous[i]) i++;
    const digitsBefore = previous.slice(0, i).replace(/\D/g, "").length;
    if (digitsBefore === 0) return formatUSPhone(prevDigits);
    return formatUSPhone(prevDigits.slice(0, digitsBefore - 1) + prevDigits.slice(digitsBefore));
  }
  return formatUSPhone(raw);
}
