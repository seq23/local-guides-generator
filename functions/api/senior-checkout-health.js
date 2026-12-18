// Checkout health for memphisseniorcarehomes.com. Logic: lib/senior/checkout_health.mjs.
// Answers 404 on every Pages project without the SENIOR_DB binding (same rule as the other senior routes).
import { handleCheckoutHealth } from "../../lib/senior/handlers.mjs";

export const onRequestGet = (context) => handleCheckoutHealth(context);
