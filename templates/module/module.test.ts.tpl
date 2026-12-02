import test from "node:test";
import assert from "node:assert/strict";
import { defineConfig } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { {{FACTORY}} } from "../src/modules/{{MODULE_NAME}}.js";

function createTestApp() {
  const config = defineConfig({
    app: { name: "{{MODULE_NAME}}-test", environment: "test" },
    country: { primary: "BD" },
    modules: [],
    integrations: { payments: [], shipping: [] },
  });
  return createApp({ config, modules: [{{FACTORY}}()] });
}

test("GET /api/{{MODULE_NAME}} returns an empty collection", async () => {
  const app = createTestApp();
  try {
    const response = await app.handle(new Request("http://localhost/api/{{MODULE_NAME}}"));
    assert.equal(response.status, 200);
    const body = (await response.json()) as { items: unknown[]; count: number };
    assert.deepEqual(body.items, []);
    assert.equal(body.count, 0);
  } finally {
    await app.close();
  }
});

test("POST /api/{{MODULE_NAME}} creates and reads a record", async () => {
  const app = createTestApp();
  try {
    const created = await app.handle(
      new Request("http://localhost/api/{{MODULE_NAME}}", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "First record", notes: "from the scaffold test" }),
      })
    );
    assert.equal(created.status, 201);
    const payload = (await created.json()) as { item: { id: string; title: string } };
    assert.match(payload.item.id, /^{{ID_PREFIX}}_/);
    assert.equal(payload.item.title, "First record");

    const list = await app.handle(new Request("http://localhost/api/{{MODULE_NAME}}"));
    const listed = (await list.json()) as { count: number };
    assert.equal(listed.count, 1);

    const fetched = await app.handle(
      new Request(`http://localhost/api/{{MODULE_NAME}}/${payload.item.id}`)
    );
    assert.equal(fetched.status, 200);
  } finally {
    await app.close();
  }
});
