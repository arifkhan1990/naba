import test from "node:test";
import assert from "node:assert/strict";
import { NabaError } from "@nabasolution/core";
import provider, {
  createTwilioLiveProvider,
  providerMode,
  twilioProvider,
  type TwilioEnv,
  type TwilioLiveOptions,
} from "../src/index.js";

const AUTH_TOKEN = "twilio-auth-token-value";
const ENV: TwilioEnv = {
  TWILIO_ACCOUNT_SID: "AC123",
  TWILIO_AUTH_TOKEN: AUTH_TOKEN,
  TWILIO_FROM: "+15550001111",
};
const OPTIONS: TwilioLiveOptions = {
  accountSid: ENV.TWILIO_ACCOUNT_SID,
  authToken: AUTH_TOKEN,
  from: ENV.TWILIO_FROM,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("twilio sandbox export stays the default", () => {
  assert.equal(provider, twilioProvider);
  assert.equal(provider.id, "twilio");
});

test("twilio providerMode requires sid/token/from", () => {
  assert.equal(providerMode({}), "sandbox");
  assert.equal(providerMode({ ...ENV, TWILIO_FROM: "" }), "sandbox");
  assert.equal(providerMode(ENV), "live");
});

test("twilio live send posts form data with basic auth", async () => {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    assert.match(url, /\/2010-04-01\/Accounts\/AC123\/Messages\.json$/);
    const headers = init?.headers as Record<string, string>;
    const authorization = headers.authorization ?? "";
    assert.ok(authorization.startsWith("Basic "));
    assert.equal(
      Buffer.from(authorization.slice("Basic ".length), "base64").toString("utf8"),
      `AC123:${AUTH_TOKEN}`
    );
    const form = new URLSearchParams(String(init?.body));
    assert.equal(form.get("To"), "+8801712345678");
    assert.equal(form.get("From"), "+15550001111");
    assert.equal(form.get("Body"), "Your order shipped");
    return jsonResponse({ sid: "SM123", status: "queued" });
  };

  const live = createTwilioLiveProvider({ ...OPTIONS, fetchImpl });
  const sent = await live.send({ to: "+8801712345678", message: "Your order shipped" });
  assert.deepEqual(sent, { messageId: "SM123", status: "queued" });
});

test("twilio live maps auth/HTTP/invalid errors without leaking secrets", async () => {
  const auth = createTwilioLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("{}", { status: 401 }),
  });
  await assert.rejects(
    () => auth.send({ to: "+15550002222", message: "hi" }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_AUTH_ERROR");
      assert.ok(!error.message.includes(AUTH_TOKEN));
      return true;
    }
  );

  const failing = createTwilioLiveProvider({
    ...OPTIONS,
    fetchImpl: async () =>
      new Response(JSON.stringify({ message: `token ${AUTH_TOKEN}` }), { status: 500 }),
  });
  await assert.rejects(
    () => failing.send({ to: "+15550002222", message: "hi" }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      assert.ok(!error.message.includes(AUTH_TOKEN));
      return true;
    }
  );

  const invalid = createTwilioLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("<html>oops</html>", { status: 200 }),
  });
  await assert.rejects(
    () => invalid.send({ to: "+15550002222", message: "hi" }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );

  const missingSid = createTwilioLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => jsonResponse({ status: "queued" }),
  });
  await assert.rejects(
    () => missingSid.send({ to: "+15550002222", message: "hi" }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );
});
