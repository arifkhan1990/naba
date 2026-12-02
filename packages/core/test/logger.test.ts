import test from "node:test";
import assert from "node:assert/strict";
import { createId, createLogger } from "../src/index.js";

test("createId applies the prefix and stays unique", () => {
  const first = createId("ord");
  const second = createId("ord");
  assert.match(first, /^ord_/);
  assert.notEqual(first, second);
  assert.match(createId("bad prefix!"), /^badprefix_/);
});

function captureConsole(): { logs: string[]; errors: string[]; restore: () => void } {
  const logs: string[] = [];
  const errors: string[] = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...args: unknown[]) => {
    logs.push(args.map((arg) => String(arg)).join(" "));
  };
  console.error = (...args: unknown[]) => {
    errors.push(args.map((arg) => String(arg)).join(" "));
  };
  return {
    logs,
    errors,
    restore: () => {
      console.log = originalLog;
      console.error = originalError;
    }
  };
}

test("logger filters levels and writes structured JSON to the right stream", () => {
  const captured = captureConsole();
  try {
    const logger = createLogger("warn");
    logger.debug("hidden debug");
    logger.info("hidden info");
    logger.warn("careful", { requestId: "req_1" });
    logger.error("broken", { code: "E_TEST" });

    assert.equal(captured.logs.length, 0);
    assert.equal(captured.errors.length, 2);
    const warn = JSON.parse(captured.errors[0] ?? "{}") as Record<string, unknown>;
    assert.equal(warn["level"], "warn");
    assert.equal(warn["message"], "careful");
    assert.equal(warn["requestId"], "req_1");
    assert.equal(typeof warn["time"], "string");
    const error = JSON.parse(captured.errors[1] ?? "{}") as Record<string, unknown>;
    assert.equal(error["code"], "E_TEST");
  } finally {
    captured.restore();
  }
});

test("logger child bindings merge into every record", () => {
  const captured = captureConsole();
  try {
    const logger = createLogger("debug").child({ service: "commerce", requestId: "req_2" });
    logger.info("hello", { orderId: "ord_1" });
    assert.equal(captured.logs.length, 1);
    const record = JSON.parse(captured.logs[0] ?? "{}") as Record<string, unknown>;
    assert.equal(record["service"], "commerce");
    assert.equal(record["requestId"], "req_2");
    assert.equal(record["orderId"], "ord_1");
    assert.equal(record["level"], "info");
  } finally {
    captured.restore();
  }
});

test("logger survives circular metadata", () => {
  const captured = captureConsole();
  try {
    const logger = createLogger("error");
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assert.doesNotThrow(() => logger.error("circular", { circular }));
    assert.equal(captured.errors.length, 1);
    assert.match(captured.errors[0] ?? "", /Circular/);
  } finally {
    captured.restore();
  }
});
