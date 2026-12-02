import test from "node:test";
import assert from "node:assert/strict";
import { NabaError } from "@nabasolution/core";
import provider, {
  bulksmsProvider,
  createBulksmsLiveProvider,
  providerMode,
  type BulksmsEnv,
  type BulksmsLiveOptions,
} from "../src/index.js";

const PASSWORD = "bulksms-password-value";
const ENV: BulksmsEnv = {
  BULKSMS_USERNAME: "user_1",
  BULKSMS_PASSWORD: PASSWORD,
  BULKSMS_BASE_URL: "https://api.bulksms.example",
};
const OPTIONS: BulksmsLiveOptions = {
  username: ENV.BULKSMS_USERNAME,
  password: PASSWORD,
  baseUrl: ENV.BULKSMS_BASE_URL,
};

test("bulksms sandbox export stays the default", () => {
  assert.equal(provider, bulksmsProvider);
  assert.equal(provider.id, "bulksms");
});

test("bulksms providerMode requires username/password/base url", () => {
  assert.equal(providerMode({}), "sandbox");
  assert.equal(providerMode({ ...ENV, BULKSMS_PASSWORD: "" }), "sandbox");
  assert.equal(providerMode(ENV), "live");
});

test("bulksms live send posts form data with basic auth and parses the status line", async () => {
  const fetchImpl: typeof fetch = async (input, init) => {
    assert.match(String(input), /\/eapi\/submission\/send_sms\/2\/2\.0$/);
    const headers = init?.headers as Record<string, string>;
    const authorization = headers.authorization ?? "";
    assert.ok(authorization.startsWith("Basic "));
    assert.equal(
      Buffer.from(authorization.slice("Basic ".length), "base64").toString("utf8"),
      "user_1:" + PASSWORD
    );
    const form = new URLSearchParams(String(init?.body));
    assert.equal(form.get("msisdn"), "8801712345678");
    assert.equal(form.get("message"), "Your order shipped");
    return new Response("0|batch_1|1", { status: 200 });
  };

  const live = createBulksmsLiveProvider({ ...OPTIONS, fetchImpl });
  const sent = await live.send({ to: "8801712345678", message: "Your order shipped" });
  assert.deepEqual(sent, { messageId: "batch_1", status: "queued" });
});

test("bulksms live maps auth/HTTP/invalid responses without leaking secrets", async () => {
  const auth = createBulksmsLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("", { status: 401 }),
  });
  await assert.rejects(
    () => auth.send({ to: "8801712345678", message: "hi" }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_AUTH_ERROR");
      assert.ok(!error.message.includes(PASSWORD));
      return true;
    }
  );

  const failing = createBulksmsLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response(`error ${PASSWORD}`, { status: 500 }),
  });
  await assert.rejects(
    () => failing.send({ to: "8801712345678", message: "hi" }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      assert.ok(!error.message.includes(PASSWORD));
      return true;
    }
  );

  const invalid = createBulksmsLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("", { status: 200 }),
  });
  await assert.rejects(
    () => invalid.send({ to: "8801712345678", message: "hi" }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_RESPONSE_INVALID");
      return true;
    }
  );

  const rejected = createBulksmsLiveProvider({
    ...OPTIONS,
    fetchImpl: async () => new Response("23|invalid number", { status: 200 }),
  });
  await assert.rejects(
    () => rejected.send({ to: "8801712345678", message: "hi" }),
    (error: unknown) => {
      assert.ok(error instanceof NabaError);
      assert.equal(error.code, "PROVIDER_HTTP_ERROR");
      return true;
    }
  );
});
