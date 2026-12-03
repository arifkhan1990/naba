import {
  createId,
  DEFAULT_TENANT,
  isValidTenantId,
  NabaError,
  normalizeTenantId
} from "@nabasolution/core";
import type { Money, NabaModule, NabaRequest, StateStore } from "@nabasolution/core";
import type { Employee, HrmService } from "@nabasolution/hrm";
import { json } from "@nabasolution/runtime";

/* -------------------------------------------------------------------------- */
/* Public types                                                               */
/* -------------------------------------------------------------------------- */

export type SalaryComponentType = "earning" | "deduction";
export type SalaryStructureStatus = "active" | "archived";
export type PayrollRunStatus = "draft" | "completed" | "cancelled";
export type PayslipStatus = "draft" | "issued" | "void";

export interface SalaryComponent {
  name: string;
  type: SalaryComponentType;
  amount: number;
}

export interface SalaryStructure {
  id: string;
  tenantId: string;
  employeeId: string;
  baseSalary: Money;
  components: SalaryComponent[];
  taxRate: number;
  effectiveFrom: string;
  effectiveTo?: string;
  status: SalaryStructureStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSalaryStructureInput {
  employeeId: string;
  baseSalary: number;
  currency?: string;
  components?: SalaryComponent[];
  taxRate?: number;
  effectiveFrom?: string;
  effectiveTo?: string;
}

export interface UpdateSalaryStructureInput {
  baseSalary?: number;
  currency?: string;
  components?: SalaryComponent[];
  taxRate?: number;
  effectiveTo?: string;
}

export interface PayslipLine {
  name: string;
  type: SalaryComponentType;
  amount: number;
}

export interface Payslip {
  id: string;
  tenantId: string;
  payrollRunId: string;
  employeeId: string;
  employeeNumber: string;
  employeeName: string;
  period: string;
  currency: string;
  baseSalary: Money;
  earnings: PayslipLine[];
  deductions: PayslipLine[];
  gross: Money;
  tax: Money;
  net: Money;
  status: PayslipStatus;
  createdAt: string;
  updatedAt: string;
}

export interface PayrollRun {
  id: string;
  tenantId: string;
  period: string;
  periodStart: string;
  periodEnd: string;
  status: PayrollRunStatus;
  employeeCount: number;
  grossTotal: number;
  deductionTotal: number;
  taxTotal: number;
  netTotal: number;
  payslipIds: string[];
  currency: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface PayslipDraft {
  employeeId: string;
  employeeNumber: string;
  employeeName: string;
  currency: string;
  baseSalary: Money;
  earnings: PayslipLine[];
  deductions: PayslipLine[];
  gross: Money;
  tax: Money;
  net: Money;
}

export interface PayrollPreview {
  period: string;
  periodStart: string;
  periodEnd: string;
  employeeCount: number;
  missingSalaryEmployeeIds: string[];
  grossTotal: number;
  deductionTotal: number;
  taxTotal: number;
  netTotal: number;
  payslips: PayslipDraft[];
  currency: string;
}

export interface SalaryStructureFilter {
  employeeId?: string;
  status?: SalaryStructureStatus;
}

export interface PayrollRunFilter {
  period?: string;
  status?: PayrollRunStatus;
}

export interface PayslipFilter {
  payrollRunId?: string;
  employeeId?: string;
  period?: string;
  status?: PayslipStatus;
}

export interface PayrollSummary {
  currency: string;
  year: number;
  runs: number;
  employeeCount: number;
  grossTotal: number;
  deductionTotal: number;
  taxTotal: number;
  netTotal: number;
  periods: string[];
}

export interface PayrollTenantState {
  salaryStructures: SalaryStructure[];
  payrollRuns: PayrollRun[];
  payslips: Payslip[];
}

export interface PayrollSnapshot {
  version: 1;
  tenants: Record<string, PayrollTenantState>;
}

export const PAYROLL_SNAPSHOT_VERSION = 1;
export const PAYROLL_STATE_KEY = "payroll";

type HrmLike = Pick<HrmService, "listEmployees" | "getEmployee">;

export interface PayrollService {
  listSalaryStructures(
    filter?: SalaryStructureFilter,
    tenantId?: string
  ): SalaryStructure[];
  getSalaryStructure(id: string, tenantId?: string): SalaryStructure | undefined;
  getActiveSalaryStructure(employeeId: string, tenantId?: string): SalaryStructure | undefined;
  createSalaryStructure(
    input: CreateSalaryStructureInput,
    tenantId?: string
  ): SalaryStructure;
  updateSalaryStructure(
    id: string,
    patch: UpdateSalaryStructureInput,
    tenantId?: string
  ): SalaryStructure;
  reviseSalaryStructure(
    employeeId: string,
    input: CreateSalaryStructureInput,
    tenantId?: string
  ): SalaryStructure;
  archiveSalaryStructure(id: string, tenantId?: string): SalaryStructure;

  previewPayroll(
    period: string,
    employeeIds?: string[],
    tenantId?: string
  ): PayrollPreview;
  createPayrollRun(
    period: string,
    employeeIds?: string[],
    tenantId?: string
  ): PayrollRun;
  processPayrollRun(id: string, tenantId?: string): PayrollRun;
  cancelPayrollRun(id: string, tenantId?: string): PayrollRun;
  runPayroll(period: string, employeeIds?: string[], tenantId?: string): PayrollRun;
  listPayrollRuns(filter?: PayrollRunFilter, tenantId?: string): PayrollRun[];
  getPayrollRun(id: string, tenantId?: string): PayrollRun | undefined;

  listPayslips(filter?: PayslipFilter, tenantId?: string): Payslip[];
  getPayslip(id: string, tenantId?: string): Payslip | undefined;

  summary(year?: number, tenantId?: string): PayrollSummary;
}

/* -------------------------------------------------------------------------- */
/* Constants and helpers                                                      */
/* -------------------------------------------------------------------------- */

const SALARY_STATUSES: SalaryStructureStatus[] = ["active", "archived"];
const RUN_STATUSES: PayrollRunStatus[] = ["draft", "completed", "cancelled"];
const PAYSLIP_STATUSES: PayslipStatus[] = ["draft", "issued", "void"];
const COMPONENT_TYPES: SalaryComponentType[] = ["earning", "deduction"];
const PAYABLE_EMPLOYEE_STATUSES = ["active", "probation", "on_leave"];

type PersistHook = (snapshot: PayrollSnapshot) => void;
type EventSink = (type: string, data: Record<string, unknown>, tenantId: string) => void;

interface TenantPayroll {
  salaryStructures: Map<string, SalaryStructure>;
  payrollRuns: Map<string, PayrollRun>;
  payslips: Map<string, Payslip>;
}

/* -------------------------------------------------------------------------- */
/* Validation helpers                                                         */
/* -------------------------------------------------------------------------- */

function corruptSnapshot(reason: string): NabaError {
  return new NabaError("STORE_CORRUPT", `Payroll snapshot is corrupt: ${reason}`, {
    status: 500
  });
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

function assertPeriod(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    throw new NabaError("VALIDATION_ERROR", "period must be YYYY-MM", {
      status: 400,
      details: { field: "period" }
    });
  }
  return value;
}

function periodRange(period: string): { start: string; end: string } {
  const [year, month] = period.split("-").map(Number);
  const start = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, 1));
  const end = new Date(Date.UTC(year ?? 0, month ?? 1, 0));
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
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

function assertNonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new NabaError("VALIDATION_ERROR", `${field} must be a non-negative integer`, {
      status: 400,
      details: { field }
    });
  }
  return value;
}

function assertTaxRate(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new NabaError("VALIDATION_ERROR", "taxRate must be between 0 and 100", {
      status: 400,
      details: { field: "taxRate" }
    });
  }
  return Math.round(value * 100) / 100;
}

function matches(query: string | undefined, ...values: Array<string | undefined>): boolean {
  if (!query?.trim()) return true;
  const needle = query.trim().toLowerCase();
  return values.some((value) => value?.toLowerCase().includes(needle));
}

function cloneComponent(value: SalaryComponent): SalaryComponent {
  return { ...value };
}

function cloneSalaryStructure(value: SalaryStructure): SalaryStructure {
  return {
    ...value,
    baseSalary: { ...value.baseSalary },
    components: value.components.map(cloneComponent)
  };
}

function clonePayslipLine(value: PayslipLine): PayslipLine {
  return { ...value };
}

function clonePayslip(value: Payslip): Payslip {
  return {
    ...value,
    baseSalary: { ...value.baseSalary },
    earnings: value.earnings.map(clonePayslipLine),
    deductions: value.deductions.map(clonePayslipLine),
    gross: { ...value.gross },
    tax: { ...value.tax },
    net: { ...value.net }
  };
}

function clonePayrollRun(value: PayrollRun): PayrollRun {
  return { ...value, payslipIds: [...value.payslipIds] };
}

function cloneDraft(value: PayslipDraft): PayslipDraft {
  return {
    ...value,
    baseSalary: { ...value.baseSalary },
    earnings: value.earnings.map(clonePayslipLine),
    deductions: value.deductions.map(clonePayslipLine),
    gross: { ...value.gross },
    tax: { ...value.tax },
    net: { ...value.net }
  };
}

function clonePreview(value: PayrollPreview): PayrollPreview {
  return {
    ...value,
    missingSalaryEmployeeIds: [...value.missingSalaryEmployeeIds],
    payslips: value.payslips.map(cloneDraft)
  };
}

/* -------------------------------------------------------------------------- */
/* Service implementation                                                     */
/* -------------------------------------------------------------------------- */

class PayrollServiceImpl implements PayrollService {
  private readonly tenants = new Map<string, TenantPayroll>();
  private readonly currency: string;
  private hrm: HrmLike | undefined;
  private eventSink: EventSink | undefined;
  private persistHook: PersistHook | undefined;

  constructor(options: PayrollModuleOptions) {
    this.currency = normalizeCurrency(options.currency ?? "USD");
    this.hrm = options.hrm;
    this.tenants.set(DEFAULT_TENANT, this.createTenant());
  }

  bind(hrm: HrmLike): void {
    this.hrm = hrm;
  }

  /* Salary structures ------------------------------------------------------ */

  listSalaryStructures(
    filter: SalaryStructureFilter = {},
    tenantId?: string
  ): SalaryStructure[] {
    if (filter.status !== undefined) assertEnum(filter.status, SALARY_STATUSES, "status");
    return [...this.tenant(tenantId).salaryStructures.values()]
      .filter(
        (structure) =>
          (filter.employeeId === undefined || structure.employeeId === filter.employeeId) &&
          (filter.status === undefined || structure.status === filter.status)
      )
      .map(cloneSalaryStructure)
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  }

  getSalaryStructure(id: string, tenantId?: string): SalaryStructure | undefined {
    const structure = this.tenant(tenantId).salaryStructures.get(id);
    return structure ? cloneSalaryStructure(structure) : undefined;
  }

  getActiveSalaryStructure(
    employeeId: string,
    tenantId?: string
  ): SalaryStructure | undefined {
    const structure = [...this.tenant(tenantId).salaryStructures.values()].find(
      (candidate) => candidate.employeeId === employeeId && candidate.status === "active"
    );
    return structure ? cloneSalaryStructure(structure) : undefined;
  }

  createSalaryStructure(
    input: CreateSalaryStructureInput,
    tenantId?: string
  ): SalaryStructure {
    const tenant = normalizeTenantId(tenantId);
    const employeeId = requiredString(input?.employeeId, "employeeId");
    this.requireEmployee(employeeId, tenant);
    const active = [...this.tenant(tenant).salaryStructures.values()].find(
      (structure) => structure.employeeId === employeeId && structure.status === "active"
    );
    if (active) {
      throw new NabaError(
        "ACTIVE_SALARY_STRUCTURE_EXISTS",
        `Employee ${employeeId} already has active salary structure ${active.id}`,
        { status: 409, details: { salaryStructureId: active.id } }
      );
    }
    const structure = this.buildStructure(employeeId, input, tenant);
    this.tenant(tenant).salaryStructures.set(structure.id, structure);
    this.emit(
      "payroll.salary_structure.created",
      {
        salaryStructureId: structure.id,
        employeeId,
        baseSalary: structure.baseSalary.amount,
        currency: structure.baseSalary.currency
      },
      tenant
    );
    this.persist();
    return cloneSalaryStructure(structure);
  }

  updateSalaryStructure(
    id: string,
    patch: UpdateSalaryStructureInput,
    tenantId?: string
  ): SalaryStructure {
    const tenant = normalizeTenantId(tenantId);
    const structure = this.requireSalaryStructure(id, tenant);
    if (structure.status !== "active") {
      throw new NabaError(
        "SALARY_STRUCTURE_ARCHIVED",
        `Salary structure ${id} is archived`,
        { status: 409 }
      );
    }
    if (patch.baseSalary !== undefined) {
      structure.baseSalary = this.normalizeMoney(patch.baseSalary, patch.currency);
    } else if (patch.currency !== undefined) {
      structure.baseSalary = this.normalizeMoney(structure.baseSalary.amount, patch.currency);
    }
    if (patch.components !== undefined) {
      structure.components = this.buildComponents(patch.components);
    }
    if (patch.taxRate !== undefined) structure.taxRate = assertTaxRate(patch.taxRate);
    if (patch.effectiveTo !== undefined) {
      structure.effectiveTo = optionalDate(patch.effectiveTo, "effectiveTo");
    }
    this.assertStructureTotals(structure.baseSalary.amount, structure.components);
    structure.updatedAt = new Date().toISOString();
    this.persist();
    return cloneSalaryStructure(structure);
  }

  reviseSalaryStructure(
    employeeId: string,
    input: CreateSalaryStructureInput,
    tenantId?: string
  ): SalaryStructure {
    const tenant = normalizeTenantId(tenantId);
    this.requireEmployee(employeeId, tenant);
    const active = [...this.tenant(tenant).salaryStructures.values()].find(
      (structure) => structure.employeeId === employeeId && structure.status === "active"
    );
    if (active) {
      active.status = "archived";
      active.effectiveTo = optionalDate(input.effectiveFrom, "effectiveFrom") ??
        new Date().toISOString().slice(0, 10);
      active.updatedAt = new Date().toISOString();
    }
    const structure = this.buildStructure(employeeId, input, tenant);
    this.tenant(tenant).salaryStructures.set(structure.id, structure);
    this.emit(
      "payroll.salary_structure.revised",
      {
        salaryStructureId: structure.id,
        employeeId,
        baseSalary: structure.baseSalary.amount,
        currency: structure.baseSalary.currency
      },
      tenant
    );
    this.persist();
    return cloneSalaryStructure(structure);
  }

  archiveSalaryStructure(id: string, tenantId?: string): SalaryStructure {
    const structure = this.requireSalaryStructure(id, normalizeTenantId(tenantId));
    if (structure.status === "archived") return cloneSalaryStructure(structure);
    structure.status = "archived";
    structure.effectiveTo = new Date().toISOString().slice(0, 10);
    structure.updatedAt = new Date().toISOString();
    this.persist();
    return cloneSalaryStructure(structure);
  }

  /* Payroll runs ----------------------------------------------------------- */

  previewPayroll(period: string, employeeIds?: string[], tenantId?: string): PayrollPreview {
    const tenant = normalizeTenantId(tenantId);
    const targetPeriod = assertPeriod(period);
    const range = periodRange(targetPeriod);
    const employees = this.payableEmployees(employeeIds, tenant);
    const missing: string[] = [];
    const drafts: PayslipDraft[] = [];

    for (const employee of employees) {
      const structure = [...this.tenant(tenant).salaryStructures.values()].find(
        (candidate) => candidate.employeeId === employee.id && candidate.status === "active"
      );
      if (!structure) {
        missing.push(employee.id);
        continue;
      }
      drafts.push(this.buildPayslipDraft(employee, structure, targetPeriod));
    }

    return {
      period: targetPeriod,
      periodStart: range.start,
      periodEnd: range.end,
      employeeCount: drafts.length,
      missingSalaryEmployeeIds: missing,
      grossTotal: drafts.reduce((total, draft) => total + draft.gross.amount, 0),
      deductionTotal: drafts.reduce(
        (total, draft) =>
          total + draft.deductions.reduce((sum, line) => sum + line.amount, 0),
        0
      ),
      taxTotal: drafts.reduce((total, draft) => total + draft.tax.amount, 0),
      netTotal: drafts.reduce((total, draft) => total + draft.net.amount, 0),
      payslips: drafts,
      currency: this.currency
    };
  }

  createPayrollRun(period: string, employeeIds?: string[], tenantId?: string): PayrollRun {
    const tenant = normalizeTenantId(tenantId);
    const targetPeriod = assertPeriod(period);
    const existing = [...this.tenant(tenant).payrollRuns.values()].find(
      (run) => run.period === targetPeriod && run.status !== "cancelled"
    );
    if (existing) {
      throw new NabaError(
        "DUPLICATE_PAYROLL_RUN",
        `Payroll for ${targetPeriod} already exists (${existing.status})`,
        { status: 409, details: { payrollRunId: existing.id, status: existing.status } }
      );
    }
    const preview = this.previewPayroll(targetPeriod, employeeIds, tenant);
    if (preview.missingSalaryEmployeeIds.length > 0) {
      throw new NabaError(
        "PAYROLL_MISSING_SALARY",
        `${preview.missingSalaryEmployeeIds.length} employee(s) have no active salary structure`,
        { status: 422, details: { employeeIds: preview.missingSalaryEmployeeIds } }
      );
    }
    if (preview.employeeCount === 0) {
      throw new NabaError("PAYROLL_NO_EMPLOYEES", "No payable employees were selected", {
        status: 422
      });
    }

    const runId = createId("prun");
    const now = new Date().toISOString();
    const payslips: Payslip[] = preview.payslips.map((draft) => ({
      id: createId("slip"),
      tenantId: tenant,
      payrollRunId: runId,
      employeeId: draft.employeeId,
      employeeNumber: draft.employeeNumber,
      employeeName: draft.employeeName,
      period: targetPeriod,
      currency: draft.currency,
      baseSalary: { ...draft.baseSalary },
      earnings: draft.earnings.map(clonePayslipLine),
      deductions: draft.deductions.map(clonePayslipLine),
      gross: { ...draft.gross },
      tax: { ...draft.tax },
      net: { ...draft.net },
      status: "draft",
      createdAt: now,
      updatedAt: now
    }));
    const run: PayrollRun = {
      id: runId,
      tenantId: tenant,
      period: targetPeriod,
      periodStart: preview.periodStart,
      periodEnd: preview.periodEnd,
      status: "draft",
      employeeCount: payslips.length,
      grossTotal: preview.grossTotal,
      deductionTotal: preview.deductionTotal,
      taxTotal: preview.taxTotal,
      netTotal: preview.netTotal,
      payslipIds: payslips.map((payslip) => payslip.id),
      currency: this.currency,
      createdAt: now,
      updatedAt: now
    };
    const state = this.tenant(tenant);
    state.payrollRuns.set(run.id, run);
    for (const payslip of payslips) state.payslips.set(payslip.id, payslip);
    this.emit(
      "payroll.run.created",
      {
        payrollRunId: run.id,
        period: run.period,
        employeeCount: run.employeeCount,
        netTotal: run.netTotal
      },
      tenant
    );
    this.persist();
    return clonePayrollRun(run);
  }

  processPayrollRun(id: string, tenantId?: string): PayrollRun {
    const tenant = normalizeTenantId(tenantId);
    const run = this.requirePayrollRun(id, tenant);
    if (run.status === "completed") return clonePayrollRun(run);
    if (run.status !== "draft") {
      throw new NabaError("INVALID_PAYROLL_RUN_STATE", `Payroll run ${id} is ${run.status}`, {
        status: 409
      });
    }
    const now = new Date().toISOString();
    run.status = "completed";
    run.completedAt = now;
    run.updatedAt = now;
    for (const payslipId of run.payslipIds) {
      const payslip = this.tenant(tenant).payslips.get(payslipId);
      if (payslip) {
        payslip.status = "issued";
        payslip.updatedAt = now;
        this.emit(
          "payroll.payslip.issued",
          {
            payslipId: payslip.id,
            payrollRunId: run.id,
            employeeId: payslip.employeeId,
            net: payslip.net.amount,
            currency: payslip.currency
          },
          tenant
        );
      }
    }
    this.emit(
      "payroll.run.completed",
      {
        payrollRunId: run.id,
        period: run.period,
        employeeCount: run.employeeCount,
        netTotal: run.netTotal
      },
      tenant
    );
    this.persist();
    return clonePayrollRun(run);
  }

  cancelPayrollRun(id: string, tenantId?: string): PayrollRun {
    const tenant = normalizeTenantId(tenantId);
    const run = this.requirePayrollRun(id, tenant);
    if (run.status === "cancelled") return clonePayrollRun(run);
    if (run.status !== "draft") {
      throw new NabaError("INVALID_PAYROLL_RUN_STATE", `Payroll run ${id} is ${run.status}`, {
        status: 409
      });
    }
    const now = new Date().toISOString();
    run.status = "cancelled";
    run.updatedAt = now;
    for (const payslipId of run.payslipIds) {
      const payslip = this.tenant(tenant).payslips.get(payslipId);
      if (payslip) {
        payslip.status = "void";
        payslip.updatedAt = now;
      }
    }
    this.emit(
      "payroll.run.cancelled",
      { payrollRunId: run.id, period: run.period },
      tenant
    );
    this.persist();
    return clonePayrollRun(run);
  }

  runPayroll(period: string, employeeIds?: string[], tenantId?: string): PayrollRun {
    const run = this.createPayrollRun(period, employeeIds, tenantId);
    return this.processPayrollRun(run.id, tenantId);
  }

  listPayrollRuns(filter: PayrollRunFilter = {}, tenantId?: string): PayrollRun[] {
    if (filter.status !== undefined) assertEnum(filter.status, RUN_STATUSES, "status");
    const period = filter.period === undefined ? undefined : assertPeriod(filter.period);
    return [...this.tenant(tenantId).payrollRuns.values()]
      .filter(
        (run) =>
          (period === undefined || run.period === period) &&
          (filter.status === undefined || run.status === filter.status)
      )
      .map(clonePayrollRun)
      .sort((a, b) => b.period.localeCompare(a.period));
  }

  getPayrollRun(id: string, tenantId?: string): PayrollRun | undefined {
    const run = this.tenant(tenantId).payrollRuns.get(id);
    return run ? clonePayrollRun(run) : undefined;
  }

  listPayslips(filter: PayslipFilter = {}, tenantId?: string): Payslip[] {
    if (filter.status !== undefined) assertEnum(filter.status, PAYSLIP_STATUSES, "status");
    const period = filter.period === undefined ? undefined : assertPeriod(filter.period);
    return [...this.tenant(tenantId).payslips.values()]
      .filter(
        (payslip) =>
          (filter.payrollRunId === undefined || payslip.payrollRunId === filter.payrollRunId) &&
          (filter.employeeId === undefined || payslip.employeeId === filter.employeeId) &&
          (period === undefined || payslip.period === period) &&
          (filter.status === undefined || payslip.status === filter.status)
      )
      .map(clonePayslip)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getPayslip(id: string, tenantId?: string): Payslip | undefined {
    const payslip = this.tenant(tenantId).payslips.get(id);
    return payslip ? clonePayslip(payslip) : undefined;
  }

  summary(year?: number, tenantId?: string): PayrollSummary {
    const targetYear = year ?? new Date().getUTCFullYear();
    if (!Number.isInteger(targetYear) || targetYear < 2000 || targetYear > 2200) {
      throw new NabaError("VALIDATION_ERROR", "year must be a four-digit year", {
        status: 400
      });
    }
    const runs = [...this.tenant(tenantId).payrollRuns.values()].filter(
      (run) => run.status === "completed" && Number(run.period.slice(0, 4)) === targetYear
    );
    return {
      currency: this.currency,
      year: targetYear,
      runs: runs.length,
      employeeCount: runs.reduce((total, run) => total + run.employeeCount, 0),
      grossTotal: runs.reduce((total, run) => total + run.grossTotal, 0),
      deductionTotal: runs.reduce((total, run) => total + run.deductionTotal, 0),
      taxTotal: runs.reduce((total, run) => total + run.taxTotal, 0),
      netTotal: runs.reduce((total, run) => total + run.netTotal, 0),
      periods: [...new Set(runs.map((run) => run.period))].sort()
    };
  }

  /* Persistence / events --------------------------------------------------- */

  setEventSink(sink: EventSink): void {
    this.eventSink = sink;
  }

  setPersistence(hook: PersistHook | undefined): void {
    this.persistHook = hook;
  }

  snapshot(): PayrollSnapshot {
    const tenants: Record<string, PayrollTenantState> = {};
    for (const [tenant, state] of this.tenants) {
      tenants[tenant] = {
        salaryStructures: [...state.salaryStructures.values()].map(cloneSalaryStructure),
        payrollRuns: [...state.payrollRuns.values()].map(clonePayrollRun),
        payslips: [...state.payslips.values()].map(clonePayslip)
      };
    }
    return { version: PAYROLL_SNAPSHOT_VERSION, tenants };
  }

  restore(snapshot: unknown): void {
    if (!isPlainObject(snapshot)) throw corruptSnapshot("expected an object");
    if (snapshot.version !== PAYROLL_SNAPSHOT_VERSION) {
      throw new NabaError(
        "STORE_VERSION_UNSUPPORTED",
        `Payroll snapshot version ${String(snapshot.version)} is not supported`,
        { status: 500, details: { found: snapshot.version, supported: PAYROLL_SNAPSHOT_VERSION } }
      );
    }
    if (!isPlainObject(snapshot.tenants)) throw corruptSnapshot("tenants must be an object");
    const next = new Map<string, TenantPayroll>();
    for (const [tenant, raw] of Object.entries(snapshot.tenants)) {
      if (!isValidTenantId(tenant)) throw corruptSnapshot(`invalid tenant key "${tenant}"`);
      if (!isPlainObject(raw)) throw corruptSnapshot(`invalid tenant "${tenant}"`);
      next.set(tenant, this.parseTenant(tenant, raw));
    }
    this.tenants.clear();
    for (const [tenant, state] of next) this.tenants.set(tenant, state);
  }

  /* Internals -------------------------------------------------------------- */

  private buildStructure(
    employeeId: string,
    input: CreateSalaryStructureInput,
    tenant: string
  ): SalaryStructure {
    const baseSalary = this.normalizeMoney(input.baseSalary, input.currency);
    const components = this.buildComponents(input.components ?? []);
    const taxRate = input.taxRate === undefined ? 0 : assertTaxRate(input.taxRate);
    const effectiveFrom =
      optionalDate(input.effectiveFrom, "effectiveFrom") ?? new Date().toISOString().slice(0, 10);
    const effectiveTo = optionalDate(input.effectiveTo, "effectiveTo");
    if (effectiveTo && effectiveTo <= effectiveFrom) {
      throw new NabaError("VALIDATION_ERROR", "effectiveTo must be after effectiveFrom", {
        status: 400
      });
    }
    this.assertStructureTotals(baseSalary.amount, components);
    const now = new Date().toISOString();
    return {
      id: createId("sal"),
      tenantId: tenant,
      employeeId,
      baseSalary,
      components,
      taxRate,
      effectiveFrom,
      effectiveTo,
      status: "active",
      createdAt: now,
      updatedAt: now
    };
  }

  private buildComponents(value: unknown): SalaryComponent[] {
    if (value === undefined) return [];
    if (!Array.isArray(value)) {
      throw new NabaError("VALIDATION_ERROR", "components must be an array", { status: 400 });
    }
    return value.map((raw, index) => {
      if (!isPlainObject(raw)) {
        throw new NabaError("VALIDATION_ERROR", `components[${index}] must be an object`, {
          status: 400
        });
      }
      const type = assertEnum(raw.type, COMPONENT_TYPES, `components[${index}].type`);
      return {
        name: requiredString(raw.name, `components[${index}].name`),
        type,
        amount: assertNonNegativeInteger(raw.amount, `components[${index}].amount`)
      };
    });
  }

  private assertStructureTotals(baseSalary: number, components: SalaryComponent[]): void {
    const gross = baseSalary + components
      .filter((component) => component.type === "earning")
      .reduce((total, component) => total + component.amount, 0);
    const deductions = components
      .filter((component) => component.type === "deduction")
      .reduce((total, component) => total + component.amount, 0);
    if (deductions > gross) {
      throw new NabaError(
        "INVALID_SALARY_STRUCTURE",
        "Deductions cannot exceed gross salary",
        { status: 422, details: { gross, deductions } }
      );
    }
  }

  private buildPayslipDraft(
    employee: Employee,
    structure: SalaryStructure,
    period: string
  ): PayslipDraft {
    const earnings = structure.components
      .filter((component) => component.type === "earning")
      .map((component) => ({
        name: component.name,
        type: "earning" as const,
        amount: component.amount
      }));
    const deductions = structure.components
      .filter((component) => component.type === "deduction")
      .map((component) => ({
        name: component.name,
        type: "deduction" as const,
        amount: component.amount
      }));
    const gross = structure.baseSalary.amount +
      earnings.reduce((total, line) => total + line.amount, 0);
    const deductionTotal = deductions.reduce((total, line) => total + line.amount, 0);
    const taxAmount = Math.round((gross * structure.taxRate) / 100);
    const netAmount = gross - deductionTotal - taxAmount;
    if (netAmount < 0) {
      throw new NabaError(
        "INVALID_SALARY_STRUCTURE",
        `Net pay would be negative for employee ${employee.id}`,
        { status: 422, details: { gross, deductionTotal, taxAmount, netAmount } }
      );
    }
    return {
      employeeId: employee.id,
      employeeNumber: employee.employeeNumber,
      employeeName: `${employee.firstName} ${employee.lastName}`,
      currency: structure.baseSalary.currency,
      baseSalary: { ...structure.baseSalary },
      earnings,
      deductions,
      gross: { amount: gross, currency: structure.baseSalary.currency },
      tax: { amount: taxAmount, currency: structure.baseSalary.currency },
      net: { amount: netAmount, currency: structure.baseSalary.currency }
    };
  }

  private payableEmployees(employeeIds: string[] | undefined, tenant: string): Employee[] {
    const hrm = this.requireHrm();
    const all = hrm.listEmployees({}, tenant);
    const filter = employeeIds ? new Set(employeeIds) : undefined;
    return all.filter((employee) => {
      if (!PAYABLE_EMPLOYEE_STATUSES.includes(employee.status)) return false;
      if (filter && !filter.has(employee.id)) return false;
      return true;
    });
  }

  private requireEmployee(employeeId: string, tenant: string): Employee {
    const hrm = this.requireHrm();
    const employee = hrm.getEmployee(employeeId, tenant);
    if (!employee) {
      throw new NabaError("EMPLOYEE_NOT_FOUND", `Employee ${employeeId} not found`, {
        status: 404
      });
    }
    return employee;
  }

  private requireHrm(): HrmLike {
    if (!this.hrm) {
      throw new NabaError("MODULE_NOT_READY", "Payroll requires the hrm module", {
        status: 500
      });
    }
    return this.hrm;
  }

  private parseTenant(tenant: string, raw: Record<string, unknown>): TenantPayroll {
    const state = this.createTenant();
    for (const value of this.requireArray(raw.salaryStructures, "salaryStructures")) {
      const structure = parseSalaryStructure(value, tenant);
      if (state.salaryStructures.has(structure.id)) {
        throw corruptSnapshot(`duplicate salary structure ${structure.id}`);
      }
      state.salaryStructures.set(structure.id, structure);
    }
    for (const value of this.requireArray(raw.payrollRuns, "payrollRuns")) {
      const run = parsePayrollRun(value, tenant);
      if (state.payrollRuns.has(run.id)) throw corruptSnapshot(`duplicate payroll run ${run.id}`);
      state.payrollRuns.set(run.id, run);
    }
    for (const value of this.requireArray(raw.payslips, "payslips")) {
      const payslip = parsePayslip(value, tenant);
      if (state.payslips.has(payslip.id)) throw corruptSnapshot(`duplicate payslip ${payslip.id}`);
      state.payslips.set(payslip.id, payslip);
    }
    return state;
  }

  private requireArray(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) throw corruptSnapshot(`${field} must be an array`);
    return value;
  }

  private tenant(tenantId?: string): TenantPayroll {
    const id = normalizeTenantId(tenantId);
    let state = this.tenants.get(id);
    if (!state) {
      state = this.createTenant();
      this.tenants.set(id, state);
    }
    return state;
  }

  private createTenant(): TenantPayroll {
    return {
      salaryStructures: new Map(),
      payrollRuns: new Map(),
      payslips: new Map()
    };
  }

  private requireSalaryStructure(id: string, tenant: string): SalaryStructure {
    const structure = this.tenant(tenant).salaryStructures.get(id);
    if (!structure) {
      throw new NabaError("SALARY_STRUCTURE_NOT_FOUND", `Salary structure ${id} not found`, {
        status: 404
      });
    }
    return structure;
  }

  private requirePayrollRun(id: string, tenant: string): PayrollRun {
    const run = this.tenant(tenant).payrollRuns.get(id);
    if (!run) {
      throw new NabaError("PAYROLL_RUN_NOT_FOUND", `Payroll run ${id} not found`, {
        status: 404
      });
    }
    return run;
  }

  private normalizeMoney(amount: unknown, currency?: string): Money {
    if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 0) {
      throw new NabaError("VALIDATION_ERROR", "baseSalary must be a non-negative integer", {
        status: 400,
        details: { field: "baseSalary" }
      });
    }
    const code = normalizeCurrency(currency ?? this.currency);
    if (code !== this.currency) {
      throw new NabaError(
        "CURRENCY_MISMATCH",
        `Payroll is configured for ${this.currency}, received ${code}`,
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

function parseSalaryStructure(value: unknown, tenant: string): SalaryStructure {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid salary structure");
  const status = value.status;
  if (status !== "active" && status !== "archived") {
    throw corruptSnapshot("invalid salary structure status");
  }
  if (!Array.isArray(value.components)) throw corruptSnapshot("invalid salary components");
  return {
    id: snapshotString(value.id, "salaryStructure.id"),
    tenantId: tenant,
    employeeId: snapshotString(value.employeeId, "salaryStructure.employeeId"),
    baseSalary: snapshotMoney(value.baseSalary, "salaryStructure.baseSalary"),
    components: value.components.map((raw) => {
      if (!isPlainObject(raw)) throw corruptSnapshot("invalid salary component");
      const type = raw.type;
      if (type !== "earning" && type !== "deduction") throw corruptSnapshot("invalid component type");
      return {
        name: snapshotString(raw.name, "salaryComponent.name"),
        type,
        amount: snapshotInteger(raw.amount, "salaryComponent.amount")
      };
    }),
    taxRate: typeof value.taxRate === "number" ? value.taxRate : 0,
    effectiveFrom: snapshotString(value.effectiveFrom, "salaryStructure.effectiveFrom"),
    effectiveTo: snapshotOptionalString(value.effectiveTo, "salaryStructure.effectiveTo"),
    status,
    createdAt: snapshotString(value.createdAt, "salaryStructure.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "salaryStructure.updatedAt")
  };
}

function parsePayslipLine(value: unknown, field: string): PayslipLine {
  if (!isPlainObject(value)) throw corruptSnapshot(`${field} must be a line`);
  const type = value.type;
  if (type !== "earning" && type !== "deduction") throw corruptSnapshot("invalid payslip line type");
  return {
    name: snapshotString(value.name, `${field}.name`),
    type,
    amount: snapshotInteger(value.amount, `${field}.amount`)
  };
}

function parsePayslip(value: unknown, tenant: string): Payslip {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid payslip");
  const status = value.status;
  if (status !== "draft" && status !== "issued" && status !== "void") {
    throw corruptSnapshot("invalid payslip status");
  }
  if (!Array.isArray(value.earnings) || !Array.isArray(value.deductions)) {
    throw corruptSnapshot("invalid payslip lines");
  }
  return {
    id: snapshotString(value.id, "payslip.id"),
    tenantId: tenant,
    payrollRunId: snapshotString(value.payrollRunId, "payslip.payrollRunId"),
    employeeId: snapshotString(value.employeeId, "payslip.employeeId"),
    employeeNumber: snapshotString(value.employeeNumber, "payslip.employeeNumber"),
    employeeName: snapshotString(value.employeeName, "payslip.employeeName"),
    period: snapshotString(value.period, "payslip.period"),
    currency: snapshotString(value.currency, "payslip.currency"),
    baseSalary: snapshotMoney(value.baseSalary, "payslip.baseSalary"),
    earnings: value.earnings.map((line) => parsePayslipLine(line, "payslip.earnings")),
    deductions: value.deductions.map((line) => parsePayslipLine(line, "payslip.deductions")),
    gross: snapshotMoney(value.gross, "payslip.gross"),
    tax: snapshotMoney(value.tax, "payslip.tax"),
    net: snapshotMoney(value.net, "payslip.net"),
    status,
    createdAt: snapshotString(value.createdAt, "payslip.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "payslip.updatedAt")
  };
}

function parsePayrollRun(value: unknown, tenant: string): PayrollRun {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid payroll run");
  const status = value.status;
  if (status !== "draft" && status !== "completed" && status !== "cancelled") {
    throw corruptSnapshot("invalid payroll run status");
  }
  if (!Array.isArray(value.payslipIds)) throw corruptSnapshot("invalid payroll payslips");
  return {
    id: snapshotString(value.id, "payrollRun.id"),
    tenantId: tenant,
    period: snapshotString(value.period, "payrollRun.period"),
    periodStart: snapshotString(value.periodStart, "payrollRun.periodStart"),
    periodEnd: snapshotString(value.periodEnd, "payrollRun.periodEnd"),
    status,
    employeeCount: snapshotInteger(value.employeeCount, "payrollRun.employeeCount"),
    grossTotal: snapshotInteger(value.grossTotal, "payrollRun.grossTotal"),
    deductionTotal: snapshotInteger(value.deductionTotal, "payrollRun.deductionTotal"),
    taxTotal: snapshotInteger(value.taxTotal, "payrollRun.taxTotal"),
    netTotal: snapshotInteger(value.netTotal, "payrollRun.netTotal"),
    payslipIds: value.payslipIds.map((id) => snapshotString(id, "payrollRun.payslipId")),
    currency: snapshotString(value.currency, "payrollRun.currency"),
    createdAt: snapshotString(value.createdAt, "payrollRun.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "payrollRun.updatedAt"),
    completedAt: snapshotOptionalString(value.completedAt, "payrollRun.completedAt")
  };
}

function normalizeCurrency(value: string | undefined): string {
  const code = String(value ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new NabaError("PAYROLL_CONFIG_INVALID", "currency must be a three-letter ISO code");
  }
  return code;
}

/* -------------------------------------------------------------------------- */
/* Module factory                                                             */
/* -------------------------------------------------------------------------- */

export interface PayrollModuleOptions {
  currency?: string;
  hrm?: HrmLike;
  store?: StateStore;
}

export function createPayrollModule(options: PayrollModuleOptions = {}): NabaModule & {
  service: PayrollService;
} {
  const service = new PayrollServiceImpl(options);
  const store = options.store;

  return {
    name: "payroll",
    version: "0.1.0",
    service,
    async register(context) {
      const hrm = context.services.tryGet<HrmLike>("hrm");
      if (!hrm) {
        throw new NabaError("MODULE_NOT_READY", "Payroll requires the hrm module");
      }
      service.bind(hrm);
      if (store) {
        await store.init();
        const snapshot = await store.load<unknown>(PAYROLL_STATE_KEY);
        if (snapshot !== undefined) service.restore(snapshot);
        service.setPersistence((next) => {
          void store.save(PAYROLL_STATE_KEY, next).catch((error: unknown) => {
            context.logger.error("payroll persistence failed", {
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
          source: "payroll",
          correlationId: String(
            data.payrollRunId ??
              data.payslipId ??
              data.salaryStructureId ??
              data.employeeId ??
              "payroll"
          ),
          data
        });
      });
      context.services.set("payroll", service);

      const tenantOf = (tenantId?: string): string => tenantId ?? DEFAULT_TENANT;

      context.addRoute({
        method: "GET",
        path: "/api/payroll/salary-structures",
        handler: (ctx) =>
          json({
            salaryStructures: service.listSalaryStructures(
              {
                employeeId: ctx.query.get("employeeId") ?? undefined,
                status: (ctx.query.get("status") as SalaryStructureStatus | null) ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/payroll/salary-structures",
        handler: async (ctx) =>
          json(
            {
              salaryStructure: service.createSalaryStructure(
                await body<CreateSalaryStructureInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/payroll/employees/:id/salary-structure",
        handler: (ctx) => {
          const structure = service.getActiveSalaryStructure(
            ctx.params.id ?? "",
            tenantOf(ctx.tenantId)
          );
          if (!structure) {
            throw new NabaError("SALARY_STRUCTURE_NOT_FOUND", "Active salary structure not found", {
              status: 404
            });
          }
          return json({ salaryStructure: structure });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/payroll/employees/:id/salary-structure/revise",
        handler: async (ctx) =>
          json({
            salaryStructure: service.reviseSalaryStructure(
              ctx.params.id ?? "",
              await body<CreateSalaryStructureInput>(ctx),
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "GET",
        path: "/api/payroll/salary-structures/:id",
        handler: (ctx) => {
          const structure = service.getSalaryStructure(
            ctx.params.id ?? "",
            tenantOf(ctx.tenantId)
          );
          if (!structure) {
            throw new NabaError("SALARY_STRUCTURE_NOT_FOUND", "Salary structure not found", {
              status: 404
            });
          }
          return json({ salaryStructure: structure });
        }
      });
      context.addRoute({
        method: "PATCH",
        path: "/api/payroll/salary-structures/:id",
        handler: async (ctx) =>
          json({
            salaryStructure: service.updateSalaryStructure(
              ctx.params.id ?? "",
              await body<UpdateSalaryStructureInput>(ctx),
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/payroll/salary-structures/:id/archive",
        handler: (ctx) =>
          json({
            salaryStructure: service.archiveSalaryStructure(
              ctx.params.id ?? "",
              tenantOf(ctx.tenantId)
            )
          })
      });

      context.addRoute({
        method: "POST",
        path: "/api/payroll/preview",
        handler: async (ctx) => {
          const input = await body<{ period: string; employeeIds?: string[] }>(ctx);
          return json(
            service.previewPayroll(
              input.period,
              input.employeeIds,
              tenantOf(ctx.tenantId)
            )
          );
        }
      });
      context.addRoute({
        method: "GET",
        path: "/api/payroll/runs",
        handler: (ctx) =>
          json({
            payrollRuns: service.listPayrollRuns(
              {
                period: ctx.query.get("period") ?? undefined,
                status: (ctx.query.get("status") as PayrollRunStatus | null) ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/payroll/runs",
        handler: async (ctx) => {
          const input = await body<{ period: string; employeeIds?: string[] }>(ctx);
          return json(
            {
              payrollRun: service.createPayrollRun(
                input.period,
                input.employeeIds,
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          );
        }
      });
      context.addRoute({
        method: "GET",
        path: "/api/payroll/runs/:id",
        handler: (ctx) => {
          const run = service.getPayrollRun(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!run) {
            throw new NabaError("PAYROLL_RUN_NOT_FOUND", "Payroll run not found", { status: 404 });
          }
          return json({ payrollRun: run });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/payroll/runs/:id/process",
        handler: (ctx) =>
          json({
            payrollRun: service.processPayrollRun(ctx.params.id ?? "", tenantOf(ctx.tenantId))
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/payroll/runs/:id/cancel",
        handler: (ctx) =>
          json({
            payrollRun: service.cancelPayrollRun(ctx.params.id ?? "", tenantOf(ctx.tenantId))
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/payroll/run",
        handler: async (ctx) => {
          const input = await body<{ period: string; employeeIds?: string[] }>(ctx);
          return json(
            {
              payrollRun: service.runPayroll(
                input.period,
                input.employeeIds,
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          );
        }
      });
      context.addRoute({
        method: "GET",
        path: "/api/payroll/payslips",
        handler: (ctx) =>
          json({
            payslips: service.listPayslips(
              {
                payrollRunId: ctx.query.get("payrollRunId") ?? undefined,
                employeeId: ctx.query.get("employeeId") ?? undefined,
                period: ctx.query.get("period") ?? undefined,
                status: (ctx.query.get("status") as PayslipStatus | null) ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "GET",
        path: "/api/payroll/payslips/:id",
        handler: (ctx) => {
          const payslip = service.getPayslip(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!payslip) {
            throw new NabaError("PAYSLIP_NOT_FOUND", "Payslip not found", { status: 404 });
          }
          return json({ payslip });
        }
      });
      context.addRoute({
        method: "GET",
        path: "/api/payroll/summary",
        handler: (ctx) =>
          json(
            service.summary(
              ctx.query.get("year") ? Number(ctx.query.get("year")) : undefined,
              tenantOf(ctx.tenantId)
            )
          )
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
