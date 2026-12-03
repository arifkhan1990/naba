import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig } from "@nabasolution/core";
import type { Logger } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createHrmModule } from "../src/index.js";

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
    app: { name: "hrm-http", environment: "test" },
    country: { primary: "US", supported: ["US"] },
    modules: ["hrm"],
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

test("HRM REST flow: department -> employee -> contract -> attendance -> leave", async () => {
  const hrm = createHrmModule({ currency: "USD", leaveEntitlements: { annual: 20 } });
  const app = createApp({ config: config(), modules: [hrm], logger: silent });

  const department = await call(app, "POST", "/api/hrm/departments", {
    name: "Engineering",
    code: "ENG"
  });
  assert.equal(department.status, 201);
  const departmentId = (department.body.department as { id: string }).id;

  const position = await call(app, "POST", "/api/hrm/positions", {
    title: "Engineer",
    departmentId,
    grade: "L2"
  });
  assert.equal(position.status, 201);
  const positionId = (position.body.position as { id: string }).id;

  const shift = await call(app, "POST", "/api/hrm/shifts", {
    name: "Day",
    startTime: "09:00",
    endTime: "17:00"
  });
  assert.equal(shift.status, 201);
  const shiftId = (shift.body.shift as { id: string }).id;

  const employee = await call(app, "POST", "/api/hrm/employees", {
    firstName: "Morgan",
    lastName: "Chen",
    email: "morgan@example.test",
    departmentId,
    positionId,
    shiftId,
    hireDate: "2026-01-05"
  });
  assert.equal(employee.status, 201);
  const employeeId = (employee.body.employee as { id: string }).id;
  assert.equal((employee.body.employee as { employeeNumber: string }).employeeNumber, "EMP-0001");

  const activated = await call(app, "POST", `/api/hrm/employees/${employeeId}/activate`);
  assert.equal(activated.status, 200);
  assert.equal((activated.body.employee as { status: string }).status, "active");

  const contract = await call(app, "POST", `/api/hrm/employees/${employeeId}/contracts`, {
    type: "permanent",
    startDate: "2026-01-05",
    salary: 850000
  });
  assert.equal(contract.status, 201);
  assert.equal((contract.body.contract as { salary: { amount: number } }).salary.amount, 850000);

  const attendance = await call(app, "POST", "/api/hrm/attendance", {
    employeeId,
    date: "2026-03-02",
    checkIn: "09:05",
    checkOut: "17:00"
  });
  assert.equal(attendance.status, 201);
  assert.equal((attendance.body.attendance as { status: string }).status, "present");

  const leave = await call(app, "POST", "/api/hrm/leave", {
    employeeId,
    type: "annual",
    startDate: "2026-03-09",
    endDate: "2026-03-13",
    reason: "family trip"
  });
  assert.equal(leave.status, 201);
  const leaveId = (leave.body.leaveRequest as { id: string }).id;
  assert.equal((leave.body.leaveRequest as { days: number }).days, 5);

  const approved = await call(app, "POST", `/api/hrm/leave/${leaveId}/approve`, {
    approverId: "manager"
  });
  assert.equal(approved.status, 200);
  assert.equal((approved.body.leaveRequest as { status: string }).status, "approved");

  const balance = await call(
    app,
    "GET",
    `/api/hrm/employees/${employeeId}/leave-balance?year=2026`
  );
  assert.equal(balance.status, 200);
  assert.equal(
    (balance.body.rows as Array<{ type: string; remaining: number }>).find(
      (row) => row.type === "annual"
    )?.remaining,
    15
  );

  const summary = await call(app, "GET", "/api/hrm/summary");
  assert.equal(summary.status, 200);
  assert.equal((summary.body as { headcount: number }).headcount, 1);
  assert.equal((summary.body as { active: number }).active, 1);

  const attendanceSummary = await call(
    app,
    "GET",
    `/api/hrm/employees/${employeeId}/attendance-summary?from=2026-03-02&to=2026-03-02`
  );
  assert.equal(attendanceSummary.status, 200);
  assert.equal((attendanceSummary.body as { present: number }).present, 1);
});

test("HRM routes return stable validation and state errors", async () => {
  const hrm = createHrmModule({ currency: "USD" });
  const app = createApp({ config: config(), modules: [hrm], logger: silent });

  const invalid = await call(app, "POST", "/api/hrm/employees", {
    firstName: "",
    lastName: "Missing"
  });
  assert.equal(invalid.status, 400);
  assert.equal((invalid.body.error as { code: string }).code, "VALIDATION_ERROR");

  const missing = await call(app, "GET", "/api/hrm/employees/emp_missing");
  assert.equal(missing.status, 404);

  const noBody = await call(app, "POST", "/api/hrm/employees", undefined);
  assert.equal(noBody.status, 400);

  const employee = await call(app, "POST", "/api/hrm/employees", {
    firstName: "State",
    lastName: "Employee"
  });
  const employeeId = (employee.body.employee as { id: string }).id;
  const tooEarly = await call(app, "POST", `/api/hrm/employees/${employeeId}/contracts`, {
    type: "permanent",
    startDate: "2026-01-01",
    salary: 1000
  });
  assert.equal(tooEarly.status, 201, "contracts may be prepared during onboarding");

  const leave = await call(app, "POST", "/api/hrm/leave", {
    employeeId,
    type: "annual",
    startDate: "2026-03-02",
    endDate: "2026-03-03"
  });
  assert.equal(leave.status, 409);
  assert.equal((leave.body.error as { code: string }).code, "EMPLOYEE_NOT_ELIGIBLE");
});
