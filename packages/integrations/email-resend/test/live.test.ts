import test from "node:test";
import assert from "node:assert/strict";
import { NabaError } from "@nabasolution/core";
import provider, {
  createResendLiveProvider,
  providerMode,
  resendProvider,
  type ResendEnv,
  type ResendLiveOptions,
} from "../src/index.js";

const API_KEY = "re_secret_api_key_value";
const ENV: ResendEnv = {
  RESEND_API_KEY: API_KEY,
  RESEND_BASE_URL: "https://api.resend.example",
};
const OPTIONS: ResendLiveOptions = {
  apiKey: API_KEY,
  baseUrl: ENV.RESEND_BASE_URL,
  from: "orders@example.com",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("resend sandbox export stays the default", () => {
  assert.equal(provider, resendProvider);
  assert.equal(provider.id, "resend");
});

test("resend providerMode requires api key and base url", () => {
  assert.equal(providerMode({}), "sandbox");
  assert.equal(providerMode({ ...ENV, RESEND_API_KEY: "" }), "sandbox");
  assert.equal(providerMode(ENV), "live");
});

test("resend live send posts JSON with bearer auth", async () => {
  const fetchImpl: typeof fetch = async (input, init) => {
    assert.match(String(input), /\/emails$/);
    const headers = init?.headers as Record<string, string>;
    assert.equal(headers.authorization, `Bearer ${API_KEY}`);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    assert.equal(body.from, "orders@example.com");
    assert.deepEqual(body.to, ["buyer@example.com"]);
    assert.equal(body.subject, "Order shipped");
    return jsonResponse({ id: "email_1" });
  };

  const live = createResendLiveProvider({ ...OPTIONS, fetchImpl });
  const sent = await live.send({
    to: "buyer@example.com",
    subject: "Order shipped",
    html: "<p>On the way</p>",
  });
  assert.deepEqual(sent, { messageId: "email_1", status: "queued" });
});

test("resend live maps auth/HTTP/invalid responses without leaking the key", async () => {
  const auth = createResendLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("{}", { status: 401 }),
  });
  await assert.rejects(
    () => auth.send({ to: "buyer@example.com", subject: "x", html: "<p>x</p>" }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_AUTH_ERROR");
      assert.ok(!error.message.includes(API_KEY));
      return true;
    }
  );

  const failing = createResendLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response(JSON.stringify({ error: API_KEY }), { status: 500 }),
  });
  await assert.rejects(
    () => failing.send({ to: "buyer@example.com", subject: "x", html: "<p>x</p>" }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      assert.ok(!error.message.includes(API_KEY));
      return true;
    }
  );

  const invalid = createResendLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("<html>oops</html>", { status: 200 }),
  });
  await assert.rejects(
    () => invalid.send({ to: "buyer@example.com", subject: "x", html: "<p>x</p>" }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );
});
