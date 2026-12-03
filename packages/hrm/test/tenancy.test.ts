import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig, NabaError } from "@nabasolution/core";
import type { EventBus, Logger, NabaModule } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createHrmModule } from "../src/index.js";
import { createDurableStore } from "./durable-store.js";

process.env.NABA_ALLOW_TENANT_HEADER = "1";

const silent: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return silent;
  }
};

function config() {
  return defineConfig({
    app: { name: "hrm-tenancy", environment: "test" },
    country: { primary: "US", supported: ["US"] },
    modules: ["hrm"],
    integrations: { payments: [], shipping: [] }
  });
}

function code(error: unknown): string | undefined {
  return error instanceof NabaError ? error.code : undefined;
}

test("HRM records are isolated per tenant", () => {
  const hrm = createHrmModule({ currency: "USD" });
  const acmeDepartment = hrm.service.createDepartment({ name: "Acme" }, "acme");
  const betaDepartment = hrm.service.createDepartment({ name: "Beta" }, "beta");
  const acmeEmployee = hrm.service.createEmployee(
    { firstName: "Acme", lastName: "Employee", departmentId: acmeDepartment.id },
    "acme"
  );
  hrm.service.createEmployee(
    { firstName: "Beta", lastName: "Employee", departmentId: betaDepartment.id },
    "beta"
  );

  assert.equal(hrm.service.listEmployees({}, "acme").length, 1);
  assert.equal(hrm.service.listEmployees({}, "beta").length, 1);
  assert.equal(hrm.service.listEmployees({}).length, 0);
  assert.equal(hrm.service.getEmployee(acmeEmployee.id, "beta"), undefined);
  assert.throws(
    () => hrm.service.activateEmployee(acmeEmployee.id, "beta"),
    (error: unknown) => code(error) === "EMPLOYEE_NOT_FOUND"
  );
  assert.throws(
    () =>
      hrm.service.createEmployee(
        { firstName: "Cross", lastName: "Department", departmentId: acmeDepartment.id },
        "beta"
      ),
    (error: unknown) => code(error) === "DEPARTMENT_NOT_FOUND"
  );
  assert.equal(hrm.service.summary("acme").headcount, 1);
  assert.equal(hrm.service.summary("beta").headcount, 1);
  assert.equal(hrm.service.summary("default").headcount, 0);
});

test("HRM events carry the operation tenant", async () => {
  let bus: EventBus | undefined;
  const capture: NabaModule = {
    name: "event-capture",
    register(context) {
      bus = context.events;
    }
  };
  const hrm = createHrmModule({ currency: "USD" });
  const app = createApp({ config: config(), modules: [capture, hrm], logger: silent });
  await app.handle(new Request("http://localhost/api/health"));

  hrm.service.createDepartment({ name: "Acme" }, "acme");
  hrm.service.createDepartment({ name: "Beta" }, "beta");
  const events = bus?.history().filter((event) => event.type === "hrm.department.created") ?? [];
  assert.equal(events.length, 2);
  assert.equal(events[0]?.tenantId, "acme");
  assert.equal(events[1]?.tenantId, "beta");
});

test("HRM HTTP routes are scoped by the runtime tenant header", async () => {
  const hrm = createHrmModule({ currency: "USD" });
  const app = createApp({ config: config(), modules: [hrm], logger: silent });

  const acme = await app.handle(
    new Request("http://localhost/api/hrm/employees", {
      method: "POST",
      headers: { "content-type": "application/json", "x-naba-tenant": "acme" },
      body: JSON.stringify({ firstName: "Acme", lastName: "Employee" })
    })
  );
  assert.equal(acme.status, 201);
  const acmeBody = (await acme.json()) as { employee: { id: string; tenantId: string } };
  assert.equal(acmeBody.employee.tenantId, "acme");

  const beta = await app.handle(
    new Request("http://localhost/api/hrm/employees", {
      headers: { "x-naba-tenant": "beta" }
    })
  );
  assert.equal(beta.status, 200);
  assert.deepEqual(((await beta.json()) as { employees: unknown[] }).employees, []);

  const crossTenant = await app.handle(
    new Request(`http://localhost/api/hrm/employees/${acmeBody.employee.id}`, {
      headers: { "x-naba-tenant": "beta" }
    })
  );
  assert.equal(crossTenant.status, 404);
});

test("two tenants survive restart independently", async () => {
  const store = createDurableStore();
  const first = createHrmModule({ currency: "USD", store });
  const firstApp = createApp({ config: config(), modules: [first], logger: silent });
  await firstApp.handle(new Request("http://localhost/api/health"));

  first.service.createDepartment({ name: "Acme" }, "acme");
  first.service.createDepartment({ name: "Beta" }, "beta");
  const employee = first.service.createEmployee(
    { firstName: "Acme", lastName: "Employee" },
    "acme"
  );
  first.service.activateEmployee(employee.id, "acme");
  await first.stop?.();

  const second = createHrmModule({ currency: "USD", store });
  const secondApp = createApp({ config: config(), modules: [second], logger: silent });
  await secondApp.handle(new Request("http://localhost/api/health"));

  assert.equal(second.service.listDepartments({}, "acme").length, 1);
  assert.equal(second.service.listDepartments({}, "beta").length, 1);
  assert.equal(second.service.listDepartments({}).length, 0);
  assert.equal(second.service.getEmployee(employee.id, "acme")?.status, "active");
  assert.equal(second.service.getEmployee(employee.id, "beta"), undefined);
  await second.stop?.();
});
