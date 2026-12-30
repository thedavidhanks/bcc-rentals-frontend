import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { CatalogBrowser } from "@/components/CatalogBrowser";
import type { Product, ProductCategory } from "@/lib/products/types";

// Stand-in for Next's router: like Next, useSearchParams here follows both
// window.history.pushState and popstate (Back/Forward).
const navigation = vi.hoisted(() => ({ suspend: false }));

vi.mock("next/navigation", async () => {
  const { useMemo, useSyncExternalStore } = await import("react");
  const listeners = new Set<() => void>();
  const notifyAll = () => listeners.forEach((notify) => notify());
  const pushState = window.history.pushState.bind(window.history);
  window.history.pushState = (...args) => {
    pushState(...args);
    notifyAll();
  };
  window.addEventListener("popstate", notifyAll);

  return {
    usePathname: () => window.location.pathname,
    useSearchParams: () => {
      if (navigation.suspend) throw new Promise(() => {});
      const search = useSyncExternalStore(
        (notify) => {
          listeners.add(notify);
          return () => listeners.delete(notify);
        },
        () => window.location.search,
      );
      return useMemo(() => new URLSearchParams(search), [search]);
    },
  };
});

function visit(url: string) {
  window.history.replaceState(null, "", url);
}

function currentUrl() {
  return window.location.pathname + window.location.search;
}

async function traverse(direction: "back" | "forward") {
  await act(async () => {
    const popped = new Promise((resolve) =>
      window.addEventListener("popstate", resolve, { once: true }),
    );
    window.history[direction]();
    await popped;
  });
}

beforeEach(() => {
  navigation.suspend = false;
  visit("/");
});

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    slug: "tent",
    name: "Tent",
    type: "unique",
    totalStock: 1,
    shortDescription: "A tent",
    longDescription: "A big tent",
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

const ROOM: ProductCategory = { slug: "room", name: "Room" };
const EVENT: ProductCategory = { slug: "event-add-on", name: "Event add-on" };
const ACCESSORY: ProductCategory = { slug: "accessory", name: "Accessory" };
const TOOL: ProductCategory = { slug: "tool", name: "Tool" };

// A representative catalog: a room, a tool, and a multi-category product (tent)
// that belongs to both Event add-on and Accessory.
const partyRoom = makeProduct({ slug: "party-room", name: "Party Room", categories: [ROOM] });
const powerDrill = makeProduct({ slug: "power-drill", name: "Power Drill", categories: [TOOL] });
const tent = makeProduct({ slug: "tent", name: "Tent", categories: [EVENT, ACCESSORY] });

const products = [partyRoom, powerDrill, tent];
// Include a category (Decor) that no product uses, to prove it gets no pill.
const categories: ProductCategory[] = [
  ROOM,
  TOOL,
  EVENT,
  ACCESSORY,
  { slug: "decor", name: "Decor" },
];

function pill(name: string) {
  return screen.getByRole("button", { name });
}

describe("CatalogBrowser", () => {
  it("shows every product by default under the 'All' pill", () => {
    render(<CatalogBrowser products={products} categories={categories} />);

    expect(screen.getByText("Party Room")).toBeInTheDocument();
    expect(screen.getByText("Power Drill")).toBeInTheDocument();
    expect(screen.getByText("Tent")).toBeInTheDocument();
    expect(pill("All")).toHaveAttribute("aria-pressed", "true");
  });

  it("renders a pill only for categories that have at least one product", () => {
    render(<CatalogBrowser products={products} categories={categories} />);

    expect(pill("All")).toBeInTheDocument();
    expect(pill("Room")).toBeInTheDocument();
    expect(pill("Tool")).toBeInTheDocument();
    expect(pill("Event add-on")).toBeInTheDocument();
    expect(pill("Accessory")).toBeInTheDocument();
    // No product is in "Decor", so no pill for it.
    expect(screen.queryByRole("button", { name: "Decor" })).not.toBeInTheDocument();
  });

  it("filters to only products in the selected category", () => {
    render(<CatalogBrowser products={products} categories={categories} />);

    fireEvent.click(pill("Room"));

    expect(screen.getByText("Party Room")).toBeInTheDocument();
    expect(screen.queryByText("Power Drill")).not.toBeInTheDocument();
    expect(screen.queryByText("Tent")).not.toBeInTheDocument();
    expect(pill("Room")).toHaveAttribute("aria-pressed", "true");
    expect(pill("All")).toHaveAttribute("aria-pressed", "false");
  });

  it("shows a multi-category product under each of its categories", () => {
    render(<CatalogBrowser products={products} categories={categories} />);

    fireEvent.click(pill("Event add-on"));
    expect(screen.getByText("Tent")).toBeInTheDocument();
    expect(screen.queryByText("Party Room")).not.toBeInTheDocument();

    fireEvent.click(pill("Accessory"));
    expect(screen.getByText("Tent")).toBeInTheDocument();
    expect(screen.queryByText("Power Drill")).not.toBeInTheDocument();
  });

  it("resets to the full catalog when 'All' is clicked again", () => {
    render(<CatalogBrowser products={products} categories={categories} />);

    fireEvent.click(pill("Tool"));
    expect(screen.queryByText("Party Room")).not.toBeInTheDocument();

    fireEvent.click(pill("All"));
    expect(screen.getByText("Party Room")).toBeInTheDocument();
    expect(screen.getByText("Power Drill")).toBeInTheDocument();
    expect(screen.getByText("Tent")).toBeInTheDocument();
    expect(pill("All")).toHaveAttribute("aria-pressed", "true");
  });
});

describe("CatalogBrowser URL state", () => {
  function renderCatalog(cats = categories, items = products) {
    return render(<CatalogBrowser products={items} categories={cats} />);
  }

  it("writes ?category=<slug> when a pill is clicked", () => {
    renderCatalog();

    fireEvent.click(pill("Event add-on"));

    expect(currentUrl()).toBe("/?category=event-add-on");
  });

  it("returns to exactly '/' when 'All' is clicked", () => {
    visit("/?category=room");
    renderCatalog();

    fireEvent.click(pill("All"));

    expect(currentUrl()).toBe("/");
    expect(screen.getByText("Power Drill")).toBeInTheDocument();
  });

  it("leaves other query parameters as they are", () => {
    visit("/?utm_source=flyer");
    renderCatalog();

    fireEvent.click(pill("Room"));
    expect(currentUrl()).toBe("/?utm_source=flyer&category=room");

    fireEvent.click(pill("All"));
    expect(currentUrl()).toBe("/?utm_source=flyer");
  });

  it("URL-encodes the slug and reads it back", () => {
    const odd: ProductCategory = { slug: "tables & chairs", name: "Tables" };
    renderCatalog([odd], [makeProduct({ name: "Table", categories: [odd] })]);

    fireEvent.click(pill("Tables"));

    expect(currentUrl()).toBe("/?category=tables+%26+chairs");
    expect(pill("Tables")).toHaveAttribute("aria-pressed", "true");
  });

  it("selects the category named in the URL and filters the grid", () => {
    visit("/?category=room");
    renderCatalog();

    expect(pill("Room")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Party Room")).toBeInTheDocument();
    expect(screen.queryByText("Power Drill")).not.toBeInTheDocument();
  });

  it.each(["nope", "decor", ""])("falls back to 'All' for ?category=%s", (slug) => {
    visit(`/?category=${slug}`);
    renderCatalog();

    expect(pill("All")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Party Room")).toBeInTheDocument();
    expect(screen.getByText("Power Drill")).toBeInTheDocument();
  });

  it("treats a category whose slug is 'all' as its own filter", () => {
    const all: ProductCategory = { slug: "all", name: "All-terrain" };
    renderCatalog(
      [all, ROOM],
      [partyRoom, makeProduct({ slug: "atv", name: "ATV", categories: [all] })],
    );

    fireEvent.click(pill("All-terrain"));

    expect(currentUrl()).toBe("/?category=all");
    expect(pill("All")).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText("Party Room")).not.toBeInTheDocument();
  });

  it("keeps the pill and grid in step with Back and Forward", async () => {
    renderCatalog();
    fireEvent.click(pill("Room"));
    fireEvent.click(pill("Tool"));

    await traverse("back");
    expect(currentUrl()).toBe("/?category=room");
    expect(pill("Room")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Power Drill")).not.toBeInTheDocument();

    await traverse("forward");
    expect(pill("Tool")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Power Drill")).toBeInTheDocument();
  });

  it("does not add a history entry when the selected pill is clicked again", () => {
    renderCatalog();
    fireEvent.click(pill("Room"));
    const length = window.history.length;

    fireEvent.click(pill("Room"));

    expect(window.history.length).toBe(length);
  });

  it("shows the server-provided category while the URL is not yet readable", () => {
    navigation.suspend = true;
    render(
      <CatalogBrowser products={products} categories={categories} initialCategory="room" />,
    );

    expect(pill("Room")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Power Drill")).not.toBeInTheDocument();
  });
});
