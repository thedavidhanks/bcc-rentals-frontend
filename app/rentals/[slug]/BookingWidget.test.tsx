import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Product } from "@/lib/products/types";
import { BookingWidget } from "./BookingWidget";

// Capture every `options` prop PayPalScriptProvider is rendered with, and stub
// PayPalButtons so the real PayPal SDK is never loaded in tests.
const { providerOptionsCalls } = vi.hoisted(() => ({
  providerOptionsCalls: [] as unknown[],
}));

vi.mock("@paypal/react-paypal-js", () => ({
  PayPalScriptProvider: ({
    options,
    children,
  }: {
    options: unknown;
    children: React.ReactNode;
  }) => {
    providerOptionsCalls.push(options);
    return <div data-testid="paypal-provider">{children}</div>;
  },
  PayPalButtons: () => <div data-testid="paypal-buttons" />,
}));

const TEST_CLIENT_ID = "test-client-id-123";

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    slug: "party-room",
    name: "Party Room",
    type: "unique",
    totalStock: 1,
    shortDescription: "A room",
    longDescription: "A big room",
    highlights: [],
    image: null,
    unit: "full-day",
    pricing: { kind: "flat-per-day", cents: 15000, minDays: 1 },
    prices: [],
    categories: [],
    bookingWindow: { minLeadHours: 0, maxAdvanceDays: 365 },
    bufferMinutes: 0,
    ...overrides,
  };
}

function fillCustomer() {
  fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Jane" } });
  fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Doe" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "jane@example.com" } });
  fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "5551234567" } });
}

function pickToday() {
  fireEvent.click(screen.getByRole("button", { name: /^Today,/ }));
}

type MockReservation = { startISO: string; endISO: string; quantity: number; status: string };

/** Stubs fetch so /api/availability answers with `body` (or the given status). */
function mockAvailability(body: { totalStock: number; reservations: MockReservation[] }, status = 200) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/availability")) {
      return new Response(JSON.stringify({ product: { slug: "x", unit: "full-day" }, ...body }), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function makeHourlyProduct(overrides: Partial<Product> = {}): Product {
  return makeProduct({
    unit: "hourly",
    pricing: { kind: "flat-per-hour", cents: 5000, minHours: 1, maxHours: 4 },
    hourlyConstraints: { openHour: 9, closeHour: 21, slotMinutes: 60 },
    ...overrides,
  });
}

const dayButton = (label: RegExp) => screen.getByRole("button", { name: label });

describe("BookingWidget", () => {
  beforeEach(() => {
    // Noon in New York (EST) on Jan 15: an absolute instant, so "today" is the
    // same BCC day whatever time zone the test machine is in.
    vi.setSystemTime(new Date("2026-01-15T17:00:00Z"));
    mockAvailability({ totalStock: 1, reservations: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    providerOptionsCalls.length = 0;
  });

  it("does not render the PayPal provider before the widget is ready", () => {
    render(<BookingWidget product={makeProduct()} paypalClientId={TEST_CLIENT_ID} />);

    expect(screen.queryByTestId("paypal-provider")).not.toBeInTheDocument();
    expect(providerOptionsCalls).toHaveLength(0);
    expect(
      screen.getByText("Pick a date and fill in your details to pay."),
    ).toBeInTheDocument();
  });

  it("renders PayPalScriptProvider with the clientId prop once date + customer details are valid", () => {
    render(<BookingWidget product={makeProduct()} paypalClientId={TEST_CLIENT_ID} />);

    pickToday();
    fillCustomer();

    expect(screen.getByTestId("paypal-provider")).toBeInTheDocument();
    expect(providerOptionsCalls).toHaveLength(1);
    expect(providerOptionsCalls[0]).toMatchObject({ clientId: TEST_CLIENT_ID });
  });

  it("does not render the provider while required customer fields are still missing", () => {
    render(<BookingWidget product={makeProduct()} paypalClientId={TEST_CLIENT_ID} />);

    pickToday();
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Jane" } });
    // Last name, email, phone left blank.

    expect(screen.queryByTestId("paypal-provider")).not.toBeInTheDocument();
    expect(providerOptionsCalls).toHaveLength(0);
  });

  describe("phone field (Issue #33)", () => {
    const phone = () => screen.getByLabelText("Phone") as HTMLInputElement;

    /** Types one character at a time, the way a renter would. */
    function typeInto(input: HTMLInputElement, chars: string) {
      for (const ch of chars) {
        fireEvent.change(input, { target: { value: input.value + ch } });
      }
    }

    it("formats the number progressively as the renter types", () => {
      render(<BookingWidget product={makeProduct()} paypalClientId={TEST_CLIENT_ID} />);

      typeInto(phone(), "423");
      expect(phone().value).toBe("(423) ");
      typeInto(phone(), "122");
      expect(phone().value).toBe("(423) 122-");
      typeInto(phone(), "4567");
      expect(phone().value).toBe("(423) 122-4567");
    });

    it("formats a paste with a +1 country code and ignores extra digits", () => {
      render(<BookingWidget product={makeProduct()} paypalClientId={TEST_CLIENT_ID} />);

      fireEvent.change(phone(), { target: { value: "+1 (423) 122-4567" } });
      expect(phone().value).toBe("(423) 122-4567");
      fireEvent.change(phone(), { target: { value: "(423) 122-45678" } });
      expect(phone().value).toBe("(423) 122-4567");
    });

    it("lets backspace move past the space and dash separators", () => {
      render(<BookingWidget product={makeProduct()} paypalClientId={TEST_CLIENT_ID} />);

      fireEvent.change(phone(), { target: { value: "423122" } });
      expect(phone().value).toBe("(423) 122-");
      fireEvent.change(phone(), { target: { value: "(423) 122" } });
      expect(phone().value).toBe("(423) 12");

      fireEvent.change(phone(), { target: { value: "423" } });
      expect(phone().value).toBe("(423) ");
      fireEvent.change(phone(), { target: { value: "(423)" } });
      expect(phone().value).toBe("(42");
    });

    it("has the phone keypad and autofill attributes", () => {
      render(<BookingWidget product={makeProduct()} paypalClientId={TEST_CLIENT_ID} />);

      expect(phone()).toHaveAttribute("type", "tel");
      expect(phone()).toHaveAttribute("inputmode", "tel");
      expect(phone()).toHaveAttribute("autocomplete", "tel");
      expect(phone()).toHaveAttribute("placeholder", "(555) 010-0100");
    });

    it("keeps payment disabled at 9 digits and enables it at 10", () => {
      render(<BookingWidget product={makeProduct()} paypalClientId={TEST_CLIENT_ID} />);

      pickToday();
      fillCustomer();
      fireEvent.change(phone(), { target: { value: "423122456" } });
      expect(phone().value).toBe("(423) 122-456");
      expect(screen.queryByTestId("paypal-provider")).not.toBeInTheDocument();

      fireEvent.change(phone(), { target: { value: "4231224567" } });
      expect(phone().value).toBe("(423) 122-4567");
      expect(screen.getByTestId("paypal-provider")).toBeInTheDocument();
    });

    it("announces an inline error via aria-describedby until the number is complete", () => {
      render(<BookingWidget product={makeProduct()} paypalClientId={TEST_CLIENT_ID} />);

      // Empty field: no error yet.
      expect(phone()).not.toHaveAttribute("aria-invalid");
      expect(phone()).not.toHaveAttribute("aria-describedby");

      fireEvent.change(phone(), { target: { value: "42312" } });
      expect(phone()).toHaveAttribute("aria-invalid", "true");
      expect(phone()).toHaveAccessibleDescription("Enter a 10-digit US phone number.");

      fireEvent.change(phone(), { target: { value: "4231224567" } });
      expect(phone()).not.toHaveAttribute("aria-invalid");
      expect(phone()).not.toHaveAttribute("aria-describedby");
      expect(screen.queryByText("Enter a 10-digit US phone number.")).not.toBeInTheDocument();
    });
  });

  it("does not import the server-only env module (server-only boundary, Issue #29)", () => {
    const source = readFileSync(
      path.join(__dirname, "BookingWidget.tsx"),
      "utf-8",
    );
    expect(source).not.toMatch(/@\/lib\/env/);
  });

  describe("availability (Issue #32)", () => {
    // A full BCC (America/New_York, EST) day: Tuesday Jan 20, 2026.
    const JAN_20 = {
      startISO: "2026-01-20T05:00:00.000Z",
      endISO: "2026-01-21T05:00:00.000Z",
      quantity: 1,
      status: "confirmed",
    };

    it("requests the booking window for this product and shows a loading note", async () => {
      const fetchMock = mockAvailability({ totalStock: 1, reservations: [] });
      render(<BookingWidget product={makeProduct()} paypalClientId={TEST_CLIENT_ID} />);

      expect(screen.getByText("Checking availability…")).toBeInTheDocument();
      await screen.findByText(/Struck-through dates are booked/);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const url = new URL(String(fetchMock.mock.calls[0][0]), "http://localhost");
      expect(url.pathname).toBe("/api/availability");
      expect(url.searchParams.get("slug")).toBe("party-room");
      // Start of Jan 15 in New York (EST) through the end of the 365-day window.
      expect(url.searchParams.get("from")).toBe("2026-01-15T05:00:00.000Z");
      expect(url.searchParams.get("to")).toBe("2027-01-16T05:00:00.000Z");
    });

    it("disables a booked date for a full-day item and labels it as booked", async () => {
      mockAvailability({ totalStock: 1, reservations: [JAN_20] });
      render(<BookingWidget product={makeProduct()} paypalClientId={TEST_CLIENT_ID} />);

      const booked = await screen.findByRole("button", {
        name: /January 20th, 2026, booked/,
      });
      expect(booked).toBeDisabled();
      expect(booked.closest("td")?.className).toMatch(/line-through/);
      expect(dayButton(/January 19th, 2026$/)).toBeEnabled();
      expect(dayButton(/January 21st, 2026$/)).toBeEnabled();
      expect(screen.getByText(/Struck-through dates are booked/)).toBeInTheDocument();
    });

    it("rejects a range that spans a booked date", async () => {
      mockAvailability({ totalStock: 1, reservations: [JAN_20] });
      render(<BookingWidget product={makeProduct()} paypalClientId={TEST_CLIENT_ID} />);
      await screen.findByRole("button", { name: /January 20th, 2026, booked/ });

      fireEvent.click(dayButton(/January 19th, 2026$/));
      fireEvent.click(dayButton(/January 21st, 2026$/));

      // The click starts a new single-day selection; the price is for 1 day,
      // not a 3-day range across the booked date.
      expect(screen.getByText(/1 day ×/)).toBeInTheDocument();
      expect(dayButton(/January 21st, 2026, selected/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /January 19th, 2026, selected/ })).toBeNull();
    });

    it("shows a fungible date as booked only when no unit is left", async () => {
      const at = (quantity: number) => ({ ...JAN_20, quantity });
      mockAvailability({ totalStock: 5, reservations: [at(2), at(2)] });
      const { unmount } = render(
        <BookingWidget
          product={makeProduct({ type: "fungible", totalStock: 5 })}
          paypalClientId={TEST_CLIENT_ID}
        />,
      );
      await screen.findByText(/Struck-through dates are booked/);
      expect(dayButton(/January 20th, 2026$/)).toBeEnabled();
      unmount();

      mockAvailability({ totalStock: 5, reservations: [at(2), at(3)] });
      render(
        <BookingWidget
          product={makeProduct({ type: "fungible", totalStock: 5 })}
          paypalClientId={TEST_CLIENT_ID}
        />,
      );
      expect(
        await screen.findByRole("button", { name: /January 20th, 2026, booked/ }),
      ).toBeDisabled();
    });

    it("marks a booked start hour unavailable for an hourly item and updates with duration", async () => {
      // 14:00–16:00 EST on Jan 20.
      mockAvailability({
        totalStock: 1,
        reservations: [
          {
            startISO: "2026-01-20T19:00:00.000Z",
            endISO: "2026-01-20T21:00:00.000Z",
            quantity: 1,
            status: "confirmed",
          },
        ],
      });
      render(
        <BookingWidget
          product={makeHourlyProduct({ bufferMinutes: 30 })}
          paypalClientId={TEST_CLIENT_ID}
        />,
      );
      await screen.findByText(/marked \(booked\)/);
      fireEvent.click(dayButton(/January 20th, 2026$/));
      fireEvent.change(screen.getByLabelText("Duration (hours)"), { target: { value: "1" } });

      const option = (name: RegExp) => screen.getByRole("option", { name }) as HTMLOptionElement;
      // 1h: 14 and 15 overlap; 13 and 16 are within the 30-minute buffer.
      expect(option(/^2:00 PM \(booked\)$/).disabled).toBe(true);
      expect(option(/^1:00 PM \(booked\)$/).disabled).toBe(true);
      expect(option(/^4:00 PM \(booked\)$/).disabled).toBe(true);
      expect(option(/^12:00 PM$/).disabled).toBe(false);
      expect(option(/^5:00 PM$/).disabled).toBe(false);

      // Choose 12:00 PM for 1 hour, then lengthen to 2 hours: 12–14 now hits
      // the buffer, so 12:00 PM becomes booked and the selection is cleared.
      const startHour = screen.getByLabelText("Start hour") as HTMLSelectElement;
      fireEvent.change(startHour, { target: { value: "12" } });
      expect(startHour.value).toBe("12");
      fireEvent.change(screen.getByLabelText("Duration (hours)"), { target: { value: "2" } });
      expect(option(/^12:00 PM \(booked\)$/).disabled).toBe(true);
      expect(startHour.value).toBe("");
      expect(option(/^11:00 AM$/).disabled).toBe(false);
    });

    it("still renders a usable widget when the availability request fails", async () => {
      mockAvailability({ totalStock: 0, reservations: [] }, 502);
      render(<BookingWidget product={makeProduct()} paypalClientId={TEST_CLIENT_ID} />);

      expect(
        await screen.findByText(/Couldn.t load booked dates\. We.ll confirm availability at checkout\./),
      ).toBeInTheDocument();
      pickToday();
      fillCustomer();
      expect(screen.getByTestId("paypal-provider")).toBeInTheDocument();
    });

    it("still works when fetch itself rejects (network error)", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new TypeError("network down");
        }),
      );
      render(<BookingWidget product={makeProduct()} paypalClientId={TEST_CLIENT_ID} />);
      await waitFor(() => expect(screen.getByText(/Couldn.t load booked dates/)).toBeInTheDocument());
      expect(dayButton(/January 20th, 2026$/)).toBeEnabled();
    });
  });
});
