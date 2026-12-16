import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Order } from "@/lib/orders/store";
import type { Product } from "@/lib/products/types";

const getOrder = vi.fn();
const getProduct = vi.fn();
vi.mock("@/lib/orders/store", () => ({ getOrder: (id: string) => getOrder(id) }));
vi.mock("@/lib/products/repository", () => ({ getProduct: (slug: string) => getProduct(slug) }));

import ConfirmationPage from "./page";

const order: Order = {
  id: "00000000-0000-4000-8000-000000000001",
  status: "confirmed",
  productSlug: "pavilion",
  // 9:00 PM - 11:00 PM EDT on Fri, Jul 3 (UTC: 01:00 - 03:00 on Sat, Jul 4)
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

async function renderPage() {
  const ui = await ConfirmationPage({ params: Promise.resolve({ orderId: order.id }) });
  return render(ui);
}

beforeEach(() => {
  getOrder.mockReset();
  getProduct.mockReset();
});

describe("ConfirmationPage", () => {
  it("renders the confirmed hourly window in Eastern time, labelled", async () => {
    getOrder.mockResolvedValue(order);
    getProduct.mockResolvedValue({ slug: "pavilion", name: "Pavilion", unit: "hourly" } as Product);
    await renderPage();

    expect(screen.getByText("Reservation confirmed")).toBeInTheDocument();
    expect(
      screen.getByText("Fri, Jul 3, 2026 at 9:00 PM Eastern Daylight Time"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Fri, Jul 3, 2026 at 11:00 PM Eastern Daylight Time"),
    ).toBeInTheDocument();
    expect(screen.getByText("Until")).toBeInTheDocument();
    expect(screen.queryByText(/Jul 4/)).not.toBeInTheDocument();
    expect(screen.queryByText(/1:00 AM/)).not.toBeInTheDocument();
  });

  it("renders a full-day rental as Eastern dates, not the day before or after", async () => {
    getOrder.mockResolvedValue({
      ...order,
      startISO: "2026-07-03T04:00:00.000Z",
      endISO: "2026-07-05T04:00:00.000Z",
    });
    getProduct.mockResolvedValue({ slug: "pavilion", name: "Pavilion", unit: "full-day" } as Product);
    await renderPage();

    expect(screen.getByText("Fri, Jul 3, 2026")).toBeInTheDocument();
    expect(screen.getByText("Through")).toBeInTheDocument();
    expect(screen.getByText("Sat, Jul 4, 2026")).toBeInTheDocument();
    expect(screen.queryByText(/Jul 2|Jul 5/)).not.toBeInTheDocument();
  });

  it("falls back to inferring the unit when the product is gone", async () => {
    getOrder.mockResolvedValue(order);
    getProduct.mockResolvedValue(null);
    await renderPage();
    expect(
      screen.getByText("Fri, Jul 3, 2026 at 9:00 PM Eastern Daylight Time"),
    ).toBeInTheDocument();
  });
});
