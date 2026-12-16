import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { fireEvent, render, screen } from "@testing-library/react";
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

describe("BookingWidget", () => {
  beforeEach(() => {
    vi.setSystemTime(new Date("2026-01-15T12:00:00"));
  });

  afterEach(() => {
    vi.useRealTimers();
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

  it("does not import the server-only env module (server-only boundary, Issue #29)", () => {
    const source = readFileSync(
      path.join(__dirname, "BookingWidget.tsx"),
      "utf-8",
    );
    expect(source).not.toMatch(/@\/lib\/env/);
  });
});
