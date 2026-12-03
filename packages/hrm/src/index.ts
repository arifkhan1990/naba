import {
  createId,
  DEFAULT_TENANT,
  isValidTenantId,
  NabaError,
  normalizeTenantId
} from "@nabasolution/core";
import type { Money, NabaModule, NabaRequest, StateStore } from "@nabasolution/core";
import { json } from "@nabasolution/runtime";

/* -------------------------------------------------------------------------- */
/* Public types                                                               */
/* -------------------------------------------------------------------------- */

export type DepartmentStatus = "active" | "inactive";
export type PositionStatus = "active" | "inactive";
export type EmployeeStatus = "onboarding" | "probation" | "active" | "on_leave" | "terminated";
export type EmploymentType = "full_time" | "part_time" | "contract" | "intern";
export type ContractType = "permanent" | "fixed_term" | "part_time" | "internship";
export type ContractStatus = "active" | "ended" | "terminated";
export type AttendanceStatus = "present" | "late" | "absent" | "leave" | "holiday";
export type AttendanceSource = "manual" | "biometric" | "mobile";
export type LeaveType = "annual" | "sick" | "casual" | "unpaid" | "maternity" | "paternity";
export type LeaveStatus = "pending" | "approved" | "rejected" | "cancelled";

export interface Department {
  id: string;
  tenantId: string;
  name: string;
  code?: string;
  parentId?: string;
  managerEmployeeId?: string;
  status: DepartmentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Position {
  id: string;
  tenantId: string;
  title: string;
  departmentId: string;
  grade?: string;
  status: PositionStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Shift {
  id: string;
  tenantId: string;
  name: string;
  startTime: string;
  endTime: string;
  createdAt: string;
  updatedAt: string;
}

export interface Employee {
  id: string;
  tenantId: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  departmentId?: string;
  positionId?: string;
  managerId?: string;
  shiftId?: string;
  status: EmployeeStatus;
  employmentType: EmploymentType;
  hireDate: string;
  terminationDate?: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmploymentContract {
  id: string;
  tenantId: string;
  employeeId: string;
  type: ContractType;
  startDate: string;
  endDate?: string;
  salary: Money;
  status: ContractStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceRecord {
  id: string;
  tenantId: string;
  employeeId: string;
  date: string;
  checkIn?: string;
  checkOut?: string;
  hoursWorked: number;
  status: AttendanceStatus;
  source: AttendanceSource;
  createdAt: string;
  updatedAt: string;
}

export interface LeaveRequest {
  id: string;
  tenantId: string;
  employeeId: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  days: number;
  status: LeaveStatus;
  reason?: string;
  approvedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateDepartmentInput {
  name: string;
  code?: string;
  parentId?: string;
  managerEmployeeId?: string;
}

export interface UpdateDepartmentInput {
  name?: string;
  code?: string;
  parentId?: string;
  managerEmployeeId?: string;
  status?: DepartmentStatus;
}

export interface CreatePositionInput {
  title: string;
  departmentId: string;
  grade?: string;
}

export interface UpdatePositionInput {
  title?: string;
  departmentId?: string;
  grade?: string;
  status?: PositionStatus;
}

export interface CreateShiftInput {
  name: string;
  startTime: string;
  endTime: string;
}

export interface CreateEmployeeInput {
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  departmentId?: string;
  positionId?: string;
  managerId?: string;
  shiftId?: string;
  employmentType?: EmploymentType;
  hireDate?: string;
}

export interface UpdateEmployeeInput {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  departmentId?: string;
  positionId?: string;
  managerId?: string;
  shiftId?: string;
  employmentType?: EmploymentType;
}

export interface CreateContractInput {
  type: ContractType;
  startDate: string;
  endDate?: string;
  salary: number;
  currency?: string;
}

export interface RecordAttendanceInput {
  employeeId: string;
  date: string;
  checkIn?: string;
  checkOut?: string;
  status?: AttendanceStatus;
  source?: AttendanceSource;
}

export interface RequestLeaveInput {
  employeeId: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  reason?: string;
}

export interface DepartmentFilter {
  q?: string;
  status?: DepartmentStatus;
  parentId?: string;
}

export interface PositionFilter {
  q?: string;
  departmentId?: string;
  status?: PositionStatus;
}

export interface EmployeeFilter {
  q?: string;
  status?: EmployeeStatus;
  departmentId?: string;
  positionId?: string;
}

export interface ContractFilter {
  employeeId?: string;
  status?: ContractStatus;
}

export interface AttendanceFilter {
  employeeId?: string;
  status?: AttendanceStatus;
  from?: string;
  to?: string;
}

export interface LeaveFilter {
  employeeId?: string;
  status?: LeaveStatus;
  type?: LeaveType;
  year?: number;
}

export interface AttendanceSummary {
  employeeId: string;
  from: string;
  to: string;
  present: number;
  late: number;
  absent: number;
  leave: number;
  holiday: number;
  totalHours: number;
}

export interface LeaveBalanceRow {
  type: LeaveType;
  entitlement: number;
  approved: number;
  pending: number;
  remaining: number;
}

export interface LeaveBalance {
  employeeId: string;
  year: number;
  rows: LeaveBalanceRow[];
}

export interface HrmSummary {
  headcount: number;
  active: number;
  onboarding: number;
  onLeave: number;
  terminated: number;
  departments: number;
  pendingLeaveRequests: number;
}

export interface HrmTenantState {
  departments: Department[];
  positions: Position[];
  shifts: Shift[];
  employees: Employee[];
  contracts: EmploymentContract[];
  attendance: AttendanceRecord[];
  leaveRequests: LeaveRequest[];
}

export interface HrmSnapshot {
  version: 1;
  tenants: Record<string, HrmTenantState>;
}

export const HRM_SNAPSHOT_VERSION = 1;
export const HRM_STATE_KEY = "hrm";

export interface HrmService {
  listDepartments(filter?: DepartmentFilter, tenantId?: string): Department[];
  getDepartment(id: string, tenantId?: string): Department | undefined;
  createDepartment(input: CreateDepartmentInput, tenantId?: string): Department;
  updateDepartment(id: string, patch: UpdateDepartmentInput, tenantId?: string): Department;
  archiveDepartment(id: string, tenantId?: string): Department;

  listPositions(filter?: PositionFilter, tenantId?: string): Position[];
  getPosition(id: string, tenantId?: string): Position | undefined;
  createPosition(input: CreatePositionInput, tenantId?: string): Position;
  updatePosition(id: string, patch: UpdatePositionInput, tenantId?: string): Position;
  archivePosition(id: string, tenantId?: string): Position;

  listShifts(tenantId?: string): Shift[];
  getShift(id: string, tenantId?: string): Shift | undefined;
  createShift(input: CreateShiftInput, tenantId?: string): Shift;

  listEmployees(filter?: EmployeeFilter, tenantId?: string): Employee[];
  getEmployee(id: string, tenantId?: string): Employee | undefined;
  createEmployee(input: CreateEmployeeInput, tenantId?: string): Employee;
  updateEmployee(id: string, patch: UpdateEmployeeInput, tenantId?: string): Employee;
  activateEmployee(id: string, tenantId?: string): Employee;
  startProbation(id: string, tenantId?: string): Employee;
  startLeave(id: string, tenantId?: string): Employee;
  endLeave(id: string, tenantId?: string): Employee;
  terminateEmployee(id: string, date?: string, reason?: string, tenantId?: string): Employee;

  listContracts(filter?: ContractFilter, tenantId?: string): EmploymentContract[];
  getContract(id: string, tenantId?: string): EmploymentContract | undefined;
  createContract(employeeId: string, input: CreateContractInput, tenantId?: string): EmploymentContract;
  endContract(id: string, date?: string, tenantId?: string): EmploymentContract;

  listAttendance(filter?: AttendanceFilter, tenantId?: string): AttendanceRecord[];
  getAttendance(id: string, tenantId?: string): AttendanceRecord | undefined;
  recordAttendance(input: RecordAttendanceInput, tenantId?: string): AttendanceRecord;
  attendanceSummary(
    employeeId: string,
    from: string,
    to: string,
    tenantId?: string
  ): AttendanceSummary;

  listLeaveRequests(filter?: LeaveFilter, tenantId?: string): LeaveRequest[];
  getLeaveRequest(id: string, tenantId?: string): LeaveRequest | undefined;
  requestLeave(input: RequestLeaveInput, tenantId?: string): LeaveRequest;
  approveLeave(id: string, approverId: string, tenantId?: string): LeaveRequest;
  rejectLeave(id: string, reason: string, tenantId?: string): LeaveRequest;
  cancelLeave(id: string, tenantId?: string): LeaveRequest;
  leaveBalance(employeeId: string, year?: number, tenantId?: string): LeaveBalance;

  summary(tenantId?: string): HrmSummary;
}

/* -------------------------------------------------------------------------- */
/* Constants                                                                  */
/* -------------------------------------------------------------------------- */

const DEPARTMENT_STATUSES: DepartmentStatus[] = ["active", "inactive"];
const POSITION_STATUSES: PositionStatus[] = ["active", "inactive"];
const EMPLOYEE_STATUSES: EmployeeStatus[] = [
  "onboarding",
  "probation",
  "active",
  "on_leave",
  "terminated"
];
const EMPLOYMENT_TYPES: EmploymentType[] = ["full_time", "part_time", "contract", "intern"];
const CONTRACT_TYPES: ContractType[] = ["permanent", "fixed_term", "part_time", "internship"];
const ATTENDANCE_STATUSES: AttendanceStatus[] = ["present", "late", "absent", "leave", "holiday"];
const ATTENDANCE_SOURCES: AttendanceSource[] = ["manual", "biometric", "mobile"];
const LEAVE_TYPES: LeaveType[] = [
  "annual",
  "sick",
  "casual",
  "unpaid",
  "maternity",
  "paternity"
];
const LEAVE_STATUSES: LeaveStatus[] = ["pending", "approved", "rejected", "cancelled"];

const DEFAULT_LEAVE_ENTITLEMENTS: Record<LeaveType, number> = {
  annual: 20,
  sick: 10,
  casual: 5,
  unpaid: 0,
  maternity: 90,
  paternity: 10
};

const EMPLOYEE_TRANSITIONS: Record<EmployeeStatus, EmployeeStatus[]> = {
  onboarding: ["probation", "active", "terminated"],
  probation: ["active", "terminated"],
  active: ["on_leave", "terminated"],
  on_leave: ["active", "terminated"],
  terminated: []
};

type PersistHook = (snapshot: HrmSnapshot) => void;
type EventSink = (type: string, data: Record<string, unknown>, tenantId: string) => void;

interface TenantHrm {
  departments: Map<string, Department>;
  positions: Map<string, Position>;
  shifts: Map<string, Shift>;
  employees: Map<string, Employee>;
  contracts: Map<string, EmploymentContract>;
  attendance: Map<string, AttendanceRecord>;
  leaveRequests: Map<string, LeaveRequest>;
}

/* -------------------------------------------------------------------------- */
/* Validation helpers                                                         */
/* -------------------------------------------------------------------------- */

function corruptSnapshot(reason: string): NabaError {
  return new NabaError("STORE_CORRUPT", `HRM snapshot is corrupt: ${reason}`, { status: 500 });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new NabaError("VALIDATION_ERROR", `${field} is required`, {
      status: 400,
      details: { field }
    });
  }
  return value.trim();
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new NabaError("VALIDATION_ERROR", `${field} must be a string`, {
      status: 400,
      details: { field }
    });
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function assertEmail(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const email = value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new NabaError("VALIDATION_ERROR", "email is not valid", {
      status: 400,
      details: { field: "email" }
    });
  }
  return email;
}

function assertDate(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new NabaError("VALIDATION_ERROR", `${field} must be YYYY-MM-DD`, {
      status: 400,
      details: { field }
    });
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new NabaError("VALIDATION_ERROR", `${field} must be a valid date`, {
      status: 400,
      details: { field }
    });
  }
  return value;
}

function optionalDate(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return assertDate(value, field);
}

function assertTime(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new NabaError("VALIDATION_ERROR", `${field} must be HH:mm`, {
      status: 400,
      details: { field }
    });
  }
  return value;
}

function optionalTime(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return assertTime(value, field);
}

function assertEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new NabaError("VALIDATION_ERROR", `${field} must be one of ${allowed.join(", ")}`, {
      status: 400,
      details: { field, allowed }
    });
  }
  return value as T;
}

function assertPositiveInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new NabaError("VALIDATION_ERROR", `${field} must be a positive integer`, {
      status: 400,
      details: { field }
    });
  }
  return value;
}

function matches(query: string | undefined, ...values: Array<string | undefined>): boolean {
  if (!query?.trim()) return true;
  const needle = query.trim().toLowerCase();
  return values.some((value) => value?.toLowerCase().includes(needle));
}

function timeToMinutes(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

function hoursBetween(checkIn: string, checkOut: string): number {
  let minutes = timeToMinutes(checkOut) - timeToMinutes(checkIn);
  if (minutes < 0) minutes += 24 * 60;
  return Math.round((minutes / 60) * 100) / 100;
}

function daysBetween(start: string, end: string): number {
  const from = new Date(`${start}T00:00:00.000Z`).getTime();
  const to = new Date(`${end}T00:00:00.000Z`).getTime();
  return Math.round((to - from) / (24 * 60 * 60 * 1000));
}

function workingDaysBetween(start: string, end: string): number {
  let days = 0;
  const cursor = new Date(`${start}T00:00:00.000Z`);
  const last = new Date(`${end}T00:00:00.000Z`);
  while (cursor.getTime() <= last.getTime()) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) days += 1;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

function overlap(
  firstStart: string,
  firstEnd: string,
  secondStart: string,
  secondEnd: string
): boolean {
  return firstStart <= secondEnd && secondStart <= firstEnd;
}

function cloneDepartment(value: Department): Department {
  return { ...value };
}

function clonePosition(value: Position): Position {
  return { ...value };
}

function cloneShift(value: Shift): Shift {
  return { ...value };
}

function cloneEmployee(value: Employee): Employee {
  return { ...value };
}

function cloneContract(value: EmploymentContract): EmploymentContract {
  return { ...value, salary: { ...value.salary } };
}

function cloneAttendance(value: AttendanceRecord): AttendanceRecord {
  return { ...value };
}

function cloneLeave(value: LeaveRequest): LeaveRequest {
  return { ...value };
}

/* -------------------------------------------------------------------------- */
/* Service implementation                                                     */
/* -------------------------------------------------------------------------- */

class HrmServiceImpl implements HrmService {
  private readonly tenants = new Map<string, TenantHrm>();
  private readonly currency: string;
  private readonly leaveEntitlements: Record<LeaveType, number>;
  private readonly lateGraceMinutes: number;
  private eventSink: EventSink | undefined;
  private persistHook: PersistHook | undefined;

  constructor(options: HrmModuleOptions) {
    this.currency = normalizeCurrency(options.currency ?? "USD");
    this.leaveEntitlements = { ...DEFAULT_LEAVE_ENTITLEMENTS, ...(options.leaveEntitlements ?? {}) };
    this.lateGraceMinutes = options.lateGraceMinutes ?? 15;
    if (!Number.isInteger(this.lateGraceMinutes) || this.lateGraceMinutes < 0) {
      throw new NabaError("HRM_CONFIG_INVALID", "lateGraceMinutes must be a non-negative integer");
    }
    this.tenants.set(DEFAULT_TENANT, this.createTenant());
  }

  /* Departments ------------------------------------------------------------ */

  listDepartments(filter: DepartmentFilter = {}, tenantId?: string): Department[] {
    if (filter.status !== undefined) assertEnum(filter.status, DEPARTMENT_STATUSES, "status");
    return [...this.tenant(tenantId).departments.values()]
      .filter(
        (department) =>
          (filter.status === undefined || department.status === filter.status) &&
          (filter.parentId === undefined || department.parentId === filter.parentId) &&
          matches(filter.q, department.name, department.code)
      )
      .map(cloneDepartment)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  getDepartment(id: string, tenantId?: string): Department | undefined {
    const department = this.tenant(tenantId).departments.get(id);
    return department ? cloneDepartment(department) : undefined;
  }

  createDepartment(input: CreateDepartmentInput, tenantId?: string): Department {
    const tenant = normalizeTenantId(tenantId);
    const name = requiredString(input?.name, "name");
    const parentId = optionalString(input.parentId, "parentId");
    if (parentId) this.requireDepartment(parentId, tenant);
    const managerEmployeeId = optionalString(input.managerEmployeeId, "managerEmployeeId");
    if (managerEmployeeId) this.requireEmployee(managerEmployeeId, tenant);
    const now = new Date().toISOString();
    const department: Department = {
      id: createId("dept"),
      tenantId: tenant,
      name,
      code: optionalString(input.code, "code"),
      parentId,
      managerEmployeeId,
      status: "active",
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).departments.set(department.id, department);
    this.emit("hrm.department.created", { departmentId: department.id, name }, tenant);
    this.persist();
    return cloneDepartment(department);
  }

  updateDepartment(id: string, patch: UpdateDepartmentInput, tenantId?: string): Department {
    const tenant = normalizeTenantId(tenantId);
    const department = this.requireDepartment(id, tenant);
    if (patch.name !== undefined) department.name = requiredString(patch.name, "name");
    if (patch.code !== undefined) department.code = optionalString(patch.code, "code");
    if (patch.parentId !== undefined) {
      const parentId = optionalString(patch.parentId, "parentId");
      if (parentId) {
        this.requireDepartment(parentId, tenant);
        this.assertDepartmentCycle(department.id, parentId, tenant);
      }
      department.parentId = parentId;
    }
    if (patch.managerEmployeeId !== undefined) {
      const managerId = optionalString(patch.managerEmployeeId, "managerEmployeeId");
      if (managerId) this.requireEmployee(managerId, tenant);
      department.managerEmployeeId = managerId;
    }
    if (patch.status !== undefined) {
      const status = assertEnum(patch.status, DEPARTMENT_STATUSES, "status");
      if (status === "inactive") this.assertNoActiveEmployeesInDepartment(id, tenant);
      department.status = status;
    }
    department.updatedAt = new Date().toISOString();
    this.persist();
    return cloneDepartment(department);
  }

  archiveDepartment(id: string, tenantId?: string): Department {
    return this.updateDepartment(id, { status: "inactive" }, tenantId);
  }

  /* Positions -------------------------------------------------------------- */

  listPositions(filter: PositionFilter = {}, tenantId?: string): Position[] {
    if (filter.status !== undefined) assertEnum(filter.status, POSITION_STATUSES, "status");
    return [...this.tenant(tenantId).positions.values()]
      .filter(
        (position) =>
          (filter.status === undefined || position.status === filter.status) &&
          (filter.departmentId === undefined || position.departmentId === filter.departmentId) &&
          matches(filter.q, position.title, position.grade)
      )
      .map(clonePosition)
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  getPosition(id: string, tenantId?: string): Position | undefined {
    const position = this.tenant(tenantId).positions.get(id);
    return position ? clonePosition(position) : undefined;
  }

  createPosition(input: CreatePositionInput, tenantId?: string): Position {
    const tenant = normalizeTenantId(tenantId);
    const title = requiredString(input?.title, "title");
    const departmentId = requiredString(input.departmentId, "departmentId");
    this.requireDepartment(departmentId, tenant);
    const now = new Date().toISOString();
    const position: Position = {
      id: createId("pos"),
      tenantId: tenant,
      title,
      departmentId,
      grade: optionalString(input.grade, "grade"),
      status: "active",
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).positions.set(position.id, position);
    this.emit("hrm.position.created", { positionId: position.id, title }, tenant);
    this.persist();
    return clonePosition(position);
  }

  updatePosition(id: string, patch: UpdatePositionInput, tenantId?: string): Position {
    const tenant = normalizeTenantId(tenantId);
    const position = this.requirePosition(id, tenant);
    if (patch.title !== undefined) position.title = requiredString(patch.title, "title");
    if (patch.departmentId !== undefined) {
      const departmentId = requiredString(patch.departmentId, "departmentId");
      this.requireDepartment(departmentId, tenant);
      position.departmentId = departmentId;
    }
    if (patch.grade !== undefined) position.grade = optionalString(patch.grade, "grade");
    if (patch.status !== undefined) {
      const status = assertEnum(patch.status, POSITION_STATUSES, "status");
      if (status === "inactive") this.assertNoActiveEmployeesInPosition(id, tenant);
      position.status = status;
    }
    position.updatedAt = new Date().toISOString();
    this.persist();
    return clonePosition(position);
  }

  archivePosition(id: string, tenantId?: string): Position {
    return this.updatePosition(id, { status: "inactive" }, tenantId);
  }

  /* Shifts ----------------------------------------------------------------- */

  listShifts(tenantId?: string): Shift[] {
    return [...this.tenant(tenantId).shifts.values()]
      .map(cloneShift)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  getShift(id: string, tenantId?: string): Shift | undefined {
    const shift = this.tenant(tenantId).shifts.get(id);
    return shift ? cloneShift(shift) : undefined;
  }

  createShift(input: CreateShiftInput, tenantId?: string): Shift {
    const tenant = normalizeTenantId(tenantId);
    const name = requiredString(input?.name, "name");
    const startTime = assertTime(input.startTime, "startTime");
    const endTime = assertTime(input.endTime, "endTime");
    const now = new Date().toISOString();
    const shift: Shift = {
      id: createId("shf"),
      tenantId: tenant,
      name,
      startTime,
      endTime,
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).shifts.set(shift.id, shift);
    this.emit("hrm.shift.created", { shiftId: shift.id, name }, tenant);
    this.persist();
    return cloneShift(shift);
  }

  /* Employees -------------------------------------------------------------- */

  listEmployees(filter: EmployeeFilter = {}, tenantId?: string): Employee[] {
    if (filter.status !== undefined) assertEnum(filter.status, EMPLOYEE_STATUSES, "status");
    return [...this.tenant(tenantId).employees.values()]
      .filter(
        (employee) =>
          (filter.status === undefined || employee.status === filter.status) &&
          (filter.departmentId === undefined || employee.departmentId === filter.departmentId) &&
          (filter.positionId === undefined || employee.positionId === filter.positionId) &&
          matches(
            filter.q,
            employee.firstName,
            employee.lastName,
            employee.email,
            employee.employeeNumber
          )
      )
      .map(cloneEmployee)
      .sort((a, b) => a.employeeNumber.localeCompare(b.employeeNumber));
  }

  getEmployee(id: string, tenantId?: string): Employee | undefined {
    const employee = this.tenant(tenantId).employees.get(id);
    return employee ? cloneEmployee(employee) : undefined;
  }

  createEmployee(input: CreateEmployeeInput, tenantId?: string): Employee {
    const tenant = normalizeTenantId(tenantId);
    const firstName = requiredString(input?.firstName, "firstName");
    const lastName = requiredString(input.lastName, "lastName");
    const email = assertEmail(optionalString(input.email, "email"));
    this.assertUniqueEmployeeEmail(email, undefined, tenant);
    const departmentId = optionalString(input.departmentId, "departmentId");
    if (departmentId) this.requireDepartment(departmentId, tenant);
    const positionId = optionalString(input.positionId, "positionId");
    if (positionId) this.requirePosition(positionId, tenant);
    const managerId = optionalString(input.managerId, "managerId");
    if (managerId) this.requireEmployee(managerId, tenant);
    const shiftId = optionalString(input.shiftId, "shiftId");
    if (shiftId) this.requireShift(shiftId, tenant);
    const employmentType = input.employmentType ?? "full_time";
    assertEnum(employmentType, EMPLOYMENT_TYPES, "employmentType");
    const now = new Date().toISOString();
    const employee: Employee = {
      id: createId("emp"),
      tenantId: tenant,
      employeeNumber: this.nextEmployeeNumber(tenant),
      firstName,
      lastName,
      email,
      phone: optionalString(input.phone, "phone"),
      departmentId,
      positionId,
      managerId,
      shiftId,
      status: "onboarding",
      employmentType,
      hireDate: optionalDate(input.hireDate, "hireDate") ?? now.slice(0, 10),
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).employees.set(employee.id, employee);
    this.emit(
      "hrm.employee.created",
      {
        employeeId: employee.id,
        employeeNumber: employee.employeeNumber,
        name: `${employee.firstName} ${employee.lastName}`
      },
      tenant
    );
    this.persist();
    return cloneEmployee(employee);
  }

  updateEmployee(id: string, patch: UpdateEmployeeInput, tenantId?: string): Employee {
    const tenant = normalizeTenantId(tenantId);
    const employee = this.requireEmployee(id, tenant);
    if (employee.status === "terminated") {
      throw new NabaError("EMPLOYEE_TERMINATED", `Employee ${id} has been terminated`, {
        status: 409
      });
    }
    if (patch.firstName !== undefined) employee.firstName = requiredString(patch.firstName, "firstName");
    if (patch.lastName !== undefined) employee.lastName = requiredString(patch.lastName, "lastName");
    if (patch.email !== undefined) {
      const email = assertEmail(optionalString(patch.email, "email"));
      this.assertUniqueEmployeeEmail(email, employee.id, tenant);
      employee.email = email;
    }
    if (patch.phone !== undefined) employee.phone = optionalString(patch.phone, "phone");
    if (patch.departmentId !== undefined) {
      const departmentId = optionalString(patch.departmentId, "departmentId");
      if (departmentId) this.requireDepartment(departmentId, tenant);
      employee.departmentId = departmentId;
    }
    if (patch.positionId !== undefined) {
      const positionId = optionalString(patch.positionId, "positionId");
      if (positionId) this.requirePosition(positionId, tenant);
      employee.positionId = positionId;
    }
    if (patch.managerId !== undefined) {
      const managerId = optionalString(patch.managerId, "managerId");
      if (managerId) {
        this.requireEmployee(managerId, tenant);
        this.assertManagerCycle(employee.id, managerId, tenant);
      }
      employee.managerId = managerId;
    }
    if (patch.shiftId !== undefined) {
      const shiftId = optionalString(patch.shiftId, "shiftId");
      if (shiftId) this.requireShift(shiftId, tenant);
      employee.shiftId = shiftId;
    }
    if (patch.employmentType !== undefined) {
      employee.employmentType = assertEnum(
        patch.employmentType,
        EMPLOYMENT_TYPES,
        "employmentType"
      );
    }
    employee.updatedAt = new Date().toISOString();
    this.emit(
      "hrm.employee.updated",
      { employeeId: employee.id, employeeNumber: employee.employeeNumber },
      tenant
    );
    this.persist();
    return cloneEmployee(employee);
  }

  activateEmployee(id: string, tenantId?: string): Employee {
    const employee = this.requireEmployee(id, normalizeTenantId(tenantId));
    if (employee.status === "active") return cloneEmployee(employee);
    if (!EMPLOYEE_TRANSITIONS[employee.status].includes("active")) {
      throw new NabaError(
        "INVALID_EMPLOYEE_STATE",
        `Employee ${id} cannot move from ${employee.status} to active`,
        { status: 409 }
      );
    }
    employee.status = "active";
    employee.updatedAt = new Date().toISOString();
    this.emit(
      "hrm.employee.activated",
      { employeeId: employee.id, employeeNumber: employee.employeeNumber },
      employee.tenantId
    );
    this.persist();
    return cloneEmployee(employee);
  }

  startProbation(id: string, tenantId?: string): Employee {
    return this.transitionEmployee(id, "probation", tenantId);
  }

  startLeave(id: string, tenantId?: string): Employee {
    return this.transitionEmployee(id, "on_leave", tenantId);
  }

  endLeave(id: string, tenantId?: string): Employee {
    return this.transitionEmployee(id, "active", tenantId);
  }

  terminateEmployee(id: string, date?: string, reason?: string, tenantId?: string): Employee {
    const tenant = normalizeTenantId(tenantId);
    const employee = this.requireEmployee(id, tenant);
    if (employee.status === "terminated") return cloneEmployee(employee);
    const terminationDate = optionalDate(date, "date") ?? new Date().toISOString().slice(0, 10);
    employee.status = "terminated";
    employee.terminationDate = terminationDate;
    employee.updatedAt = new Date().toISOString();
    for (const contract of this.tenant(tenant).contracts.values()) {
      if (contract.employeeId === id && contract.status === "active") {
        contract.status = "terminated";
        contract.endDate = terminationDate;
        contract.updatedAt = employee.updatedAt;
        this.emit(
          "hrm.contract.ended",
          { contractId: contract.id, employeeId: id, reason: "termination" },
          tenant
        );
      }
    }
    this.emit(
      "hrm.employee.terminated",
      {
        employeeId: employee.id,
        employeeNumber: employee.employeeNumber,
        terminationDate,
        reason: optionalString(reason, "reason") ?? null
      },
      tenant
    );
    this.persist();
    return cloneEmployee(employee);
  }

  /* Contracts -------------------------------------------------------------- */

  listContracts(filter: ContractFilter = {}, tenantId?: string): EmploymentContract[] {
    if (filter.status !== undefined) {
      assertEnum(filter.status, ["active", "ended", "terminated"], "status");
    }
    return [...this.tenant(tenantId).contracts.values()]
      .filter(
        (contract) =>
          (filter.employeeId === undefined || contract.employeeId === filter.employeeId) &&
          (filter.status === undefined || contract.status === filter.status)
      )
      .map(cloneContract)
      .sort((a, b) => b.startDate.localeCompare(a.startDate));
  }

  getContract(id: string, tenantId?: string): EmploymentContract | undefined {
    const contract = this.tenant(tenantId).contracts.get(id);
    return contract ? cloneContract(contract) : undefined;
  }

  createContract(
    employeeId: string,
    input: CreateContractInput,
    tenantId?: string
  ): EmploymentContract {
    const tenant = normalizeTenantId(tenantId);
    const employee = this.requireEmployee(employeeId, tenant);
    if (employee.status === "terminated") {
      throw new NabaError("EMPLOYEE_TERMINATED", `Employee ${employeeId} has been terminated`, {
        status: 409
      });
    }
    const active = [...this.tenant(tenant).contracts.values()].find(
      (contract) => contract.employeeId === employeeId && contract.status === "active"
    );
    if (active) {
      throw new NabaError(
        "ACTIVE_CONTRACT_EXISTS",
        `Employee ${employeeId} already has active contract ${active.id}`,
        { status: 409, details: { contractId: active.id } }
      );
    }
    const type = assertEnum(input?.type, CONTRACT_TYPES, "type");
    const startDate = assertDate(input.startDate, "startDate");
    const endDate = optionalDate(input.endDate, "endDate");
    if (endDate && endDate <= startDate) {
      throw new NabaError("VALIDATION_ERROR", "endDate must be after startDate", {
        status: 400
      });
    }
    const salary = this.normalizeMoney(input.salary, input.currency);
    const now = new Date().toISOString();
    const contract: EmploymentContract = {
      id: createId("ctr"),
      tenantId: tenant,
      employeeId,
      type,
      startDate,
      endDate,
      salary,
      status: "active",
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).contracts.set(contract.id, contract);
    this.emit(
      "hrm.contract.created",
      { contractId: contract.id, employeeId, salary: salary.amount, currency: salary.currency },
      tenant
    );
    this.persist();
    return cloneContract(contract);
  }

  endContract(id: string, date?: string, tenantId?: string): EmploymentContract {
    const tenant = normalizeTenantId(tenantId);
    const contract = this.requireContract(id, tenant);
    if (contract.status !== "active") return cloneContract(contract);
    contract.status = "ended";
    contract.endDate = optionalDate(date, "date") ?? new Date().toISOString().slice(0, 10);
    contract.updatedAt = new Date().toISOString();
    this.emit(
      "hrm.contract.ended",
      { contractId: contract.id, employeeId: contract.employeeId },
      tenant
    );
    this.persist();
    return cloneContract(contract);
  }

  /* Attendance ------------------------------------------------------------- */

  listAttendance(filter: AttendanceFilter = {}, tenantId?: string): AttendanceRecord[] {
    if (filter.status !== undefined) assertEnum(filter.status, ATTENDANCE_STATUSES, "status");
    const from = filter.from === undefined ? undefined : assertDate(filter.from, "from");
    const to = filter.to === undefined ? undefined : assertDate(filter.to, "to");
    return [...this.tenant(tenantId).attendance.values()]
      .filter(
        (record) =>
          (filter.employeeId === undefined || record.employeeId === filter.employeeId) &&
          (filter.status === undefined || record.status === filter.status) &&
          (from === undefined || record.date >= from) &&
          (to === undefined || record.date <= to)
      )
      .map(cloneAttendance)
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  getAttendance(id: string, tenantId?: string): AttendanceRecord | undefined {
    const record = this.tenant(tenantId).attendance.get(id);
    return record ? cloneAttendance(record) : undefined;
  }

  recordAttendance(input: RecordAttendanceInput, tenantId?: string): AttendanceRecord {
    const tenant = normalizeTenantId(tenantId);
    const employeeId = requiredString(input?.employeeId, "employeeId");
    const employee = this.requireEmployee(employeeId, tenant);
    if (employee.status === "terminated" || employee.status === "onboarding") {
      throw new NabaError(
        "EMPLOYEE_NOT_ATTENDABLE",
        `Employee ${employeeId} is ${employee.status}`,
        { status: 409 }
      );
    }
    const date = assertDate(input.date, "date");
    const existing = [...this.tenant(tenant).attendance.values()].find(
      (record) => record.employeeId === employeeId && record.date === date
    );
    if (existing) {
      throw new NabaError(
        "DUPLICATE_ATTENDANCE",
        `Attendance for ${employeeId} on ${date} already exists`,
        { status: 409, details: { attendanceId: existing.id } }
      );
    }
    const checkIn = optionalTime(input.checkIn, "checkIn");
    const checkOut = optionalTime(input.checkOut, "checkOut");
    if (checkIn && checkOut && checkIn === checkOut) {
      throw new NabaError("VALIDATION_ERROR", "checkIn and checkOut cannot be equal", {
        status: 400
      });
    }
    const source = input.source ?? "manual";
    assertEnum(source, ATTENDANCE_SOURCES, "source");
    let status: AttendanceStatus;
    if (input.status !== undefined) {
      status = assertEnum(input.status, ATTENDANCE_STATUSES, "status");
    } else if (checkIn && checkOut) {
      const shift = employee.shiftId
        ? this.tenant(tenant).shifts.get(employee.shiftId)
        : undefined;
      const late =
        shift !== undefined &&
        timeToMinutes(checkIn) > timeToMinutes(shift.startTime) + this.lateGraceMinutes;
      status = late ? "late" : "present";
    } else {
      throw new NabaError(
        "VALIDATION_ERROR",
        "status is required when checkIn/checkOut are missing",
        { status: 400 }
      );
    }
    const hoursWorked = checkIn && checkOut ? hoursBetween(checkIn, checkOut) : 0;
    const now = new Date().toISOString();
    const record: AttendanceRecord = {
      id: createId("att"),
      tenantId: tenant,
      employeeId,
      date,
      checkIn,
      checkOut,
      hoursWorked,
      status,
      source,
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).attendance.set(record.id, record);
    this.emit(
      "hrm.attendance.recorded",
      { attendanceId: record.id, employeeId, date, status, hoursWorked },
      tenant
    );
    this.persist();
    return cloneAttendance(record);
  }

  attendanceSummary(
    employeeId: string,
    from: string,
    to: string,
    tenantId?: string
  ): AttendanceSummary {
    const tenant = normalizeTenantId(tenantId);
    this.requireEmployee(employeeId, tenant);
    const start = assertDate(from, "from");
    const end = assertDate(to, "to");
    if (end < start) {
      throw new NabaError("VALIDATION_ERROR", "to must be on or after from", { status: 400 });
    }
    const records = [...this.tenant(tenant).attendance.values()].filter(
      (record) =>
        record.employeeId === employeeId && record.date >= start && record.date <= end
    );
    const count = (status: AttendanceStatus): number =>
      records.filter((record) => record.status === status).length;
    return {
      employeeId,
      from: start,
      to: end,
      present: count("present"),
      late: count("late"),
      absent: count("absent"),
      leave: count("leave"),
      holiday: count("holiday"),
      totalHours: Math.round(records.reduce((total, record) => total + record.hoursWorked, 0) * 100) / 100
    };
  }

  /* Leave ------------------------------------------------------------------ */

  listLeaveRequests(filter: LeaveFilter = {}, tenantId?: string): LeaveRequest[] {
    if (filter.status !== undefined) assertEnum(filter.status, LEAVE_STATUSES, "status");
    if (filter.type !== undefined) assertEnum(filter.type, LEAVE_TYPES, "type");
    return [...this.tenant(tenantId).leaveRequests.values()]
      .filter(
        (request) =>
          (filter.employeeId === undefined || request.employeeId === filter.employeeId) &&
          (filter.status === undefined || request.status === filter.status) &&
          (filter.type === undefined || request.type === filter.type) &&
          (filter.year === undefined || Number(request.startDate.slice(0, 4)) === filter.year)
      )
      .map(cloneLeave)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getLeaveRequest(id: string, tenantId?: string): LeaveRequest | undefined {
    const request = this.tenant(tenantId).leaveRequests.get(id);
    return request ? cloneLeave(request) : undefined;
  }

  requestLeave(input: RequestLeaveInput, tenantId?: string): LeaveRequest {
    const tenant = normalizeTenantId(tenantId);
    const employeeId = requiredString(input?.employeeId, "employeeId");
    const employee = this.requireEmployee(employeeId, tenant);
    if (employee.status !== "active" && employee.status !== "probation") {
      throw new NabaError(
        "EMPLOYEE_NOT_ELIGIBLE",
        `Employee ${employeeId} is ${employee.status} and cannot request leave`,
        { status: 409 }
      );
    }
    const type = assertEnum(input.type, LEAVE_TYPES, "type");
    const startDate = assertDate(input.startDate, "startDate");
    const endDate = assertDate(input.endDate, "endDate");
    if (endDate < startDate) {
      throw new NabaError("VALIDATION_ERROR", "endDate must be on or after startDate", {
        status: 400
      });
    }
    const days = workingDaysBetween(startDate, endDate);
    if (days <= 0) {
      throw new NabaError(
        "LEAVE_HAS_NO_WORKING_DAYS",
        "The requested range contains no working days",
        { status: 422 }
      );
    }
    const conflict = [...this.tenant(tenant).leaveRequests.values()].find(
      (request) =>
        request.employeeId === employeeId &&
        (request.status === "pending" || request.status === "approved") &&
        overlap(startDate, endDate, request.startDate, request.endDate)
    );
    if (conflict) {
      throw new NabaError(
        "LEAVE_OVERLAP",
        `Leave overlaps request ${conflict.id} (${conflict.startDate} to ${conflict.endDate})`,
        { status: 409, details: { requestId: conflict.id } }
      );
    }
    const balance = this.leaveBalance(employeeId, Number(startDate.slice(0, 4)), tenant);
    const row = balance.rows.find((entry) => entry.type === type);
    if (row && row.remaining < days && type !== "unpaid") {
      throw new NabaError(
        "INSUFFICIENT_LEAVE_BALANCE",
        `Only ${row.remaining} day(s) of ${type} leave remain`,
        { status: 422, details: { remaining: row.remaining, requested: days } }
      );
    }
    const now = new Date().toISOString();
    const request: LeaveRequest = {
      id: createId("lv"),
      tenantId: tenant,
      employeeId,
      type,
      startDate,
      endDate,
      days,
      status: "pending",
      reason: optionalString(input.reason, "reason"),
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).leaveRequests.set(request.id, request);
    this.emit(
      "hrm.leave.requested",
      { leaveRequestId: request.id, employeeId, type, days },
      tenant
    );
    this.persist();
    return cloneLeave(request);
  }

  approveLeave(id: string, approverId: string, tenantId?: string): LeaveRequest {
    const request = this.requireLeave(id, normalizeTenantId(tenantId));
    const approver = requiredString(approverId, "approverId");
    if (request.status === "approved") return cloneLeave(request);
    if (request.status !== "pending") {
      throw new NabaError("INVALID_LEAVE_STATE", `Leave ${id} is ${request.status}`, {
        status: 409
      });
    }
    request.status = "approved";
    request.approvedBy = approver;
    request.updatedAt = new Date().toISOString();
    this.emit(
      "hrm.leave.approved",
      { leaveRequestId: request.id, employeeId: request.employeeId, approverId: approver },
      request.tenantId
    );
    this.persist();
    return cloneLeave(request);
  }

  rejectLeave(id: string, reason: string, tenantId?: string): LeaveRequest {
    const request = this.requireLeave(id, normalizeTenantId(tenantId));
    const rejection = requiredString(reason, "reason");
    if (request.status === "rejected") return cloneLeave(request);
    if (request.status !== "pending") {
      throw new NabaError("INVALID_LEAVE_STATE", `Leave ${id} is ${request.status}`, {
        status: 409
      });
    }
    request.status = "rejected";
    request.reason = request.reason
      ? `${request.reason} · rejected: ${rejection}`
      : `rejected: ${rejection}`;
    request.updatedAt = new Date().toISOString();
    this.emit(
      "hrm.leave.rejected",
      { leaveRequestId: request.id, employeeId: request.employeeId, reason: rejection },
      request.tenantId
    );
    this.persist();
    return cloneLeave(request);
  }

  cancelLeave(id: string, tenantId?: string): LeaveRequest {
    const request = this.requireLeave(id, normalizeTenantId(tenantId));
    if (request.status === "cancelled") return cloneLeave(request);
    if (request.status === "rejected") {
      throw new NabaError("INVALID_LEAVE_STATE", `Leave ${id} is rejected`, { status: 409 });
    }
    request.status = "cancelled";
    request.updatedAt = new Date().toISOString();
    this.emit(
      "hrm.leave.cancelled",
      { leaveRequestId: request.id, employeeId: request.employeeId },
      request.tenantId
    );
    this.persist();
    return cloneLeave(request);
  }

  leaveBalance(employeeId: string, year?: number, tenantId?: string): LeaveBalance {
    const tenant = normalizeTenantId(tenantId);
    this.requireEmployee(employeeId, tenant);
    const targetYear = year ?? new Date().getUTCFullYear();
    if (!Number.isInteger(targetYear) || targetYear < 2000 || targetYear > 2200) {
      throw new NabaError("VALIDATION_ERROR", "year must be a four-digit year", {
        status: 400
      });
    }
    const requests = [...this.tenant(tenant).leaveRequests.values()].filter(
      (request) =>
        request.employeeId === employeeId &&
        Number(request.startDate.slice(0, 4)) === targetYear
    );
    const rows = LEAVE_TYPES.map((type) => {
      const approved = requests
        .filter((request) => request.type === type && request.status === "approved")
        .reduce((total, request) => total + request.days, 0);
      const pending = requests
        .filter((request) => request.type === type && request.status === "pending")
        .reduce((total, request) => total + request.days, 0);
      const entitlement = this.leaveEntitlements[type] ?? 0;
      return {
        type,
        entitlement,
        approved,
        pending,
        remaining: Math.max(0, entitlement - approved - pending)
      };
    });
    return { employeeId, year: targetYear, rows };
  }

  summary(tenantId?: string): HrmSummary {
    const state = this.tenant(tenantId);
    const employees = [...state.employees.values()];
    return {
      headcount: employees.filter((employee) => employee.status !== "terminated").length,
      active: employees.filter((employee) => employee.status === "active").length,
      onboarding: employees.filter((employee) => employee.status === "onboarding").length,
      onLeave: employees.filter((employee) => employee.status === "on_leave").length,
      terminated: employees.filter((employee) => employee.status === "terminated").length,
      departments: [...state.departments.values()].filter(
        (department) => department.status === "active"
      ).length,
      pendingLeaveRequests: [...state.leaveRequests.values()].filter(
        (request) => request.status === "pending"
      ).length
    };
  }

  /* Persistence / events --------------------------------------------------- */

  setEventSink(sink: EventSink): void {
    this.eventSink = sink;
  }

  setPersistence(hook: PersistHook | undefined): void {
    this.persistHook = hook;
  }

  snapshot(): HrmSnapshot {
    const tenants: Record<string, HrmTenantState> = {};
    for (const [tenant, state] of this.tenants) {
      tenants[tenant] = {
        departments: [...state.departments.values()].map(cloneDepartment),
        positions: [...state.positions.values()].map(clonePosition),
        shifts: [...state.shifts.values()].map(cloneShift),
        employees: [...state.employees.values()].map(cloneEmployee),
        contracts: [...state.contracts.values()].map(cloneContract),
        attendance: [...state.attendance.values()].map(cloneAttendance),
        leaveRequests: [...state.leaveRequests.values()].map(cloneLeave)
      };
    }
    return { version: HRM_SNAPSHOT_VERSION, tenants };
  }

  restore(snapshot: unknown): void {
    if (!isPlainObject(snapshot)) throw corruptSnapshot("expected an object");
    if (snapshot.version !== HRM_SNAPSHOT_VERSION) {
      throw new NabaError(
        "STORE_VERSION_UNSUPPORTED",
        `HRM snapshot version ${String(snapshot.version)} is not supported`,
        { status: 500, details: { found: snapshot.version, supported: HRM_SNAPSHOT_VERSION } }
      );
    }
    if (!isPlainObject(snapshot.tenants)) throw corruptSnapshot("tenants must be an object");
    const next = new Map<string, TenantHrm>();
    for (const [tenant, raw] of Object.entries(snapshot.tenants)) {
      if (!isValidTenantId(tenant)) throw corruptSnapshot(`invalid tenant key "${tenant}"`);
      if (!isPlainObject(raw)) throw corruptSnapshot(`invalid tenant "${tenant}"`);
      next.set(tenant, this.parseTenant(tenant, raw));
    }
    this.tenants.clear();
    for (const [tenant, state] of next) this.tenants.set(tenant, state);
  }

  /* Internals -------------------------------------------------------------- */

  private parseTenant(tenant: string, raw: Record<string, unknown>): TenantHrm {
    const state = this.createTenant();
    for (const value of this.requireArray(raw.departments, "departments")) {
      const department = parseDepartment(value, tenant);
      if (state.departments.has(department.id)) throw corruptSnapshot(`duplicate department ${department.id}`);
      state.departments.set(department.id, department);
    }
    for (const value of this.requireArray(raw.positions, "positions")) {
      const position = parsePosition(value, tenant);
      if (state.positions.has(position.id)) throw corruptSnapshot(`duplicate position ${position.id}`);
      if (!state.departments.has(position.departmentId)) {
        throw corruptSnapshot(`position ${position.id} references missing department`);
      }
      state.positions.set(position.id, position);
    }
    for (const value of this.requireArray(raw.shifts, "shifts")) {
      const shift = parseShift(value, tenant);
      if (state.shifts.has(shift.id)) throw corruptSnapshot(`duplicate shift ${shift.id}`);
      state.shifts.set(shift.id, shift);
    }
    for (const value of this.requireArray(raw.employees, "employees")) {
      const employee = parseEmployee(value, tenant);
      if (state.employees.has(employee.id)) throw corruptSnapshot(`duplicate employee ${employee.id}`);
      if (employee.departmentId && !state.departments.has(employee.departmentId)) {
        throw corruptSnapshot(`employee ${employee.id} references missing department`);
      }
      if (employee.positionId && !state.positions.has(employee.positionId)) {
        throw corruptSnapshot(`employee ${employee.id} references missing position`);
      }
      state.employees.set(employee.id, employee);
    }
    for (const value of this.requireArray(raw.contracts, "contracts")) {
      const contract = parseContract(value, tenant);
      if (state.contracts.has(contract.id)) throw corruptSnapshot(`duplicate contract ${contract.id}`);
      if (!state.employees.has(contract.employeeId)) {
        throw corruptSnapshot(`contract ${contract.id} references missing employee`);
      }
      state.contracts.set(contract.id, contract);
    }
    for (const value of this.requireArray(raw.attendance, "attendance")) {
      const record = parseAttendance(value, tenant);
      if (state.attendance.has(record.id)) throw corruptSnapshot(`duplicate attendance ${record.id}`);
      if (!state.employees.has(record.employeeId)) {
        throw corruptSnapshot(`attendance ${record.id} references missing employee`);
      }
      state.attendance.set(record.id, record);
    }
    for (const value of this.requireArray(raw.leaveRequests, "leaveRequests")) {
      const request = parseLeave(value, tenant);
      if (state.leaveRequests.has(request.id)) throw corruptSnapshot(`duplicate leave ${request.id}`);
      if (!state.employees.has(request.employeeId)) {
        throw corruptSnapshot(`leave ${request.id} references missing employee`);
      }
      state.leaveRequests.set(request.id, request);
    }
    return state;
  }

  private requireArray(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) throw corruptSnapshot(`${field} must be an array`);
    return value;
  }

  private tenant(tenantId?: string): TenantHrm {
    const id = normalizeTenantId(tenantId);
    let state = this.tenants.get(id);
    if (!state) {
      state = this.createTenant();
      this.tenants.set(id, state);
    }
    return state;
  }

  private createTenant(): TenantHrm {
    return {
      departments: new Map(),
      positions: new Map(),
      shifts: new Map(),
      employees: new Map(),
      contracts: new Map(),
      attendance: new Map(),
      leaveRequests: new Map()
    };
  }

  private requireDepartment(id: string, tenant: string): Department {
    const department = this.tenant(tenant).departments.get(id);
    if (!department) {
      throw new NabaError("DEPARTMENT_NOT_FOUND", `Department ${id} not found`, { status: 404 });
    }
    return department;
  }

  private requirePosition(id: string, tenant: string): Position {
    const position = this.tenant(tenant).positions.get(id);
    if (!position) {
      throw new NabaError("POSITION_NOT_FOUND", `Position ${id} not found`, { status: 404 });
    }
    return position;
  }

  private requireShift(id: string, tenant: string): Shift {
    const shift = this.tenant(tenant).shifts.get(id);
    if (!shift) throw new NabaError("SHIFT_NOT_FOUND", `Shift ${id} not found`, { status: 404 });
    return shift;
  }

  private requireEmployee(id: string, tenant: string): Employee {
    const employee = this.tenant(tenant).employees.get(id);
    if (!employee) {
      throw new NabaError("EMPLOYEE_NOT_FOUND", `Employee ${id} not found`, { status: 404 });
    }
    return employee;
  }

  private requireContract(id: string, tenant: string): EmploymentContract {
    const contract = this.tenant(tenant).contracts.get(id);
    if (!contract) {
      throw new NabaError("CONTRACT_NOT_FOUND", `Contract ${id} not found`, { status: 404 });
    }
    return contract;
  }

  private requireLeave(id: string, tenant: string): LeaveRequest {
    const request = this.tenant(tenant).leaveRequests.get(id);
    if (!request) {
      throw new NabaError("LEAVE_NOT_FOUND", `Leave request ${id} not found`, { status: 404 });
    }
    return request;
  }

  private transitionEmployee(
    id: string,
    next: EmployeeStatus,
    tenantId?: string
  ): Employee {
    const employee = this.requireEmployee(id, normalizeTenantId(tenantId));
    if (employee.status === next) return cloneEmployee(employee);
    if (!EMPLOYEE_TRANSITIONS[employee.status].includes(next)) {
      throw new NabaError(
        "INVALID_EMPLOYEE_STATE",
        `Employee ${id} cannot move from ${employee.status} to ${next}`,
        { status: 409 }
      );
    }
    employee.status = next;
    employee.updatedAt = new Date().toISOString();
    if (next === "active") {
      this.emit(
        "hrm.employee.activated",
        { employeeId: employee.id, employeeNumber: employee.employeeNumber },
        employee.tenantId
      );
    }
    this.persist();
    return cloneEmployee(employee);
  }

  private nextEmployeeNumber(tenant: string): string {
    let max = 0;
    for (const employee of this.tenant(tenant).employees.values()) {
      const match = /^EMP-(\d+)$/.exec(employee.employeeNumber);
      if (match) max = Math.max(max, Number(match[1]));
    }
    return `EMP-${String(max + 1).padStart(4, "0")}`;
  }

  private assertUniqueEmployeeEmail(
    email: string | undefined,
    exceptId: string | undefined,
    tenant: string
  ): void {
    if (!email) return;
    for (const employee of this.tenant(tenant).employees.values()) {
      if (employee.id !== exceptId && employee.email === email) {
        throw new NabaError("DUPLICATE_EMPLOYEE_EMAIL", `Employee email ${email} already exists`, {
          status: 409
        });
      }
    }
  }

  private assertDepartmentCycle(departmentId: string, parentId: string, tenant: string): void {
    let cursor: string | undefined = parentId;
    const seen = new Set<string>();
    while (cursor) {
      if (cursor === departmentId) {
        throw new NabaError("DEPARTMENT_CYCLE", "Department hierarchy cannot contain a cycle", {
          status: 409
        });
      }
      if (seen.has(cursor)) break;
      seen.add(cursor);
      cursor = this.tenant(tenant).departments.get(cursor)?.parentId;
    }
  }

  private assertManagerCycle(employeeId: string, managerId: string, tenant: string): void {
    let cursor: string | undefined = managerId;
    const seen = new Set<string>();
    while (cursor) {
      if (cursor === employeeId) {
        throw new NabaError("MANAGER_CYCLE", "Employee reporting line cannot contain a cycle", {
          status: 409
        });
      }
      if (seen.has(cursor)) break;
      seen.add(cursor);
      cursor = this.tenant(tenant).employees.get(cursor)?.managerId;
    }
  }

  private assertNoActiveEmployeesInDepartment(departmentId: string, tenant: string): void {
    const employee = [...this.tenant(tenant).employees.values()].find(
      (candidate) =>
        candidate.departmentId === departmentId &&
        candidate.status !== "terminated" &&
        candidate.status !== "onboarding"
    );
    if (employee) {
      throw new NabaError(
        "DEPARTMENT_HAS_EMPLOYEES",
        `Department ${departmentId} still has employee ${employee.id}`,
        { status: 409 }
      );
    }
  }

  private assertNoActiveEmployeesInPosition(positionId: string, tenant: string): void {
    const employee = [...this.tenant(tenant).employees.values()].find(
      (candidate) =>
        candidate.positionId === positionId &&
        candidate.status !== "terminated" &&
        candidate.status !== "onboarding"
    );
    if (employee) {
      throw new NabaError(
        "POSITION_HAS_EMPLOYEES",
        `Position ${positionId} still has employee ${employee.id}`,
        { status: 409 }
      );
    }
  }

  private normalizeMoney(amount: unknown, currency?: string): Money {
    if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 0) {
      throw new NabaError("VALIDATION_ERROR", "salary must be a non-negative integer", {
        status: 400,
        details: { field: "salary" }
      });
    }
    const code = normalizeCurrency(currency ?? this.currency);
    if (code !== this.currency) {
      throw new NabaError(
        "CURRENCY_MISMATCH",
        `HRM is configured for ${this.currency}, received ${code}`,
        { status: 422, details: { configured: this.currency, received: code } }
      );
    }
    return { amount, currency: code };
  }

  private emit(type: string, data: Record<string, unknown>, tenantId: string): void {
    this.eventSink?.(type, data, normalizeTenantId(tenantId));
  }

  private persist(): void {
    this.persistHook?.(this.snapshot());
  }
}

/* -------------------------------------------------------------------------- */
/* Snapshot parsing                                                           */
/* -------------------------------------------------------------------------- */

function snapshotString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value) throw corruptSnapshot(`${field} must be a string`);
  return value;
}

function snapshotOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw corruptSnapshot(`${field} must be a string`);
  return value;
}

function snapshotInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw corruptSnapshot(`${field} must be a non-negative integer`);
  }
  return value;
}

function snapshotMoney(value: unknown, field: string): Money {
  if (!isPlainObject(value)) throw corruptSnapshot(`${field} must be money`);
  return {
    amount: snapshotInteger(value.amount, `${field}.amount`),
    currency: snapshotString(value.currency, `${field}.currency`)
  };
}

function parseDepartment(value: unknown, tenant: string): Department {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid department");
  const status = value.status;
  if (status !== "active" && status !== "inactive") throw corruptSnapshot("invalid department status");
  return {
    id: snapshotString(value.id, "department.id"),
    tenantId: tenant,
    name: snapshotString(value.name, "department.name"),
    code: snapshotOptionalString(value.code, "department.code"),
    parentId: snapshotOptionalString(value.parentId, "department.parentId"),
    managerEmployeeId: snapshotOptionalString(
      value.managerEmployeeId,
      "department.managerEmployeeId"
    ),
    status,
    createdAt: snapshotString(value.createdAt, "department.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "department.updatedAt")
  };
}

function parsePosition(value: unknown, tenant: string): Position {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid position");
  const status = value.status;
  if (status !== "active" && status !== "inactive") throw corruptSnapshot("invalid position status");
  return {
    id: snapshotString(value.id, "position.id"),
    tenantId: tenant,
    title: snapshotString(value.title, "position.title"),
    departmentId: snapshotString(value.departmentId, "position.departmentId"),
    grade: snapshotOptionalString(value.grade, "position.grade"),
    status,
    createdAt: snapshotString(value.createdAt, "position.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "position.updatedAt")
  };
}

function parseShift(value: unknown, tenant: string): Shift {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid shift");
  return {
    id: snapshotString(value.id, "shift.id"),
    tenantId: tenant,
    name: snapshotString(value.name, "shift.name"),
    startTime: snapshotString(value.startTime, "shift.startTime"),
    endTime: snapshotString(value.endTime, "shift.endTime"),
    createdAt: snapshotString(value.createdAt, "shift.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "shift.updatedAt")
  };
}

function parseEmployee(value: unknown, tenant: string): Employee {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid employee");
  const status = value.status;
  if (typeof status !== "string" || !EMPLOYEE_STATUSES.includes(status as EmployeeStatus)) {
    throw corruptSnapshot("invalid employee status");
  }
  const employmentType = value.employmentType;
  if (
    typeof employmentType !== "string" ||
    !EMPLOYMENT_TYPES.includes(employmentType as EmploymentType)
  ) {
    throw corruptSnapshot("invalid employment type");
  }
  return {
    id: snapshotString(value.id, "employee.id"),
    tenantId: tenant,
    employeeNumber: snapshotString(value.employeeNumber, "employee.employeeNumber"),
    firstName: snapshotString(value.firstName, "employee.firstName"),
    lastName: snapshotString(value.lastName, "employee.lastName"),
    email: snapshotOptionalString(value.email, "employee.email"),
    phone: snapshotOptionalString(value.phone, "employee.phone"),
    departmentId: snapshotOptionalString(value.departmentId, "employee.departmentId"),
    positionId: snapshotOptionalString(value.positionId, "employee.positionId"),
    managerId: snapshotOptionalString(value.managerId, "employee.managerId"),
    shiftId: snapshotOptionalString(value.shiftId, "employee.shiftId"),
    status: status as EmployeeStatus,
    employmentType: employmentType as EmploymentType,
    hireDate: snapshotString(value.hireDate, "employee.hireDate"),
    terminationDate: snapshotOptionalString(value.terminationDate, "employee.terminationDate"),
    createdAt: snapshotString(value.createdAt, "employee.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "employee.updatedAt")
  };
}

function parseContract(value: unknown, tenant: string): EmploymentContract {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid contract");
  const type = value.type;
  if (typeof type !== "string" || !CONTRACT_TYPES.includes(type as ContractType)) {
    throw corruptSnapshot("invalid contract type");
  }
  const status = value.status;
  if (status !== "active" && status !== "ended" && status !== "terminated") {
    throw corruptSnapshot("invalid contract status");
  }
  return {
    id: snapshotString(value.id, "contract.id"),
    tenantId: tenant,
    employeeId: snapshotString(value.employeeId, "contract.employeeId"),
    type: type as ContractType,
    startDate: snapshotString(value.startDate, "contract.startDate"),
    endDate: snapshotOptionalString(value.endDate, "contract.endDate"),
    salary: snapshotMoney(value.salary, "contract.salary"),
    status,
    createdAt: snapshotString(value.createdAt, "contract.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "contract.updatedAt")
  };
}

function parseAttendance(value: unknown, tenant: string): AttendanceRecord {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid attendance");
  const status = value.status;
  if (typeof status !== "string" || !ATTENDANCE_STATUSES.includes(status as AttendanceStatus)) {
    throw corruptSnapshot("invalid attendance status");
  }
  const source = value.source;
  if (typeof source !== "string" || !ATTENDANCE_SOURCES.includes(source as AttendanceSource)) {
    throw corruptSnapshot("invalid attendance source");
  }
  if (typeof value.hoursWorked !== "number" || value.hoursWorked < 0) {
    throw corruptSnapshot("invalid attendance hours");
  }
  return {
    id: snapshotString(value.id, "attendance.id"),
    tenantId: tenant,
    employeeId: snapshotString(value.employeeId, "attendance.employeeId"),
    date: snapshotString(value.date, "attendance.date"),
    checkIn: snapshotOptionalString(value.checkIn, "attendance.checkIn"),
    checkOut: snapshotOptionalString(value.checkOut, "attendance.checkOut"),
    hoursWorked: value.hoursWorked,
    status: status as AttendanceStatus,
    source: source as AttendanceSource,
    createdAt: snapshotString(value.createdAt, "attendance.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "attendance.updatedAt")
  };
}

function parseLeave(value: unknown, tenant: string): LeaveRequest {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid leave request");
  const type = value.type;
  if (typeof type !== "string" || !LEAVE_TYPES.includes(type as LeaveType)) {
    throw corruptSnapshot("invalid leave type");
  }
  const status = value.status;
  if (typeof status !== "string" || !LEAVE_STATUSES.includes(status as LeaveStatus)) {
    throw corruptSnapshot("invalid leave status");
  }
  return {
    id: snapshotString(value.id, "leave.id"),
    tenantId: tenant,
    employeeId: snapshotString(value.employeeId, "leave.employeeId"),
    type: type as LeaveType,
    startDate: snapshotString(value.startDate, "leave.startDate"),
    endDate: snapshotString(value.endDate, "leave.endDate"),
    days: snapshotInteger(value.days, "leave.days"),
    status: status as LeaveStatus,
    reason: snapshotOptionalString(value.reason, "leave.reason"),
    approvedBy: snapshotOptionalString(value.approvedBy, "leave.approvedBy"),
    createdAt: snapshotString(value.createdAt, "leave.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "leave.updatedAt")
  };
}

function normalizeCurrency(value: string | undefined): string {
  const code = String(value ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new NabaError("HRM_CONFIG_INVALID", "currency must be a three-letter ISO code");
  }
  return code;
}

/* -------------------------------------------------------------------------- */
/* Module factory                                                             */
/* -------------------------------------------------------------------------- */

export interface HrmModuleOptions {
  currency?: string;
  lateGraceMinutes?: number;
  leaveEntitlements?: Partial<Record<LeaveType, number>>;
  store?: StateStore;
}

export function createHrmModule(options: HrmModuleOptions = {}): NabaModule & {
  service: HrmService;
} {
  const service = new HrmServiceImpl(options);
  const store = options.store;

  return {
    name: "hrm",
    version: "0.1.0",
    service,
    async register(context) {
      if (store) {
        await store.init();
        const snapshot = await store.load<unknown>(HRM_STATE_KEY);
        if (snapshot !== undefined) service.restore(snapshot);
        service.setPersistence((next) => {
          void store.save(HRM_STATE_KEY, next).catch((error: unknown) => {
            context.logger.error("hrm persistence failed", {
              error: error instanceof Error ? error.message : String(error),
              code: (error as { code?: unknown })?.code
            });
          });
        });
      }
      service.setEventSink((type, data, tenantId) => {
        context.events.publish({
          id: createId("evt"),
          type,
          version: 1,
          tenantId: normalizeTenantId(tenantId),
          occurredAt: new Date().toISOString(),
          source: "hrm",
          correlationId: String(
            data.employeeId ??
              data.leaveRequestId ??
              data.departmentId ??
              data.positionId ??
              data.contractId ??
              data.shiftId ??
              "hrm"
          ),
          data
        });
      });
      context.services.set("hrm", service);

      const tenantOf = (tenantId?: string): string => tenantId ?? DEFAULT_TENANT;

      context.addRoute({
        method: "GET",
        path: "/api/hrm/departments",
        handler: (ctx) =>
          json({
            departments: service.listDepartments(
              {
                q: ctx.query.get("q") ?? undefined,
                status: (ctx.query.get("status") as DepartmentStatus | null) ?? undefined,
                parentId: ctx.query.get("parentId") ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/departments",
        handler: async (ctx) =>
          json(
            {
              department: service.createDepartment(
                await body<CreateDepartmentInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/hrm/departments/:id",
        handler: (ctx) => {
          const department = service.getDepartment(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!department) {
            throw new NabaError("DEPARTMENT_NOT_FOUND", "Department not found", { status: 404 });
          }
          return json({ department });
        }
      });
      context.addRoute({
        method: "PATCH",
        path: "/api/hrm/departments/:id",
        handler: async (ctx) =>
          json({
            department: service.updateDepartment(
              ctx.params.id ?? "",
              await body<UpdateDepartmentInput>(ctx),
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/departments/:id/archive",
        handler: (ctx) =>
          json({ department: service.archiveDepartment(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });

      context.addRoute({
        method: "GET",
        path: "/api/hrm/positions",
        handler: (ctx) =>
          json({
            positions: service.listPositions(
              {
                q: ctx.query.get("q") ?? undefined,
                departmentId: ctx.query.get("departmentId") ?? undefined,
                status: (ctx.query.get("status") as PositionStatus | null) ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/positions",
        handler: async (ctx) =>
          json(
            {
              position: service.createPosition(
                await body<CreatePositionInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/hrm/positions/:id",
        handler: (ctx) => {
          const position = service.getPosition(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!position) {
            throw new NabaError("POSITION_NOT_FOUND", "Position not found", { status: 404 });
          }
          return json({ position });
        }
      });
      context.addRoute({
        method: "PATCH",
        path: "/api/hrm/positions/:id",
        handler: async (ctx) =>
          json({
            position: service.updatePosition(
              ctx.params.id ?? "",
              await body<UpdatePositionInput>(ctx),
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/positions/:id/archive",
        handler: (ctx) =>
          json({ position: service.archivePosition(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });

      context.addRoute({
        method: "GET",
        path: "/api/hrm/shifts",
        handler: (ctx) => json({ shifts: service.listShifts(tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/shifts",
        handler: async (ctx) =>
          json(
            {
              shift: service.createShift(
                await body<CreateShiftInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/hrm/shifts/:id",
        handler: (ctx) => {
          const shift = service.getShift(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!shift) throw new NabaError("SHIFT_NOT_FOUND", "Shift not found", { status: 404 });
          return json({ shift });
        }
      });

      context.addRoute({
        method: "GET",
        path: "/api/hrm/employees",
        handler: (ctx) =>
          json({
            employees: service.listEmployees(
              {
                q: ctx.query.get("q") ?? undefined,
                status: (ctx.query.get("status") as EmployeeStatus | null) ?? undefined,
                departmentId: ctx.query.get("departmentId") ?? undefined,
                positionId: ctx.query.get("positionId") ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/employees",
        handler: async (ctx) =>
          json(
            {
              employee: service.createEmployee(
                await body<CreateEmployeeInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/hrm/employees/:id",
        handler: (ctx) => {
          const employee = service.getEmployee(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!employee) {
            throw new NabaError("EMPLOYEE_NOT_FOUND", "Employee not found", { status: 404 });
          }
          return json({ employee });
        }
      });
      context.addRoute({
        method: "PATCH",
        path: "/api/hrm/employees/:id",
        handler: async (ctx) =>
          json({
            employee: service.updateEmployee(
              ctx.params.id ?? "",
              await body<UpdateEmployeeInput>(ctx),
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/employees/:id/activate",
        handler: (ctx) =>
          json({ employee: service.activateEmployee(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/employees/:id/probation",
        handler: (ctx) =>
          json({ employee: service.startProbation(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/employees/:id/leave",
        handler: (ctx) =>
          json({ employee: service.startLeave(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/employees/:id/return",
        handler: (ctx) =>
          json({ employee: service.endLeave(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/employees/:id/terminate",
        handler: async (ctx) => {
          const input = await optionalBody<{ date?: string; reason?: string }>(ctx);
          return json({
            employee: service.terminateEmployee(
              ctx.params.id ?? "",
              input?.date,
              input?.reason,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });

      context.addRoute({
        method: "GET",
        path: "/api/hrm/contracts",
        handler: (ctx) =>
          json({
            contracts: service.listContracts(
              {
                employeeId: ctx.query.get("employeeId") ?? undefined,
                status: (ctx.query.get("status") as ContractStatus | null) ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/employees/:id/contracts",
        handler: async (ctx) =>
          json(
            {
              contract: service.createContract(
                ctx.params.id ?? "",
                await body<CreateContractInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/contracts/:id/end",
        handler: async (ctx) => {
          const input = await optionalBody<{ date?: string }>(ctx);
          return json({
            contract: service.endContract(
              ctx.params.id ?? "",
              input?.date,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });

      context.addRoute({
        method: "GET",
        path: "/api/hrm/attendance",
        handler: (ctx) =>
          json({
            attendance: service.listAttendance(
              {
                employeeId: ctx.query.get("employeeId") ?? undefined,
                status: (ctx.query.get("status") as AttendanceStatus | null) ?? undefined,
                from: ctx.query.get("from") ?? undefined,
                to: ctx.query.get("to") ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/attendance",
        handler: async (ctx) =>
          json(
            {
              attendance: service.recordAttendance(
                await body<RecordAttendanceInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/hrm/employees/:id/attendance-summary",
        handler: (ctx) =>
          json(
            service.attendanceSummary(
              ctx.params.id ?? "",
              ctx.query.get("from") ?? "",
              ctx.query.get("to") ?? "",
              tenantOf(ctx.tenantId)
            )
          )
      });

      context.addRoute({
        method: "GET",
        path: "/api/hrm/leave",
        handler: (ctx) =>
          json({
            leaveRequests: service.listLeaveRequests(
              {
                employeeId: ctx.query.get("employeeId") ?? undefined,
                status: (ctx.query.get("status") as LeaveStatus | null) ?? undefined,
                type: (ctx.query.get("type") as LeaveType | null) ?? undefined,
                year: ctx.query.get("year") ? Number(ctx.query.get("year")) : undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/leave",
        handler: async (ctx) =>
          json(
            {
              leaveRequest: service.requestLeave(
                await body<RequestLeaveInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/hrm/leave/:id",
        handler: (ctx) => {
          const request = service.getLeaveRequest(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!request) throw new NabaError("LEAVE_NOT_FOUND", "Leave request not found", { status: 404 });
          return json({ leaveRequest: request });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/leave/:id/approve",
        handler: async (ctx) => {
          const input = await body<{ approverId: string }>(ctx);
          return json({
            leaveRequest: service.approveLeave(
              ctx.params.id ?? "",
              input.approverId,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/leave/:id/reject",
        handler: async (ctx) => {
          const input = await body<{ reason: string }>(ctx);
          return json({
            leaveRequest: service.rejectLeave(
              ctx.params.id ?? "",
              input.reason,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/hrm/leave/:id/cancel",
        handler: (ctx) =>
          json({ leaveRequest: service.cancelLeave(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "GET",
        path: "/api/hrm/employees/:id/leave-balance",
        handler: (ctx) =>
          json(
            service.leaveBalance(
              ctx.params.id ?? "",
              ctx.query.get("year") ? Number(ctx.query.get("year")) : undefined,
              tenantOf(ctx.tenantId)
            )
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/hrm/summary",
        handler: (ctx) => json(service.summary(tenantOf(ctx.tenantId)))
      });
    },
    async stop() {
      if (store) await store.flush();
    }
  };
}

async function body<T>(ctx: NabaRequest): Promise<T> {
  const value = await ctx.json<unknown>();
  if (!isPlainObject(value)) {
    throw new NabaError("VALIDATION_ERROR", "Request body must be a JSON object", {
      status: 400
    });
  }
  return value as T;
}

async function optionalBody<T>(ctx: NabaRequest): Promise<T | undefined> {
  try {
    const value = await ctx.json<unknown>();
    if (value === undefined || value === null) return undefined;
    if (!isPlainObject(value)) {
      throw new NabaError("VALIDATION_ERROR", "Request body must be a JSON object", {
        status: 400
      });
    }
    return value as T;
  } catch (error) {
    if (error instanceof NabaError && error.code === "INVALID_JSON") return undefined;
    throw error;
  }
}
