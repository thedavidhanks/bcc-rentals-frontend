"use client";

import { useEffect, useMemo, useState } from "react";
import { addDays, addHours, format } from "date-fns";
import { DayPicker, type DateRange, type Modifiers } from "react-day-picker";
import "react-day-picker/style.css";
import { PayPalButtons, PayPalScriptProvider } from "@paypal/react-paypal-js";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { quote, formatCents, PricingError } from "@/lib/products/pricing";
import type { Product } from "@/lib/products/types";
import { isCompleteUSPhone, nextPhoneValue, phoneDigits } from "@/lib/phone";
import {
  addCalendarDays,
  bccCalendarDate,
  bccDayWindow,
  bookedDays,
  bookedStartHours,
  calendarDateOf,
  dayKey,
  hourlyWindow,
  isWindowAvailable,
  localDateOf,
  type AvailabilitySnapshot,
} from "@/lib/scheduler/availability";

type Customer = { firstName: string; lastName: string; email: string; phone: string };

type AvailabilityState =
  | { status: "loading" }
  | { status: "ready"; snapshot: AvailabilitySnapshot }
  | { status: "error" };

const MINUTE_MS = 60_000;

/**
 * Booking-window range for a full-day selection, in BCC time: the start of the
 * first day through the start of the day after the last (half-open).
 */
function fullDayRange(from: Date, to: Date): { startISO: string; endISO: string } {
  return {
    startISO: bccDayWindow(calendarDateOf(from)).startISO,
    endISO: bccDayWindow(calendarDateOf(to)).endISO,
  };
}

function dayButtonLabel(date: Date, modifiers: Modifiers): string {
  let label = format(date, "PPPP");
  if (modifiers.today) label = `Today, ${label}`;
  if (modifiers.booked) label = `${label}, booked`;
  if (modifiers.selected) label = `${label}, selected`;
  return label;
}

export function BookingWidget({
  product,
  paypalClientId,
}: {
  product: Product;
  /**
   * Public PayPal client ID, read from server env at request time by the page
   * (Issue #29). Never pass PAYPAL_CLIENT_SECRET or any other secret here.
   */
  paypalClientId: string;
}) {
  // "Today" is the BCC (America/New_York) calendar day, so every renter sees
  // the same booking window and booked days as the server's policy check.
  const todayCd = bccCalendarDate(new Date());
  const today = localDateOf(todayCd);
  const minDate = addHours(today, product.bookingWindow.minLeadHours);
  const maxDate = addDays(today, product.bookingWindow.maxAdvanceDays);
  // Local const so discriminated-union narrowing on `kind` survives into closures.
  const pricing = product.pricing;

  const [date, setDate] = useState<Date | undefined>();
  const [endDate, setEndDate] = useState<Date | undefined>();
  const [hour, setHour] = useState<number | undefined>();
  const [duration, setDuration] = useState<number>(2);
  const [customer, setCustomer] = useState<Customer>({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [rangeNote, setRangeNote] = useState<string | null>(null);
  const [availability, setAvailability] = useState<AvailabilityState>({ status: "loading" });

  // Load existing reservations over the whole booking window once. The route
  // returns only { startISO, endISO, quantity, status } — no renter details.
  const todayKey = dayKey(todayCd);
  const { slug, bufferMinutes, bookingWindow } = product;
  const maxAdvanceDays = bookingWindow.maxAdvanceDays;
  useEffect(() => {
    const startCd = bccCalendarDate(new Date());
    const from = new Date(
      new Date(bccDayWindow(startCd).startISO).getTime() - bufferMinutes * MINUTE_MS,
    );
    const to = new Date(
      new Date(bccDayWindow(addCalendarDays(startCd, maxAdvanceDays)).endISO).getTime() +
        bufferMinutes * MINUTE_MS,
    );
    const params = new URLSearchParams({
      slug,
      from: from.toISOString(),
      to: to.toISOString(),
    });
    const controller = new AbortController();
    fetch(`/api/availability?${params}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`availability ${res.status}`);
        const data = (await res.json()) as AvailabilitySnapshot;
        if (typeof data.totalStock !== "number" || !Array.isArray(data.reservations)) {
          throw new Error("availability: unexpected response");
        }
        setAvailability({
          status: "ready",
          snapshot: { totalStock: data.totalStock, reservations: data.reservations },
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setAvailability({ status: "error" });
      });
    return () => controller.abort();
  }, [slug, bufferMinutes, maxAdvanceDays, todayKey]);

  const snapshot = availability.status === "ready" ? availability.snapshot : null;

  // Full-day items: BCC days that can't take one more unit.
  const bookedDayKeys = useMemo(() => {
    if (!snapshot || product.unit !== "full-day") return new Set<string>();
    return bookedDays(
      snapshot,
      todayCd,
      addCalendarDays(todayCd, maxAdvanceDays),
      bufferMinutes,
    );
    // todayKey stands in for todayCd (a fresh object every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, product.unit, todayKey, maxAdvanceDays, bufferMinutes]);
  const isBookedDay = (d: Date) => bookedDayKeys.has(dayKey(calendarDateOf(d)));

  const hourOptions = useMemo(() => {
    const hc = product.hourlyConstraints;
    if (!hc) return [];
    return Array.from({ length: hc.closeHour - hc.openHour }, (_, i) => hc.openHour + i);
  }, [product.hourlyConstraints]);

  // Hourly items: start hours on the selected date whose window (plus buffer)
  // can't take one more unit. Re-evaluated when the date or duration changes.
  const bookedHours = useMemo(() => {
    if (!snapshot || !date || product.unit !== "hourly") return new Set<number>();
    return bookedStartHours(snapshot, calendarDateOf(date), hourOptions, duration, bufferMinutes);
  }, [snapshot, date, product.unit, hourOptions, duration, bufferMinutes]);

  // A selection that has become unavailable (availability loaded after it was
  // picked, or the duration changed) is treated as cleared.
  const selectedDate = date && isBookedDay(date) ? undefined : date;
  const selectedHour = hour !== undefined && bookedHours.has(hour) ? undefined : hour;
  const selectedEnd = (() => {
    if (!selectedDate || !endDate || !snapshot) return endDate;
    const { startISO, endISO } = fullDayRange(selectedDate, endDate);
    return isWindowAvailable(snapshot, startISO, endISO, bufferMinutes) ? endDate : undefined;
  })();

  const range = useMemo(() => {
    if (!selectedDate) return null;
    if (product.unit === "full-day") {
      return fullDayRange(selectedDate, selectedEnd ?? selectedDate);
    }
    if (selectedHour === undefined) return null;
    return hourlyWindow(calendarDateOf(selectedDate), selectedHour, duration);
  }, [selectedDate, selectedEnd, selectedHour, duration, product.unit]);

  /**
   * A full-day range that spans a booked date is rejected, not trimmed: the
   * click starts a new range at the clicked day. The whole range is also checked
   * as one window, the way createReservation sums every overlapping reservation.
   */
  function onSelectRange(r: DateRange | undefined, triggerDate: Date) {
    if (r?.from && r.to && snapshot) {
      const { startISO, endISO } = fullDayRange(r.from, r.to);
      if (!isWindowAvailable(snapshot, startISO, endISO, bufferMinutes)) {
        setDate(isBookedDay(triggerDate) ? undefined : triggerDate);
        setEndDate(undefined);
        setRangeNote("That range includes a booked date. Pick dates that are all free.");
        return;
      }
    }
    setRangeNote(null);
    setDate(r?.from);
    setEndDate(r?.to);
  }

  const priceQuote = useMemo(() => {
    if (!range) return null;
    try {
      return quote(product, range.startISO, range.endISO);
    } catch (err) {
      if (err instanceof PricingError) return { error: err.message };
      throw err;
    }
  }, [range, product]);

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email.trim());
  const customerComplete =
    customer.firstName.trim() &&
    customer.lastName.trim() &&
    emailValid &&
    isCompleteUSPhone(customer.phone);
  // Typed something, but not yet a full 10-digit number.
  const phoneIncomplete = phoneDigits(customer.phone).length > 0 && !isCompleteUSPhone(customer.phone);

  const ready = range && priceQuote && "totalCents" in priceQuote && customerComplete;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Reserve</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <div>
          <Label className="mb-2 block">
            {product.unit === "full-day" ? "Pick a date (or range)" : "Pick a date"}
          </Label>
          {product.unit === "full-day" ? (
            <DayPicker
              mode="range"
              today={today}
              excludeDisabled
              disabled={[{ before: minDate, after: maxDate }, isBookedDay]}
              modifiers={{ booked: isBookedDay }}
              modifiersClassNames={{ booked: "rdp-booked [&>button]:line-through [&>button]:opacity-60" }}
              labels={{ labelDayButton: dayButtonLabel }}
              selected={
                selectedDate ? { from: selectedDate, to: selectedEnd ?? selectedDate } : undefined
              }
              onSelect={onSelectRange}
            />
          ) : (
            <DayPicker
              mode="single"
              today={today}
              disabled={{ before: minDate, after: maxDate }}
              selected={selectedDate}
              onSelect={(d) => setDate(d)}
            />
          )}
          <AvailabilityNote
            status={availability.status}
            unit={product.unit}
            rangeNote={rangeNote}
          />
        </div>

        {product.unit === "hourly" && product.hourlyConstraints && (
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="start-hour" className="mb-2 block">
                Start hour
              </Label>
              <select
                id="start-hour"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={selectedHour ?? ""}
                onChange={(e) => setHour(e.target.value ? Number(e.target.value) : undefined)}
              >
                <option value="">Choose…</option>
                {hourOptions.map((h) => {
                  const booked = bookedHours.has(h);
                  return (
                    <option key={h} value={h} disabled={booked} aria-disabled={booked || undefined}>
                      {format(new Date(2000, 0, 1, h), "h:mm a")}
                      {booked ? " (booked)" : ""}
                    </option>
                  );
                })}
              </select>
            </div>
            <div>
              <Label htmlFor="duration" className="mb-2 block">
                Duration (hours)
              </Label>
              <select
                id="duration"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={duration}
                onChange={(e) => setDuration(Number(e.target.value))}
              >
                {pricing.kind === "flat-per-hour" &&
                  Array.from(
                    { length: pricing.maxHours - pricing.minHours + 1 },
                    (_, i) => pricing.minHours + i,
                  ).map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
              </select>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="firstName">First name</Label>
            <Input
              id="firstName"
              value={customer.firstName}
              onChange={(e) => setCustomer({ ...customer, firstName: e.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="lastName">Last name</Label>
            <Input
              id="lastName"
              value={customer.lastName}
              onChange={(e) => setCustomer({ ...customer, lastName: e.target.value })}
            />
          </div>
          <div className="col-span-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              value={customer.email}
              onChange={(e) => setCustomer({ ...customer, email: e.target.value })}
            />
          </div>
          <div className="col-span-2">
            <Label htmlFor="phone">Phone</Label>
            <Input
              id="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="(555) 010-0100"
              value={customer.phone}
              aria-invalid={phoneIncomplete || undefined}
              aria-describedby={phoneIncomplete ? "phone-error" : undefined}
              onChange={(e) =>
                setCustomer({ ...customer, phone: nextPhoneValue(customer.phone, e.target.value) })
              }
            />
            {phoneIncomplete && (
              <p id="phone-error" className="mt-1 text-xs text-destructive">
                Enter a 10-digit US phone number.
              </p>
            )}
          </div>
        </div>

        <div className="rounded-md border bg-muted/50 p-4 text-sm">
          {priceQuote && "totalCents" in priceQuote ? (
            <div className="flex items-center justify-between">
              <span>
                {priceQuote.units} {priceQuote.unitLabel} × {formatCents(priceQuote.unitCents)}
              </span>
              <span className="font-semibold">{formatCents(priceQuote.totalCents)}</span>
            </div>
          ) : priceQuote && "error" in priceQuote ? (
            <span className="text-destructive">{priceQuote.error}</span>
          ) : (
            <span className="text-muted-foreground">Pick a date to see the price.</span>
          )}
        </div>

        {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}

        <div className="space-y-3">
          {!ready && (
            <p className="text-center text-sm text-muted-foreground">
              Pick a date and fill in your details to pay.
            </p>
          )}

          {ready && (
            <PayPalScriptProvider
              options={{
                clientId: paypalClientId,
                currency: "USD",
                intent: "capture",
                components: "buttons,funding-eligibility",
                "enable-funding": "venmo,card",
                "disable-funding": "paylater",
              }}
            >
              <PayPalButtons
                style={{ layout: "vertical", label: "pay" }}
                createOrder={async () => {
                  const res = await fetch("/api/checkout/paypal/create-order", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      slug: product.slug,
                      startISO: range!.startISO,
                      endISO: range!.endISO,
                      customer,
                    }),
                  });
                  const data = await res.json();
                  if (!res.ok) throw new Error(data.error ?? "PayPal create-order failed");
                  return data.paypalOrderId;
                }}
                onApprove={async (data) => {
                  const res = await fetch("/api/checkout/paypal/capture-order", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ paypalOrderId: data.orderID }),
                  });
                  const json = await res.json();
                  if (!res.ok) {
                    setError(json.error ?? "Payment capture failed");
                    return;
                  }
                  window.location.href = `/rentals/confirmation/${json.orderId}`;
                }}
                onError={(err) => {
                  setError(err instanceof Error ? err.message : "PayPal error");
                }}
              />
            </PayPalScriptProvider>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function AvailabilityNote({
  status,
  unit,
  rangeNote,
}: {
  status: AvailabilityState["status"];
  unit: Product["unit"];
  rangeNote: string | null;
}) {
  return (
    <div className="mt-2 space-y-1 text-xs text-muted-foreground" aria-live="polite">
      {status === "loading" && <p>Checking availability…</p>}
      {status === "error" && (
        <p>Couldn&apos;t load booked dates. We&apos;ll confirm availability at checkout.</p>
      )}
      {status === "ready" && (
        <p>
          {unit === "full-day"
            ? "Struck-through dates are booked and can't be selected."
            : "Start times marked (booked) are taken for the chosen duration."}
        </p>
      )}
      {rangeNote && (
        <p role="status" className="text-destructive">
          {rangeNote}
        </p>
      )}
    </div>
  );
}
