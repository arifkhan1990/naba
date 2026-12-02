import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_TENANT, isValidTenantId, normalizeTenantId } from "../src/index.js";

test("tenant ids are normalized and safely bounded", () => {
  assert.equal(normalizeTenantId("Acme"), "acme");
  assert.equal(normalizeTenantId(" tenant-1 "), "tenant-1");
  assert.equal(normalizeTenantId("../evil"), DEFAULT_TENANT);
  assert.equal(normalizeTenantId(""), DEFAULT_TENANT);
  assert.equal(normalizeTenantId(undefined), DEFAULT_TENANT);
  assert.equal(normalizeTenantId("x".repeat(40)), DEFAULT_TENANT);
  assert.equal(isValidTenantId("acme_2"), true);
  assert.equal(isValidTenantId("Acme"), false);
});
