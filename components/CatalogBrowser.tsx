"use client";

import { Suspense, useMemo } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import { ProductCard } from "@/components/ProductCard";
import type { Product, ProductCategory } from "@/lib/products/types";

/** Query parameter on the home page that holds the selected category slug. */
const PARAM = "category";

type CatalogProps = {
  products: Product[];
  categories: ProductCategory[];
};

export function CatalogBrowser({
  initialCategory = null,
  ...props
}: CatalogProps & {
  /** The `category` param as read on the server, shown until the URL can be read here. */
  initialCategory?: string | null;
}) {
  // useSearchParams needs a Suspense boundary. The fallback renders the server's
  // selection rather than a placeholder, so it never flashes "All".
  return (
    <Suspense fallback={<CatalogView {...props} requested={initialCategory} />}>
      <UrlCatalog {...props} />
    </Suspense>
  );
}

/**
 * Keeps the selection in the URL, which is the only source of truth, so refresh,
 * bookmarks and Back/Forward always agree with the pills.
 */
function UrlCatalog(props: CatalogProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  function select(slug: string | null) {
    const params = new URLSearchParams(searchParams.toString());
    if (slug === null) params.delete(PARAM);
    else params.set(PARAM, slug);

    const query = params.toString();
    // Don't stack a duplicate history entry when nothing changes.
    if (query === searchParams.toString()) return;

    // The native History API, which Next syncs with useSearchParams, filters
    // instantly and keeps the scroll position. router.push would refetch this
    // force-dynamic page from the server just to filter data already loaded.
    window.history.pushState(null, "", query ? `${pathname}?${query}` : pathname);
  }

  return <CatalogView {...props} requested={searchParams.get(PARAM)} onSelect={select} />;
}

function CatalogView({
  products,
  categories,
  requested,
  onSelect,
}: CatalogProps & {
  requested: string | null;
  onSelect?: (slug: string | null) => void;
}) {
  // Only show categories that have at least one product.
  const activeCategories = useMemo(() => {
    const used = new Set<string>();
    for (const product of products) {
      for (const category of product.categories) used.add(category.slug);
    }
    return categories.filter((c) => used.has(c.slug));
  }, [products, categories]);

  // `null` means "All", so no category slug (not even "all") can collide with it.
  // Unknown and empty categories also resolve to "All".
  const selected = activeCategories.some((c) => c.slug === requested) ? requested : null;

  const visible = useMemo(() => {
    if (selected === null) return products;
    return products.filter((p) => p.categories.some((c) => c.slug === selected));
  }, [products, selected]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <FilterPill
          label="All"
          active={selected === null}
          onClick={() => onSelect?.(null)}
        />
        {activeCategories.map((category) => (
          <FilterPill
            key={category.slug}
            label={category.name}
            active={selected === category.slug}
            onClick={() => onSelect?.(category.slug)}
          />
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {visible.map((product) => (
          <ProductCard key={product.slug} product={product} />
        ))}
      </div>
    </div>
  );
}

function FilterPill({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex items-center rounded-full px-4 py-1.5 text-sm font-medium transition-colors",
        active
          ? "bg-primary text-primary-foreground"
          : "bg-muted text-muted-foreground hover:bg-muted/80",
      )}
    >
      {label}
    </button>
  );
}
