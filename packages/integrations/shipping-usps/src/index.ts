// SANDBOX — deterministic, offline shipping adapter. No real network calls.
import { money, type ShippingProvider } from "@nabasolution/core";

export const uspsProvider: ShippingProvider = {
  id: "usps",
  label: "USPS",
  countries: ["US"],
  async quote({ subtotal }) {
    return {
      amount: money(599, subtotal.currency),
      etaDays: 4,
      service: "USPS Ground Advantage"
    };
  },
  async createShipment({ orderId }) {
    return { trackingId: "usps_" + orderId, status: "created" };
  },
  async track(trackingId) {
    return { trackingId, status: trackingId.includes("delivered") ? "delivered" : "in_transit" };
  }
};

export default uspsProvider;

// Live mode (opt-in). The sandbox export above remains the default.
export {
  createUspsLiveProvider,
  providerMode,
  type ProviderMode,
  type UspsEnv,
  type UspsLiveOptions,
} from "./live.js";
