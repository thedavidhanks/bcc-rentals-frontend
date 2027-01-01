import "server-only";
import { env } from "@/lib/env";

/**
 * True when emails must be marked as tests. Keyed on PayPal rather than NODE_ENV:
 * staging runs a production build but takes sandbox payments, so no real money
 * was captured and the booking cannot be a real reservation.
 */
export function isTestEnvironment(): boolean {
  return env.PAYPAL_ENV === "sandbox";
}
