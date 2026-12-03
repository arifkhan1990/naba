import assert from "node:assert/strict";
import test from "node:test";
import { defineConfig, NabaError } from "@nabasolution/core";
import type { EventBus, Logger, NabaModule } from "@nabasolution/core";
import { createApp } from "@nabasolution/runtime";
import { createHrmModule } from "../src/index.js";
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
    app: { name: "hrm-test", environment: "test" },
    country: { primary: "US", supported: ["US"] },
    modules: ["hrm"],
    integrations: { payments: [], shipping: [] }
  });
}

function code(error: unknown): string | undefined {
  return error instanceof NabaError ? error.code : undefined;
}

function activeEmployee(hrm: ReturnType<typeof createHrmModule>) {
  const employee = hrm.service.createEmployee({
    firstName: "Ayesha",
    lastName: "Rahman",
    email: "ayesha@example.com"
  });
  hrm.service.activateEmployee(employee.id);
  return hrm.service.getEmployee(employee.id)!;
}

test("departments, positions and shifts validate hierarchy and membership", () => {
  const hrm = createHrmModule({ currency: "USD" });
  const parent = hrm.service.createDepartment({ name: "Operations", code: "OPS" });
  const child = hrm.service.createDepartment({ name: "Warehouse", parentId: parent.id });
  const position = hrm.service.createPosition({
    title: "Warehouse Lead",
    departmentId: child.id,
    grade: "L3"
  });
  const shift = hrm.service.createShift({
    name: "Day",
    startTime: "09:00",
    endTime: "17:00"
  });

  assert.equal(hrm.service.listDepartments({ q: "ware" }).length, 1);
  assert.equal(hrm.service.listPositions({ departmentId: child.id }).length, 1);
  assert.equal(hrm.service.getShift(shift.id)?.startTime, "09:00");

  assert.throws(
    () => hrm.service.updateDepartment(parent.id, { parentId: child.id }),
    (error: unknown) => code(error) === "DEPARTMENT_CYCLE"
  );
  assert.throws(
    () => hrm.service.createPosition({ title: "Bad", departmentId: "dept_missing" }),
    (error: unknown) => code(error) === "DEPARTMENT_NOT_FOUND"
  );
  assert.throws(
    () => hrm.service.createShift({ name: "Bad", startTime: "9am", endTime: "17:00" }),
    (error: unknown) => code(error) === "VALIDATION_ERROR"
  );

  const employee = hrm.service.createEmployee({
    firstName: "Rahim",
    lastName: "Uddin",
    departmentId: child.id,
    positionId: position.id,
    shiftId: shift.id
  });
  assert.equal(employee.employeeNumber, "EMP-0001");
  assert.equal(employee.status, "onboarding");
  assert.equal(employee.departmentId, child.id);

  hrm.service.activateEmployee(employee.id);
  assert.throws(
    () => hrm.service.archiveDepartment(child.id),
    (error: unknown) => code(error) === "DEPARTMENT_HAS_EMPLOYEES"
  );
  assert.throws(
    () => hrm.service.archivePosition(position.id),
    (error: unknown) => code(error) === "POSITION_HAS_EMPLOYEES"
  );
});

test("employee lifecycle, manager cycles and termination", () => {
  const hrm = createHrmModule({ currency: "BDT" });
  const first = activeEmployee(hrm);
  const second = hrm.service.createEmployee({
    firstName: "Karim",
    lastName: "Ahmed",
    managerId: first.id
  });
  hrm.service.activateEmployee(second.id);

  assert.equal(hrm.service.getEmployee(second.id)?.status, "active");
  assert.throws(
    () => hrm.service.updateEmployee(first.id, { managerId: second.id }),
    (error: unknown) => code(error) === "MANAGER_CYCLE"
  );
  assert.throws(
    () =>
      hrm.service.createEmployee({
        firstName: "Duplicate",
        lastName: "Email",
        email: "ayesha@example.com"
      }),
    (error: unknown) => code(error) === "DUPLICATE_EMPLOYEE_EMAIL"
  );

  hrm.service.startLeave(first.id);
  assert.equal(hrm.service.getEmployee(first.id)?.status, "on_leave");
  hrm.service.endLeave(first.id);
  assert.equal(hrm.service.getEmployee(first.id)?.status, "active");

  const contract = hrm.service.createContract(first.id, {
    type: "permanent",
    startDate: "2026-01-01",
    salary: 120000,
    currency: "BDT"
  });
  assert.equal(contract.salary.amount, 120000);
  assert.throws(
    () =>
      hrm.service.createContract(first.id, {
        type: "fixed_term",
        startDate: "2026-06-01",
        salary: 100000
      }),
    (error: unknown) => code(error) === "ACTIVE_CONTRACT_EXISTS"
  );

  const terminated = hrm.service.terminateEmployee(first.id, "2026-12-31", "resignation");
  assert.equal(terminated.status, "terminated");
  assert.equal(terminated.terminationDate, "2026-12-31");
  assert.equal(hrm.service.getContract(contract.id)?.status, "terminated");
  assert.throws(
    () => hrm.service.updateEmployee(first.id, { phone: "+8801712345678" }),
    (error: unknown) => code(error) === "EMPLOYEE_TERMINATED"
  );
  assert.throws(
    () =>
      hrm.service.createContract(first.id, {
        type: "permanent",
        startDate: "2027-01-01",
        salary: 100000
      }),
    (error: unknown) => code(error) === "EMPLOYEE_TERMINATED"
  );
});

test("attendance computes hours, late status, overnight shifts and summaries", () => {
  const hrm = createHrmModule({ currency: "USD", lateGraceMinutes: 10 });
  const shift = hrm.service.createShift({
    name: "Day",
    startTime: "09:00",
    endTime: "17:00"
  });
  const employee = hrm.service.createEmployee({
    firstName: "Dana",
    lastName: "Lee",
    shiftId: shift.id
  });
  hrm.service.activateEmployee(employee.id);

  const onTime = hrm.service.recordAttendance({
    employeeId: employee.id,
    date: "2026-03-02",
    checkIn: "09:05",
    checkOut: "17:00"
  });
  assert.equal(onTime.status, "present");
  assert.equal(onTime.hoursWorked, 7.92);

  const late = hrm.service.recordAttendance({
    employeeId: employee.id,
    date: "2026-03-03",
    checkIn: "09:15",
    checkOut: "17:00"
  });
  assert.equal(late.status, "late");

  assert.throws(
    () =>
      hrm.service.recordAttendance({
        employeeId: employee.id,
        date: "2026-03-03",
        checkIn: "09:00",
        checkOut: "17:00"
      }),
    (error: unknown) => code(error) === "DUPLICATE_ATTENDANCE"
  );
  assert.throws(
    () =>
      hrm.service.recordAttendance({
        employeeId: employee.id,
        date: "2026-03-04"
      }),
    (error: unknown) => code(error) === "VALIDATION_ERROR"
  );

  const overnight = hrm.service.recordAttendance({
    employeeId: employee.id,
    date: "2026-03-04",
    checkIn: "22:00",
    checkOut: "06:00"
  });
  assert.equal(overnight.hoursWorked, 8);

  hrm.service.recordAttendance({
    employeeId: employee.id,
    date: "2026-03-05",
    status: "leave"
  });
  hrm.service.recordAttendance({
    employeeId: employee.id,
    date: "2026-03-06",
    status: "holiday"
  });

  const summary = hrm.service.attendanceSummary(employee.id, "2026-03-02", "2026-03-06");
  assert.equal(summary.present, 1);
  assert.equal(summary.late, 2);
  assert.equal(summary.leave, 1);
  assert.equal(summary.holiday, 1);
  assert.equal(summary.totalHours, 23.67);

  const onboarding = hrm.service.createEmployee({ firstName: "New", lastName: "Hire" });
  assert.throws(
    () =>
      hrm.service.recordAttendance({
        employeeId: onboarding.id,
        date: "2026-03-02",
        status: "present"
      }),
    (error: unknown) => code(error) === "EMPLOYEE_NOT_ATTENDABLE"
  );
});

test("leave requests enforce balance, overlap and lifecycle", () => {
  const hrm = createHrmModule({
    currency: "USD",
    leaveEntitlements: { annual: 10, sick: 5, casual: 2, unpaid: 0 }
  });
  const employee = activeEmployee(hrm);

  const annual = hrm.service.requestLeave({
    employeeId: employee.id,
    type: "annual",
    startDate: "2026-03-02",
    endDate: "2026-03-06"
  });
  assert.equal(annual.days, 5);
  assert.equal(annual.status, "pending");

  assert.throws(
    () =>
      hrm.service.requestLeave({
        employeeId: employee.id,
        type: "annual",
        startDate: "2026-03-05",
        endDate: "2026-03-09"
      }),
    (error: unknown) => code(error) === "LEAVE_OVERLAP"
  );
  assert.throws(
    () =>
      hrm.service.requestLeave({
        employeeId: employee.id,
        type: "annual",
        startDate: "2026-03-07",
        endDate: "2026-03-08"
      }),
    (error: unknown) => code(error) === "LEAVE_HAS_NO_WORKING_DAYS"
  );

  const approved = hrm.service.approveLeave(annual.id, "manager");
  assert.equal(approved.status, "approved");
  const balance = hrm.service.leaveBalance(employee.id, 2026);
  assert.equal(balance.rows.find((row) => row.type === "annual")?.approved, 5);
  assert.equal(balance.rows.find((row) => row.type === "annual")?.remaining, 5);

  assert.throws(
    () =>
      hrm.service.requestLeave({
        employeeId: employee.id,
        type: "annual",
        startDate: "2026-04-01",
        endDate: "2026-04-10"
      }),
    (error: unknown) => code(error) === "INSUFFICIENT_LEAVE_BALANCE"
  );

  const sick = hrm.service.requestLeave({
    employeeId: employee.id,
    type: "sick",
    startDate: "2026-04-01",
    endDate: "2026-04-02",
    reason: "flu"
  });
  const rejected = hrm.service.rejectLeave(sick.id, "doctor note missing");
  assert.equal(rejected.status, "rejected");

  const cancelled = hrm.service.cancelLeave(annual.id);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(
    hrm.service.leaveBalance(employee.id, 2026).rows.find((row) => row.type === "annual")
      ?.remaining,
    10
  );

  hrm.service.terminateEmployee(employee.id);
  assert.throws(
    () =>
      hrm.service.requestLeave({
        employeeId: employee.id,
        type: "annual",
        startDate: "2026-05-01",
        endDate: "2026-05-02"
      }),
    (error: unknown) => code(error) === "EMPLOYEE_NOT_ELIGIBLE"
  );
});

test("HRM events and summary", async () => {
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

  const employee = hrm.service.createEmployee(
    { firstName: "Event", lastName: "Employee", email: "event@example.com" },
    "acme"
  );
  hrm.service.activateEmployee(employee.id, "acme");
  const leave = hrm.service.requestLeave(
    {
      employeeId: employee.id,
      type: "annual",
      startDate: "2026-03-02",
      endDate: "2026-03-03"
    },
    "acme"
  );
  hrm.service.approveLeave(leave.id, "manager", "acme");

  const types = bus?.history().map((event) => event.type) ?? [];
  assert.ok(types.includes("hrm.employee.created"));
  assert.ok(types.includes("hrm.employee.activated"));
  assert.ok(types.includes("hrm.leave.requested"));
  assert.ok(types.includes("hrm.leave.approved"));
  const event = bus?.history().find((entry) => entry.type === "hrm.leave.approved");
  assert.equal(event?.tenantId, "acme");
  assert.equal(event?.source, "hrm");

  const summary = hrm.service.summary("acme");
  assert.equal(summary.headcount, 1);
  assert.equal(summary.active, 1);
  assert.equal(summary.departments, 0);
  assert.equal(summary.pendingLeaveRequests, 0);
});

test("HRM state survives a restart", async () => {
  const store = createDurableStore();
  const first = createHrmModule({ currency: "USD", store });
  const firstApp = createApp({ config: config(), modules: [first], logger: silent });
  await firstApp.handle(new Request("http://localhost/api/health"));

  const department = first.service.createDepartment({ name: "Engineering" }, "acme");
  const employee = first.service.createEmployee(
    {
      firstName: "Persisted",
      lastName: "Employee",
      departmentId: department.id
    },
    "acme"
  );
  first.service.activateEmployee(employee.id, "acme");
  const leave = first.service.requestLeave(
    {
      employeeId: employee.id,
      type: "annual",
      startDate: "2026-03-02",
      endDate: "2026-03-03"
    },
    "acme"
  );
  await first.stop?.();

  const second = createHrmModule({ currency: "USD", store });
  const secondApp = createApp({ config: config(), modules: [second], logger: silent });
  await secondApp.handle(new Request("http://localhost/api/health"));

  assert.equal(second.service.getEmployee(employee.id, "acme")?.status, "active");
  assert.equal(second.service.getDepartment(department.id, "acme")?.name, "Engineering");
  assert.equal(second.service.getLeaveRequest(leave.id, "acme")?.days, 2);
  assert.equal(second.service.listEmployees({}, "default").length, 0);
  await second.stop?.();
});
