// SANDBOX — deterministic, offline shipping adapter. No real network calls.
import { money, type ShippingProvider } from "@nabasolution/core";

export const steadfastProvider: ShippingProvider = {
  id: "steadfast",
  label: "Steadfast",
  countries: ["BD"],
  async quote({ subtotal }) {
    return {
      amount: money(6000, subtotal.currency),
      etaDays: 2,
      service: "Steadfast Delivery"
    };
  },
  async createShipment({ orderId }) {
    return { trackingId: "steadfast_" + orderId, status: "created" };
  },
  async track(trackingId) {
    return { trackingId, status: trackingId.includes("delivered") ? "delivered" : "in_transit" };
  }
};

export default steadfastProvider;

// Live mode (opt-in). The sandbox export above remains the default.
export {
  createSteadfastLiveProvider,
  providerMode,
  type ProviderMode,
  type SteadfastEnv,
  type SteadfastLiveOptions,
} from "./live.js";
