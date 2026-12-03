import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig } from "@nabasolution/core";
import type { Logger } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createHrmModule } from "@nabasolution/hrm";
import { createPayrollModule } from "../src/index.js";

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
    app: { name: "payroll-http", environment: "test" },
    country: { primary: "US", supported: ["US"] },
    modules: ["hrm", "payroll"],
    integrations: { payments: [], shipping: [] }
  });
}

async function call(
  app: ReturnType<typeof createApp>,
  method: string,
  path: string,
  body?: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const response = await app.handle(new Request(`http://localhost${path}`, init));
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>
  };
}

test("payroll REST flow: employee -> salary structure -> preview -> run -> payslip", async () => {
  const hrm = createHrmModule({ currency: "USD" });
  const payroll = createPayrollModule({ currency: "USD", hrm: hrm.service });
  const app = createApp({ config: config(), modules: [hrm, payroll], logger: silent });

  const employee = await call(app, "POST", "/api/hrm/employees", {
    firstName: "Morgan",
    lastName: "Chen",
    email: "morgan@payroll.test"
  });
  assert.equal(employee.status, 201);
  const employeeId = (employee.body.employee as { id: string }).id;
  await call(app, "POST", `/api/hrm/employees/${employeeId}/activate`);

  const structure = await call(app, "POST", "/api/payroll/salary-structures", {
    employeeId,
    baseSalary: 100000,
    components: [
      { name: "Housing", type: "earning", amount: 10000 },
      { name: "Health", type: "deduction", amount: 5000 }
    ],
    taxRate: 10,
    effectiveFrom: "2026-01-01"
  });
  assert.equal(structure.status, 201);
  const structureId = (structure.body.salaryStructure as { id: string }).id;

  const active = await call(
    app,
    "GET",
    `/api/payroll/employees/${employeeId}/salary-structure`
  );
  assert.equal(active.status, 200);
  assert.equal((active.body.salaryStructure as { id: string }).id, structureId);

  const preview = await call(app, "POST", "/api/payroll/preview", {
    period: "2026-03"
  });
  assert.equal(preview.status, 200);
  assert.equal((preview.body as { employeeCount: number }).employeeCount, 1);
  assert.equal((preview.body as { grossTotal: number }).grossTotal, 110000);
  assert.equal((preview.body as { taxTotal: number }).taxTotal, 11000);
  assert.equal((preview.body as { netTotal: number }).netTotal, 94000);

  const run = await call(app, "POST", "/api/payroll/run", { period: "2026-03" });
  assert.equal(run.status, 201);
  const payrollRun = run.body.payrollRun as {
    id: string;
    status: string;
    employeeCount: number;
    netTotal: number;
    payslipIds: string[];
  };
  assert.equal(payrollRun.status, "completed");
  assert.equal(payrollRun.employeeCount, 1);
  assert.equal(payrollRun.netTotal, 94000);

  const duplicate = await call(app, "POST", "/api/payroll/run", { period: "2026-03" });
  assert.equal(duplicate.status, 409);
  assert.equal((duplicate.body.error as { code: string }).code, "DUPLICATE_PAYROLL_RUN");

  const payslips = await call(
    app,
    "GET",
    `/api/payroll/payslips?payrollRunId=${payrollRun.id}`
  );
  assert.equal(payslips.status, 200);
  const slip = (payslips.body.payslips as Array<{ id: string; status: string; net: { amount: number } }>)[0];
  assert.equal(slip?.status, "issued");
  assert.equal(slip?.net.amount, 94000);

  const payslip = await call(app, "GET", `/api/payroll/payslips/${slip?.id}`);
  assert.equal(payslip.status, 200);

  const summary = await call(app, "GET", "/api/payroll/summary?year=2026");
  assert.equal(summary.status, 200);
  assert.equal((summary.body as { runs: number }).runs, 1);
  assert.equal((summary.body as { netTotal: number }).netTotal, 94000);
});

test("payroll routes return stable validation and missing-salary errors", async () => {
  const hrm = createHrmModule({ currency: "USD" });
  const payroll = createPayrollModule({ currency: "USD", hrm: hrm.service });
  const app = createApp({ config: config(), modules: [hrm, payroll], logger: silent });

  const employee = await call(app, "POST", "/api/hrm/employees", {
    firstName: "No",
    lastName: "Salary"
  });
  const employeeId = (employee.body.employee as { id: string }).id;
  await call(app, "POST", `/api/hrm/employees/${employeeId}/activate`);

  const run = await call(app, "POST", "/api/payroll/run", { period: "2026-03" });
  assert.equal(run.status, 422);
  assert.equal((run.body.error as { code: string }).code, "PAYROLL_MISSING_SALARY");

  const invalidPeriod = await call(app, "POST", "/api/payroll/preview", {
    period: "2026-13"
  });
  assert.equal(invalidPeriod.status, 400);

  const invalidStructure = await call(app, "POST", "/api/payroll/salary-structures", {
    employeeId,
    baseSalary: 1000,
    components: [{ name: "Too much", type: "deduction", amount: 5000 }]
  });
  assert.equal(invalidStructure.status, 422);
  assert.equal(
    (invalidStructure.body.error as { code: string }).code,
    "INVALID_SALARY_STRUCTURE"
  );

  const missing = await call(app, "GET", "/api/payroll/runs/prun_missing");
  assert.equal(missing.status, 404);
});
