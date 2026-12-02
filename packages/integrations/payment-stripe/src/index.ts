// SANDBOX — deterministic, offline payment adapter. No real network calls.
import type { PaymentProvider } from "@nabasolution/core";

export const stripeProvider: PaymentProvider = {
  id: "stripe",
  label: "Stripe",
  countries: ["US","GB","CA","AE","SG","IN"],
  async createPayment({ orderId, amount }) {
    const providerReference = "stripe_" + orderId + "_" + amount.amount;
    return {
      providerReference,
      status: "requires_confirmation",
      redirectUrl: "https://sandbox.naba.dev/pay/stripe/" + providerReference
    };
  },
  async verifyPayment({ providerReference }) {
    return { status: "succeeded", providerReference, raw: { sandbox: true } };
  },
  async refund({ providerReference, amount }) {
    return { status: "refunded", providerReference, raw: { sandbox: true, amount } };
  }
};

export default stripeProvider;

// Live mode (opt-in). The sandbox export above remains the default.
export {
  createStripeLiveProvider,
  providerMode,
  type ProviderMode,
  type StripeEnv,
  type StripeLiveOptions,
} from "./live.js";
