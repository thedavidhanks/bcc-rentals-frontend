import { notFound } from "next/navigation";
import { env } from "@/lib/env";
import { getProduct } from "@/lib/products/repository";
import { formatCents } from "@/lib/products/pricing";
import { BookingWidget } from "./BookingWidget";

export const dynamic = "force-dynamic";

export default async function ProductPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const product = await getProduct(slug);
  if (!product) notFound();

  return (
    <div className="grid gap-8 md:grid-cols-2">
      <section className="space-y-4">
        <h1 className="text-3xl font-bold tracking-tight">{product.name}</h1>
        <p className="text-muted-foreground">{product.longDescription}</p>
        <div className="text-lg font-semibold">
          {formatCents(product.pricing.cents)}{" "}
          <span className="text-sm font-normal text-muted-foreground">
            / {product.unit === "full-day" ? "day" : "hour"}
          </span>
        </div>
        <ul className="space-y-1 text-sm">
          {product.highlights.map((h) => (
            <li key={h}>· {h}</li>
          ))}
        </ul>
      </section>
      {/* The PayPal client ID is public by design (it appears in the SDK URL).
          Reading it here at request time, not via a build-inlined NEXT_PUBLIC_*
          var, means the Docker build needs no env (Issue #29). */}
      <BookingWidget product={product} paypalClientId={env.PAYPAL_CLIENT_ID} />
    </div>
  );
}
