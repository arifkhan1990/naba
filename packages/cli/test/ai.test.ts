import test from "node:test";
import assert from "node:assert/strict";
import { aiStatus, requestAiIntent } from "../src/ai.js";
import { fixtureRegistry } from "./fixtures.js";

const registry = fixtureRegistry();

test("ai status reports configured host but never the key", () => {
  const status = aiStatus({
    NABA_AI_API_KEY: "sk-super-secret",
    NABA_AI_BASE_URL: "https://api.example.com/v1",
    NABA_AI_MODEL: "gpt-test",
  });
  assert.equal(status.configured, true);
  assert.equal(status.baseUrlHost, "api.example.com");
  assert.equal(status.model, "gpt-test");
  assert.ok(!JSON.stringify(status).includes("sk-super-secret"));
});

test("ai status explains why it is offline", () => {
  assert.equal(aiStatus({}).configured, false);
  assert.equal(aiStatus({ NABA_AI_API_KEY: "x" }).configured, false);
  const invalid = aiStatus({ NABA_AI_API_KEY: "x", NABA_AI_BASE_URL: "not a url" });
  assert.equal(invalid.configured, false);
  assert.match(invalid.reason ?? "", /valid http/);
});

test("AI intent is validated against the registry", async () => {
  let capturedBody = "";
  const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    capturedBody = String(init?.body ?? "");
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                country: "US",
                preset: "ecommerce",
                addPackages: ["@nabasolution/auth", "@nabasolution/payroll", "@nabasolution/does-not-exist"],
                addProviders: ["stripe", "bkash", "nope"],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch;

  const result = await requestAiIntent("auth and stripe", registry, {
    env: {
      NABA_AI_API_KEY: "sk-test",
      NABA_AI_BASE_URL: "https://api.example.com/v1",
      NABA_AI_MODEL: "test-model",
    },
    fetchImpl: fakeFetch,
  });

  assert.equal(result.ok, true);
  assert.equal(result.intent?.country, "US");
  assert.deepEqual(result.intent?.addPackages, ["@nabasolution/auth"]);
  assert.deepEqual(result.intent?.addProviders, ["stripe"]);
  assert.ok(result.intent?.warnings.some((warning) => warning.includes("@nabasolution/payroll")));
  assert.ok(result.intent?.warnings.some((warning) => warning.includes("@nabasolution/does-not-exist")));
  assert.ok(result.intent?.warnings.some((warning) => warning.includes("nope")));

  // Only the user's text plus public vocabulary may be sent.
  assert.match(capturedBody, /auth and stripe/);
  assert.match(capturedBody, /inventory \(implemented\)/);
  assert.ok(!capturedBody.includes("sk-test"));
});

test("AI failures return an offline fallback signal", async () => {
  const failingFetch = (async () => new Response("nope", { status: 500 })) as typeof fetch;
  const result = await requestAiIntent("add auth", registry, {
    env: { NABA_AI_API_KEY: "sk-test", NABA_AI_BASE_URL: "https://api.example.com/v1" },
    fetchImpl: failingFetch,
  });
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /HTTP 500/);

  const thrownFetch = (async () => {
    throw new Error("connection refused");
  }) as unknown as typeof fetch;
  const thrown = await requestAiIntent("add auth", registry, {
    env: { NABA_AI_API_KEY: "sk-test", NABA_AI_BASE_URL: "https://api.example.com/v1" },
    fetchImpl: thrownFetch,
  });
  assert.equal(thrown.ok, false);
  assert.match(thrown.error ?? "", /connection refused/);
});
