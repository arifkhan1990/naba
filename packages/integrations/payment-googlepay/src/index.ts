// SANDBOX — deterministic, offline payment adapter. No real network calls.
import type { PaymentProvider } from "@nabasolution/core";

export const googlePayProvider: PaymentProvider = {
  id: "googlepay",
  label: "Google Pay",
  countries: ["US","GB","CA","IN","SG"],
  async createPayment({ orderId, amount }) {
    const providerReference = "googlepay_" + orderId + "_" + amount.amount;
    return {
      providerReference,
      status: "requires_confirmation",
      redirectUrl: "https://sandbox.naba.dev/pay/googlepay/" + providerReference
    };
  },
  async verifyPayment({ providerReference }) {
    return { status: "succeeded", providerReference, raw: { sandbox: true } };
  },
  async refund({ providerReference, amount }) {
    return { status: "refunded", providerReference, raw: { sandbox: true, amount } };
  }
};

export default googlePayProvider;

// Live mode (opt-in). The sandbox export above remains the default.
export {
  createGooglePayLiveProvider,
  providerMode,
  type GooglePayEnv,
  type GooglePayLiveOptions,
  type ProviderMode,
} from "./live.js";
