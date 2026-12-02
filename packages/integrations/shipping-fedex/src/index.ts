// SANDBOX — deterministic, offline shipping adapter. No real network calls.
import { money, type ShippingProvider } from "@nabasolution/core";

export const fedexProvider: ShippingProvider = {
  id: "fedex",
  label: "FedEx",
  countries: ["US","GB","CA","AE","IN","SG","SA"],
  async quote({ subtotal }) {
    return {
      amount: money(999, subtotal.currency),
      etaDays: 2,
      service: "FedEx Express"
    };
  },
  async createShipment({ orderId }) {
    return { trackingId: "fedex_" + orderId, status: "created" };
  },
  async track(trackingId) {
    return { trackingId, status: trackingId.includes("delivered") ? "delivered" : "in_transit" };
  }
};

export default fedexProvider;

// Live mode (opt-in). The sandbox export above remains the default.
export {
  createFedexLiveProvider,
  providerMode,
  type FedexEnv,
  type FedexLiveOptions,
  type ProviderMode,
} from "./live.js";
