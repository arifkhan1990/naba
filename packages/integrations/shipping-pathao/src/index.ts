// SANDBOX — deterministic, offline shipping adapter. No real network calls.
import { money, type ShippingProvider } from "@nabasolution/core";

export const pathaoProvider: ShippingProvider = {
  id: "pathao",
  label: "Pathao",
  countries: ["BD"],
  async quote({ subtotal }) {
    return {
      amount: money(7000, subtotal.currency),
      etaDays: 3,
      service: "Pathao Express"
    };
  },
  async createShipment({ orderId }) {
    return { trackingId: "pathao_" + orderId, status: "created" };
  },
  async track(trackingId) {
    return { trackingId, status: trackingId.includes("delivered") ? "delivered" : "in_transit" };
  }
};

export default pathaoProvider;

// Live mode (opt-in). The sandbox export above remains the default.
export {
  createPathaoLiveProvider,
  providerMode,
  type PathaoEnv,
  type PathaoLiveOptions,
  type ProviderMode,
} from "./live.js";
