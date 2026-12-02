// SANDBOX — deterministic, offline payment adapter. No real network calls.
import type { PaymentProvider } from "@nabasolution/core";

export const bkashProvider: PaymentProvider = {
  id: "bkash",
  label: "bKash",
  countries: ["BD"],
  async createPayment({ orderId, amount }) {
    const providerReference = "bkash_" + orderId + "_" + amount.amount;
    return {
      providerReference,
      status: "requires_confirmation",
      redirectUrl: "https://sandbox.naba.dev/pay/bkash/" + providerReference
    };
  },
  async verifyPayment({ providerReference }) {
    return { status: "succeeded", providerReference, raw: { sandbox: true } };
  },
  async refund({ providerReference, amount }) {
    return { status: "refunded", providerReference, raw: { sandbox: true, amount } };
  }
};

export default bkashProvider;

// Live mode (opt-in). The sandbox export above remains the default.
export {
  createBkashLiveProvider,
  providerMode,
  type BkashEnv,
  type BkashLiveOptions,
  type ProviderMode,
} from "./live.js";
