import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock the Redis seam so no real Upstash client (or env boot validation) is
// exercised. A tiny in-memory map stands in for `redis.set`/`redis.get`.
// `vi.mock` factories are hoisted above imports, so the backing fns must be
// created via `vi.hoisted` rather than as plain top-level `const`s.
const { store, redisSet, redisGet } = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  return {
    store,
    redisSet: vi.fn(async (k: string, v: unknown) => {
      store.set(k, v);
      return "OK";
    }),
    redisGet: vi.fn(async (k: string) => store.get(k) ?? null),
  };
});

vi.mock("@/lib/redis", () => ({
  redis: { set: redisSet, get: redisGet },
}));

import { createPendingOrder, customerSchema, getOrder } from "./store";

const baseInput = {
  id: "00000000-0000-4000-8000-000000000001",
  productSlug: "pavilion",
  startISO: "2026-07-04T01:00:00Z",
  endISO: "2026-07-04T03:00:00Z",
  totalCents: 5000,
};

beforeEach(() => {
  store.clear();
  redisSet.mockClear();
  redisGet.mockClear();
});

describe("customerSchema (Issue #33)", () => {
  const customer = {
    firstName: "Jane",
    lastName: "Example",
    email: "jane@example.com",
  };

  it("accepts a formatted 10-digit phone", () => {
    const result = customerSchema.safeParse({ ...customer, phone: "(423) 122-4567" });
    expect(result.success).toBe(true);
  });

  it.each(["4231224567", "555-0100", "(423)122-4567", "abcdefghij"])(
    "rejects an unformatted or incomplete phone: %j",
    (phone) => {
      const result = customerSchema.safeParse({ ...customer, phone });
      expect(result.success).toBe(false);
    },
  );
});

describe("createPendingOrder / getOrder round trip", () => {
  it("stores and reads back a formatted phone", async () => {
    const customer = {
      firstName: "Jane",
      lastName: "Example",
      email: "jane@example.com",
      phone: "(423) 122-4567",
    };
    const created = await createPendingOrder({ ...baseInput, customer });
    const read = await getOrder(created.id);
    expect(read?.customer.phone).toBe("(423) 122-4567");
  });
});

describe("getOrder with a legacy unformatted phone (pre-Issue #33 orders)", () => {
  it("parses an order already in Redis with an unformatted phone instead of throwing", async () => {
    const legacyOrder = {
      id: baseInput.id,
      status: "pending" as const,
      productSlug: baseInput.productSlug,
      startISO: baseInput.startISO,
      endISO: baseInput.endISO,
      totalCents: baseInput.totalCents,
      customer: {
        firstName: "Jane",
        lastName: "Example",
        email: "jane@example.com",
        phone: "555-0100",
      },
      paymentProvider: null,
      paymentRef: null,
      reservationRef: null,
      createdAt: 0,
      updatedAt: 0,
    };
    store.set(`order:${baseInput.id}`, legacyOrder);

    const read = await getOrder(baseInput.id);

    expect(read?.customer.phone).toBe("555-0100");
  });
});
