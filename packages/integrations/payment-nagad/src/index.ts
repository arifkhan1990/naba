// SANDBOX — deterministic, offline payment adapter. No real network calls.
import type { PaymentProvider } from "@nabasolution/core";

export const nagadProvider: PaymentProvider = {
  id: "nagad",
  label: "Nagad",
  countries: ["BD"],
  async createPayment({ orderId, amount }) {
    const providerReference = "nagad_" + orderId + "_" + amount.amount;
    return {
      providerReference,
      status: "requires_confirmation",
      redirectUrl: "https://sandbox.naba.dev/pay/nagad/" + providerReference
    };
  },
  async verifyPayment({ providerReference }) {
    return { status: "succeeded", providerReference, raw: { sandbox: true } };
  },
  async refund({ providerReference, amount }) {
    return { status: "refunded", providerReference, raw: { sandbox: true, amount } };
  }
};

export default nagadProvider;

// Live mode (opt-in). The sandbox export above remains the default.
export {
  createNagadLiveProvider,
  providerMode,
  type NagadEnv,
  type NagadLiveOptions,
  type ProviderMode,
} from "./live.js";
