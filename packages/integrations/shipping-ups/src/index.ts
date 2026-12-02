// SANDBOX — deterministic, offline shipping adapter. No real network calls.
import { money, type ShippingProvider } from "@nabasolution/core";

export const upsProvider: ShippingProvider = {
  id: "ups",
  label: "UPS",
  countries: ["US","GB","CA","AE","IN","SG","SA"],
  async quote({ subtotal }) {
    return {
      amount: money(899, subtotal.currency),
      etaDays: 3,
      service: "UPS Ground"
    };
  },
  async createShipment({ orderId }) {
    return { trackingId: "ups_" + orderId, status: "created" };
  },
  async track(trackingId) {
    return { trackingId, status: trackingId.includes("delivered") ? "delivered" : "in_transit" };
  }
};

export default upsProvider;

// Live mode (opt-in). The sandbox export above remains the default.
export {
  createUpsLiveProvider,
  providerMode,
  type ProviderMode,
  type UpsEnv,
  type UpsLiveOptions,
} from "./live.js";
