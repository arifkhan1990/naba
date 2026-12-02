// SANDBOX — deterministic, offline SMS adapter. Messages are queued, never sent.
import { createHash } from "node:crypto";
import type { SmsProvider } from "@nabasolution/core";

export const twilioProvider: SmsProvider = {
  id: "twilio",
  label: "Twilio",
  countries: ["US","GB","CA","AE","IN","SG","SA","AU"],
  async send({ to, message }) {
    const digest = createHash("sha256").update(to + "|" + message).digest("hex").slice(0, 12);
    return { messageId: "twilio_" + digest, status: "queued" };
  }
};

export default twilioProvider;

// Live mode (opt-in). The sandbox export above remains the default.
export {
  createTwilioLiveProvider,
  providerMode,
  type ProviderMode,
  type TwilioEnv,
  type TwilioLiveOptions,
} from "./live.js";
