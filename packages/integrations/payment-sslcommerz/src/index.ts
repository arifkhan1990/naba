// SANDBOX — deterministic, offline payment adapter. No real network calls.
import type { PaymentProvider } from "@nabasolution/core";

export const sslcommerzProvider: PaymentProvider = {
  id: "sslcommerz",
  label: "SSLCommerz",
  countries: ["BD"],
  async createPayment({ orderId, amount }) {
    const providerReference = "sslcommerz_" + orderId + "_" + amount.amount;
    return {
      providerReference,
      status: "requires_confirmation",
      redirectUrl: "https://sandbox.naba.dev/pay/sslcommerz/" + providerReference
    };
  },
  async verifyPayment({ providerReference }) {
    return { status: "succeeded", providerReference, raw: { sandbox: true } };
  },
  async refund({ providerReference, amount }) {
    return { status: "refunded", providerReference, raw: { sandbox: true, amount } };
  }
};

export default sslcommerzProvider;

// Live mode (opt-in). The sandbox export above remains the default.
export {
  createSslcommerzLiveProvider,
  providerMode,
  type ProviderMode,
  type SslcommerzEnv,
  type SslcommerzLiveOptions,
} from "./live.js";
