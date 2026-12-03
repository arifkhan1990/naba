import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig, NabaError } from "@nabasolution/core";
import type { EventBus, Logger, NabaModule } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createHrmModule } from "@nabasolution/hrm";
import { createPayrollModule } from "../src/index.js";
import { createDurableStore } from "./durable-store.js";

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
    app: { name: "payroll-test", environment: "test" },
    country: { primary: "US", supported: ["US"] },
    modules: ["hrm", "payroll"],
    integrations: { payments: [], shipping: [] }
  });
}

function code(error: unknown): string | undefined {
  return error instanceof NabaError ? error.code : undefined;
}

function activeEmployee(
  hrm: ReturnType<typeof createHrmModule>,
  firstName = "Ayesha",
  lastName = "Rahman"
) {
  const employee = hrm.service.createEmployee({ firstName, lastName });
  hrm.service.activateEmployee(employee.id);
  return hrm.service.getEmployee(employee.id)!;
}

test("salary structures calculate gross, tax, deductions and net", () => {
  const hrm = createHrmModule({ currency: "USD" });
  const employee = activeEmployee(hrm);
  const payroll = createPayrollModule({ currency: "USD", hrm: hrm.service });

  const structure = payroll.service.createSalaryStructure({
    employeeId: employee.id,
    baseSalary: 100000,
    components: [
      { name: "Housing", type: "earning", amount: 10000 },
      { name: "Transport", type: "earning", amount: 5000 },
      { name: "Health insurance", type: "deduction", amount: 5000 }
    ],
    taxRate: 10,
    effectiveFrom: "2026-01-01"
  });
  assert.equal(structure.status, "active");
  assert.equal(structure.baseSalary.amount, 100000);
  assert.equal(structure.components.length, 3);

  assert.throws(
    () =>
      payroll.service.createSalaryStructure({
        employeeId: employee.id,
        baseSalary: 90000
      }),
    (error: unknown) => code(error) === "ACTIVE_SALARY_STRUCTURE_EXISTS"
  );
  const invalidEmployee = activeEmployee(hrm, "Invalid", "Structure");
  assert.throws(
    () =>
      payroll.service.createSalaryStructure({
        employeeId: invalidEmployee.id,
        baseSalary: 1000,
        components: [{ name: "Too much", type: "deduction", amount: 5000 }]
      }),
    (error: unknown) => code(error) === "INVALID_SALARY_STRUCTURE"
  );
  assert.throws(
    () =>
      payroll.service.createSalaryStructure({
        employeeId: "emp_missing",
        baseSalary: 1000
      }),
    (error: unknown) => code(error) === "EMPLOYEE_NOT_FOUND"
  );

  const preview = payroll.service.previewPayroll("2026-03", [employee.id]);
  assert.equal(preview.employeeCount, 1);
  assert.equal(preview.missingSalaryEmployeeIds.length, 0);
  assert.equal(preview.grossTotal, 115000);
  assert.equal(preview.deductionTotal, 5000);
  assert.equal(preview.taxTotal, 11500);
  assert.equal(preview.netTotal, 98500);
  const draft = preview.payslips[0];
  assert.equal(draft?.gross.amount, 115000);
  assert.equal(draft?.tax.amount, 11500);
  assert.equal(draft?.net.amount, 98500);

  const revised = payroll.service.reviseSalaryStructure(employee.id, {
    employeeId: employee.id,
    baseSalary: 110000,
    components: [{ name: "Housing", type: "earning", amount: 10000 }],
    taxRate: 12,
    effectiveFrom: "2026-04-01"
  });
  assert.equal(revised.baseSalary.amount, 110000);
  assert.equal(payroll.service.getSalaryStructure(structure.id)?.status, "archived");
  assert.equal(payroll.service.getActiveSalaryStructure(employee.id)?.id, revised.id);

  const april = payroll.service.previewPayroll("2026-04", [employee.id]);
  assert.equal(april.grossTotal, 120000);
  assert.equal(april.taxTotal, 14400);
  assert.equal(april.netTotal, 105600);
});

test("payroll run lifecycle, duplicate protection and cancellation", () => {
  const hrm = createHrmModule({ currency: "USD" });
  const first = activeEmployee(hrm, "First", "Employee");
  const second = activeEmployee(hrm, "Second", "Employee");
  const payroll = createPayrollModule({ currency: "USD", hrm: hrm.service });

  payroll.service.createSalaryStructure({
    employeeId: first.id,
    baseSalary: 100000,
    taxRate: 10
  });

  const missing = payroll.service.previewPayroll("2026-03");
  assert.deepEqual(missing.missingSalaryEmployeeIds, [second.id]);
  assert.throws(
    () => payroll.service.createPayrollRun("2026-03"),
    (error: unknown) => code(error) === "PAYROLL_MISSING_SALARY"
  );

  payroll.service.createSalaryStructure({
    employeeId: second.id,
    baseSalary: 50000,
    taxRate: 5
  });

  const draft = payroll.service.createPayrollRun("2026-03");
  assert.equal(draft.status, "draft");
  assert.equal(draft.employeeCount, 2);
  assert.equal(draft.netTotal, 100000 - 10000 + 50000 - 2500);
  assert.equal(payroll.service.listPayslips({ payrollRunId: draft.id }).length, 2);
  assert.ok(payroll.service.listPayslips({ payrollRunId: draft.id }).every((slip) => slip.status === "draft"));

  assert.throws(
    () => payroll.service.createPayrollRun("2026-03"),
    (error: unknown) => code(error) === "DUPLICATE_PAYROLL_RUN"
  );

  const cancelled = payroll.service.cancelPayrollRun(draft.id);
  assert.equal(cancelled.status, "cancelled");
  assert.ok(
    payroll.service
      .listPayslips({ payrollRunId: draft.id })
      .every((slip) => slip.status === "void")
  );

  const recreated = payroll.service.createPayrollRun("2026-03");
  assert.equal(recreated.status, "draft");
  const completed = payroll.service.processPayrollRun(recreated.id);
  assert.equal(completed.status, "completed");
  assert.ok(completed.completedAt);
  assert.ok(
    payroll.service
      .listPayslips({ payrollRunId: recreated.id })
      .every((slip) => slip.status === "issued")
  );
  assert.throws(
    () => payroll.service.cancelPayrollRun(recreated.id),
    (error: unknown) => code(error) === "INVALID_PAYROLL_RUN_STATE"
  );
  assert.throws(
    () => payroll.service.processPayrollRun("prun_missing"),
    (error: unknown) => code(error) === "PAYROLL_RUN_NOT_FOUND"
  );
});

test("payroll run includes payable employees and excludes onboarding/terminated", () => {
  const hrm = createHrmModule({ currency: "USD" });
  const active = activeEmployee(hrm, "Active", "One");
  const onboarding = hrm.service.createEmployee({ firstName: "Onboarding", lastName: "Two" });
  const terminated = activeEmployee(hrm, "Terminated", "Three");
  hrm.service.terminateEmployee(terminated.id);

  const payroll = createPayrollModule({ currency: "USD", hrm: hrm.service });
  for (const employee of [active, onboarding, terminated]) {
    payroll.service.createSalaryStructure({
      employeeId: employee.id,
      baseSalary: 10000
    });
  }

  const preview = payroll.service.previewPayroll("2026-03");
  assert.equal(preview.employeeCount, 1);
  assert.equal(preview.payslips[0]?.employeeId, active.id);
});

test("payroll events and summary report completed runs", async () => {
  let bus: EventBus | undefined;
  const capture: NabaModule = {
    name: "event-capture",
    register(context) {
      bus = context.events;
    }
  };
  const hrm = createHrmModule({ currency: "USD" });
  const employee = hrm.service.createEmployee(
    { firstName: "Acme", lastName: "Employee" },
    "acme"
  );
  hrm.service.activateEmployee(employee.id, "acme");
  const payroll = createPayrollModule({ currency: "USD", hrm: hrm.service });
  const app = createApp({
    config: config(),
    modules: [capture, hrm, payroll],
    logger: silent
  });
  await app.handle(new Request("http://localhost/api/health"));

  payroll.service.createSalaryStructure(
    {
      employeeId: employee.id,
      baseSalary: 100000,
      taxRate: 10
    },
    "acme"
  );
  const run = payroll.service.runPayroll("2026-03", undefined, "acme");
  assert.equal(run.status, "completed");

  const types = bus?.history().map((event) => event.type) ?? [];
  assert.ok(types.includes("payroll.salary_structure.created"));
  assert.ok(types.includes("payroll.run.created"));
  assert.ok(types.includes("payroll.run.completed"));
  assert.ok(types.includes("payroll.payslip.issued"));
  const event = bus?.history().find((entry) => entry.type === "payroll.run.completed");
  assert.equal(event?.tenantId, "acme");
  assert.equal(event?.source, "payroll");

  const summary = payroll.service.summary(2026, "acme");
  assert.equal(summary.runs, 1);
  assert.equal(summary.employeeCount, 1);
  assert.equal(summary.grossTotal, 100000);
  assert.equal(summary.taxTotal, 10000);
  assert.equal(summary.netTotal, 90000);
  assert.deepEqual(summary.periods, ["2026-03"]);
});

test("payroll state survives a restart", async () => {
  const store = createDurableStore();
  const firstHrm = createHrmModule({ currency: "USD", store });
  const firstPayroll = createPayrollModule({ currency: "USD", hrm: firstHrm.service, store });
  const firstApp = createApp({
    config: config(),
    modules: [firstHrm, firstPayroll],
    logger: silent
  });
  await firstApp.handle(new Request("http://localhost/api/health"));

  const employee = activeEmployee(firstHrm);
  firstPayroll.service.createSalaryStructure({
    employeeId: employee.id,
    baseSalary: 100000,
    taxRate: 10
  });
  const run = firstPayroll.service.runPayroll("2026-03");
  await firstPayroll.stop?.();
  await firstHrm.stop?.();

  const secondHrm = createHrmModule({ currency: "USD", store });
  const secondPayroll = createPayrollModule({ currency: "USD", hrm: secondHrm.service, store });
  const secondApp = createApp({
    config: config(),
    modules: [secondHrm, secondPayroll],
    logger: silent
  });
  await secondApp.handle(new Request("http://localhost/api/health"));

  assert.equal(secondPayroll.service.getPayrollRun(run.id)?.status, "completed");
  assert.equal(secondPayroll.service.getPayslip(run.payslipIds[0] ?? "")?.net.amount, 90000);
  assert.equal(secondPayroll.service.listPayrollRuns({}, "other").length, 0);
  await secondPayroll.stop?.();
  await secondHrm.stop?.();
});
