// SANDBOX — deterministic, offline email adapter. Messages are queued, never sent.
import { createHash } from "node:crypto";
import type { EmailProvider } from "@nabasolution/core";

export const resendProvider: EmailProvider = {
  id: "resend",
  label: "Resend",
  countries: ["*"],
  async send({ to, subject, html }) {
    const digest = createHash("sha256").update(to + "|" + subject + "|" + html).digest("hex").slice(0, 12);
    return { messageId: "resend_" + digest, status: "queued" };
  }
};

export default resendProvider;

// Live mode (opt-in). The sandbox export above remains the default.
export {
  createResendLiveProvider,
  providerMode,
  type ProviderMode,
  type ResendEnv,
  type ResendLiveOptions,
} from "./live.js";
