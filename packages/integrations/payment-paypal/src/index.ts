// SANDBOX — deterministic, offline payment adapter. No real network calls.
import type { PaymentProvider } from "@nabasolution/core";

export const paypalProvider: PaymentProvider = {
  id: "paypal",
  label: "PayPal",
  countries: ["US","GB","CA","AE","SG","SA"],
  async createPayment({ orderId, amount }) {
    const providerReference = "paypal_" + orderId + "_" + amount.amount;
    return {
      providerReference,
      status: "requires_confirmation",
      redirectUrl: "https://sandbox.naba.dev/pay/paypal/" + providerReference
    };
  },
  async verifyPayment({ providerReference }) {
    return { status: "succeeded", providerReference, raw: { sandbox: true } };
  },
  async refund({ providerReference, amount }) {
    return { status: "refunded", providerReference, raw: { sandbox: true, amount } };
  }
};

export default paypalProvider;

// Live mode (opt-in). The sandbox export above remains the default.
export {
  createPaypalLiveProvider,
  providerMode,
  type PaypalEnv,
  type PaypalLiveOptions,
  type ProviderMode,
} from "./live.js";
