import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig, NabaError } from "@nabasolution/core";
import type { Logger } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createHrmModule } from "@nabasolution/hrm";
import { createPayrollModule } from "../src/index.js";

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
    app: { name: "payroll-tenancy", environment: "test" },
    country: { primary: "US", supported: ["US"] },
    modules: ["hrm", "payroll"],
    integrations: { payments: [], shipping: [] }
  });
}

function code(error: unknown): string | undefined {
  return error instanceof NabaError ? error.code : undefined;
}

function employee(hrm: ReturnType<typeof createHrmModule>, tenant: string, name: string) {
  const created = hrm.service.createEmployee(
    { firstName: name, lastName: "Employee" },
    tenant
  );
  hrm.service.activateEmployee(created.id, tenant);
  return hrm.service.getEmployee(created.id, tenant)!;
}

test("payroll records are isolated per tenant", () => {
  const hrm = createHrmModule({ currency: "USD" });
  const payroll = createPayrollModule({ currency: "USD", hrm: hrm.service });
  const acme = employee(hrm, "acme", "Acme");
  const beta = employee(hrm, "beta", "Beta");

  payroll.service.createSalaryStructure(
    { employeeId: acme.id, baseSalary: 100000 },
    "acme"
  );
  payroll.service.createSalaryStructure(
    { employeeId: beta.id, baseSalary: 50000 },
    "beta"
  );
  const acmeRun = payroll.service.runPayroll("2026-03", undefined, "acme");
  const betaRun = payroll.service.runPayroll("2026-03", undefined, "beta");

  assert.equal(acmeRun.employeeCount, 1);
  assert.equal(betaRun.employeeCount, 1);
  assert.equal(acmeRun.netTotal, 100000);
  assert.equal(betaRun.netTotal, 50000);
  assert.equal(payroll.service.listPayrollRuns({}, "acme").length, 1);
  assert.equal(payroll.service.listPayrollRuns({}, "beta").length, 1);
  assert.equal(payroll.service.listPayrollRuns({}).length, 0);
  assert.equal(payroll.service.getPayrollRun(acmeRun.id, "beta"), undefined);
  assert.equal(payroll.service.getPayslip(acmeRun.payslipIds[0] ?? "", "beta"), undefined);
  assert.throws(
    () =>
      payroll.service.createSalaryStructure(
        { employeeId: acme.id, baseSalary: 1000 },
        "beta"
      ),
    (error: unknown) => code(error) === "EMPLOYEE_NOT_FOUND"
  );
});

test("payroll HTTP routes are scoped by the runtime tenant header", async () => {
  const hrm = createHrmModule({ currency: "USD" });
  const payroll = createPayrollModule({ currency: "USD", hrm: hrm.service });
  const app = createApp({ config: config(), modules: [hrm, payroll], logger: silent });

  const created = await app.handle(
    new Request("http://localhost/api/hrm/employees", {
      method: "POST",
      headers: { "content-type": "application/json", "x-naba-tenant": "acme" },
      body: JSON.stringify({ firstName: "Acme", lastName: "Employee" })
    })
  );
  assert.equal(created.status, 201);
  const body = (await created.json()) as { employee: { id: string } };
  await app.handle(
    new Request(`http://localhost/api/hrm/employees/${body.employee.id}/activate`, {
      method: "POST",
      headers: { "x-naba-tenant": "acme" }
    })
  );
  const structure = await app.handle(
    new Request("http://localhost/api/payroll/salary-structures", {
      method: "POST",
      headers: { "content-type": "application/json", "x-naba-tenant": "acme" },
      body: JSON.stringify({ employeeId: body.employee.id, baseSalary: 100000 })
    })
  );
  assert.equal(structure.status, 201);
  const run = await app.handle(
    new Request("http://localhost/api/payroll/run", {
      method: "POST",
      headers: { "content-type": "application/json", "x-naba-tenant": "acme" },
      body: JSON.stringify({ period: "2026-03" })
    })
  );
  assert.equal(run.status, 201);

  const beta = await app.handle(
    new Request("http://localhost/api/payroll/runs", {
      headers: { "x-naba-tenant": "beta" }
    })
  );
  assert.equal(beta.status, 200);
  assert.deepEqual(((await beta.json()) as { payrollRuns: unknown[] }).payrollRuns, []);

  const defaultList = await app.handle(new Request("http://localhost/api/payroll/runs"));
  assert.equal(defaultList.status, 200);
  assert.deepEqual(((await defaultList.json()) as { payrollRuns: unknown[] }).payrollRuns, []);
});
