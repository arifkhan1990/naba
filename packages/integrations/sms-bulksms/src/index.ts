// SANDBOX — deterministic, offline SMS adapter. Messages are queued, never sent.
import { createHash } from "node:crypto";
import type { SmsProvider } from "@nabasolution/core";

export const bulksmsProvider: SmsProvider = {
  id: "bulksms",
  label: "BulkSMS",
  countries: ["BD"],
  async send({ to, message }) {
    const digest = createHash("sha256").update(to + "|" + message).digest("hex").slice(0, 12);
    return { messageId: "bulksms_" + digest, status: "queued" };
  }
};

export default bulksmsProvider;

// Live mode (opt-in). The sandbox export above remains the default.
export {
  createBulksmsLiveProvider,
  providerMode,
  type BulksmsEnv,
  type BulksmsLiveOptions,
  type ProviderMode,
} from "./live.js";
