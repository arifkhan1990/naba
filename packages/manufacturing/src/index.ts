import {
  createId,
  DEFAULT_TENANT,
  isValidTenantId,
  NabaError,
  normalizeTenantId
} from "@nabasolution/core";
import type { NabaModule, NabaRequest, StateStore } from "@nabasolution/core";
import { json } from "@nabasolution/runtime";

/* -------------------------------------------------------------------------- */
/* Public types                                                               */
/* -------------------------------------------------------------------------- */

export type WorkCenterStatus = "active" | "inactive";
export type BomStatus = "draft" | "active" | "archived";
export type RoutingStatus = "active" | "archived";
export type WorkOrderStatus = "draft" | "released" | "in_progress" | "completed" | "cancelled";
export type InspectionType = "incoming" | "in_process" | "final";
export type InspectionStatus = "pending" | "passed" | "failed";

export interface WorkCenter {
  id: string;
  tenantId: string;
  name: string;
  code?: string;
  capacityPerDay: number;
  costPerHour: number;
  status: WorkCenterStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BomLine {
  componentId: string;
  description?: string;
  quantity: number;
  scrapPercent: number;
}

export interface BomLineInput {
  componentId: string;
  description?: string;
  quantity: number;
  scrapPercent?: number;
}

export interface BillOfMaterials {
  id: string;
  tenantId: string;
  productId: string;
  name: string;
  version: string;
  outputQuantity: number;
  lines: BomLine[];
  status: BomStatus;
  createdAt: string;
  updatedAt: string;
}

export interface RoutingOperation {
  sequence: number;
  name: string;
  workCenterId: string;
  setupMinutes: number;
  runMinutesPerUnit: number;
}

export interface Routing {
  id: string;
  tenantId: string;
  productId: string;
  name: string;
  operations: RoutingOperation[];
  status: RoutingStatus;
  createdAt: string;
  updatedAt: string;
}

export interface MaterialRequirement {
  componentId: string;
  description?: string;
  quantity: number;
}

export interface WorkOrder {
  id: string;
  tenantId: string;
  number: string;
  productId: string;
  bomId: string;
  routingId?: string;
  quantity: number;
  producedQuantity: number;
  scrappedQuantity: number;
  materials: MaterialRequirement[];
  status: WorkOrderStatus;
  plannedStart?: string;
  plannedEnd?: string;
  actualStart?: string;
  actualEnd?: string;
  materialReservationId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProductionReport {
  id: string;
  tenantId: string;
  workOrderId: string;
  quantityProduced: number;
  quantityScrapped: number;
  reportedAt: string;
  operatorId?: string;
  notes?: string;
  createdAt: string;
}

export interface QualityInspection {
  id: string;
  tenantId: string;
  workOrderId: string;
  type: InspectionType;
  status: InspectionStatus;
  sampleSize: number;
  defects: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateWorkCenterInput {
  name: string;
  code?: string;
  capacityPerDay?: number;
  costPerHour?: number;
}

export interface UpdateWorkCenterInput {
  name?: string;
  code?: string;
  capacityPerDay?: number;
  costPerHour?: number;
  status?: WorkCenterStatus;
}

export interface CreateBomInput {
  productId: string;
  name: string;
  version?: string;
  outputQuantity?: number;
  lines: BomLineInput[];
}

export interface CreateRoutingInput {
  productId: string;
  name: string;
  operations: Array<{
    sequence?: number;
    name: string;
    workCenterId: string;
    setupMinutes?: number;
    runMinutesPerUnit?: number;
  }>;
}

export interface CreateWorkOrderInput {
  productId: string;
  bomId: string;
  quantity: number;
  routingId?: string;
  plannedStart?: string;
  plannedEnd?: string;
}

export interface ReportProductionInput {
  workOrderId: string;
  quantityProduced: number;
  quantityScrapped?: number;
  reportedAt?: string;
  operatorId?: string;
  notes?: string;
}

export interface CreateInspectionInput {
  workOrderId: string;
  type: InspectionType;
  sampleSize?: number;
  defects?: number;
  notes?: string;
}

export interface WorkCenterFilter {
  q?: string;
  status?: WorkCenterStatus;
}

export interface BomFilter {
  q?: string;
  productId?: string;
  status?: BomStatus;
}

export interface RoutingFilter {
  q?: string;
  productId?: string;
  status?: RoutingStatus;
}

export interface WorkOrderFilter {
  q?: string;
  productId?: string;
  status?: WorkOrderStatus;
}

export interface ManufacturingSummary {
  activeBoms: number;
  activeRoutings: number;
  activeWorkCenters: number;
  openWorkOrders: number;
  inProgress: number;
  completed: number;
  producedQuantity: number;
  scrappedQuantity: number;
  scrapRate: number;
  pendingInspections: number;
}

export interface ManufacturingTenantState {
  workCenters: WorkCenter[];
  boms: BillOfMaterials[];
  routings: Routing[];
  workOrders: WorkOrder[];
  productionReports: ProductionReport[];
  inspections: QualityInspection[];
}

export interface ManufacturingSnapshot {
  version: 1;
  tenants: Record<string, ManufacturingTenantState>;
}

export const MANUFACTURING_SNAPSHOT_VERSION = 1;
export const MANUFACTURING_STATE_KEY = "manufacturing";

interface InventoryLike {
  get(sku: string, tenantId?: string): { quantity: number; reserved: number } | undefined;
  reserve(
    items: Array<{ sku: string; quantity: number }>,
    reference: string,
    tenantId?: string
  ): { id: string };
  commit(id: string, tenantId?: string): void;
  release(id: string, tenantId?: string): void;
  restock(sku: string, quantity: number, tenantId?: string): void;
}

export interface ManufacturingService {
  listWorkCenters(filter?: WorkCenterFilter, tenantId?: string): WorkCenter[];
  getWorkCenter(id: string, tenantId?: string): WorkCenter | undefined;
  createWorkCenter(input: CreateWorkCenterInput, tenantId?: string): WorkCenter;
  updateWorkCenter(id: string, patch: UpdateWorkCenterInput, tenantId?: string): WorkCenter;
  archiveWorkCenter(id: string, tenantId?: string): WorkCenter;

  listBoms(filter?: BomFilter, tenantId?: string): BillOfMaterials[];
  getBom(id: string, tenantId?: string): BillOfMaterials | undefined;
  createBom(input: CreateBomInput, tenantId?: string): BillOfMaterials;
  activateBom(id: string, tenantId?: string): BillOfMaterials;
  archiveBom(id: string, tenantId?: string): BillOfMaterials;
  materialRequirements(bomId: string, quantity: number, tenantId?: string): MaterialRequirement[];

  listRoutings(filter?: RoutingFilter, tenantId?: string): Routing[];
  getRouting(id: string, tenantId?: string): Routing | undefined;
  createRouting(input: CreateRoutingInput, tenantId?: string): Routing;
  archiveRouting(id: string, tenantId?: string): Routing;

  listWorkOrders(filter?: WorkOrderFilter, tenantId?: string): WorkOrder[];
  getWorkOrder(id: string, tenantId?: string): WorkOrder | undefined;
  createWorkOrder(input: CreateWorkOrderInput, tenantId?: string): WorkOrder;
  releaseWorkOrder(id: string, tenantId?: string): WorkOrder;
  startWorkOrder(id: string, tenantId?: string): WorkOrder;
  reportProduction(input: ReportProductionInput, tenantId?: string): ProductionReport;
  cancelWorkOrder(id: string, reason?: string, tenantId?: string): WorkOrder;

  listProductionReports(workOrderId?: string, tenantId?: string): ProductionReport[];
  listInspections(workOrderId?: string, tenantId?: string): QualityInspection[];
  getInspection(id: string, tenantId?: string): QualityInspection | undefined;
  createInspection(input: CreateInspectionInput, tenantId?: string): QualityInspection;
  completeInspection(
    id: string,
    status: Exclude<InspectionStatus, "pending">,
    defects?: number,
    tenantId?: string
  ): QualityInspection;

  summary(tenantId?: string): ManufacturingSummary;
}

/* -------------------------------------------------------------------------- */
/* Constants                                                                  */
/* -------------------------------------------------------------------------- */

const WORK_CENTER_STATUSES: WorkCenterStatus[] = ["active", "inactive"];
const BOM_STATUSES: BomStatus[] = ["draft", "active", "archived"];
const ROUTING_STATUSES: RoutingStatus[] = ["active", "archived"];
const WORK_ORDER_STATUSES: WorkOrderStatus[] = [
  "draft",
  "released",
  "in_progress",
  "completed",
  "cancelled"
];
const INSPECTION_TYPES: InspectionType[] = ["incoming", "in_process", "final"];
const INSPECTION_STATUSES: InspectionStatus[] = ["pending", "passed", "failed"];

type PersistHook = (snapshot: ManufacturingSnapshot) => void;
type EventSink = (type: string, data: Record<string, unknown>, tenantId: string) => void;

interface TenantManufacturing {
  workCenters: Map<string, WorkCenter>;
  boms: Map<string, BillOfMaterials>;
  routings: Map<string, Routing>;
  workOrders: Map<string, WorkOrder>;
  productionReports: Map<string, ProductionReport>;
  inspections: Map<string, QualityInspection>;
}

/* -------------------------------------------------------------------------- */
/* Validation helpers                                                         */
/* -------------------------------------------------------------------------- */

function corruptSnapshot(reason: string): NabaError {
  return new NabaError("STORE_CORRUPT", `Manufacturing snapshot is corrupt: ${reason}`, {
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

function assertNonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new NabaError("VALIDATION_ERROR", `${field} must be a non-negative integer`, {
      status: 400,
      details: { field }
    });
  }
  return value;
}

function assertPercent(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new NabaError("VALIDATION_ERROR", `${field} must be between 0 and 100`, {
      status: 400,
      details: { field }
    });
  }
  return Math.round(value * 100) / 100;
}

function matches(query: string | undefined, ...values: Array<string | undefined>): boolean {
  if (!query?.trim()) return true;
  const needle = query.trim().toLowerCase();
  return values.some((value) => value?.toLowerCase().includes(needle));
}

function cloneWorkCenter(value: WorkCenter): WorkCenter {
  return { ...value };
}

function cloneBomLine(value: BomLine): BomLine {
  return { ...value };
}

function cloneBom(value: BillOfMaterials): BillOfMaterials {
  return { ...value, lines: value.lines.map(cloneBomLine) };
}

function cloneRouting(value: Routing): Routing {
  return { ...value, operations: value.operations.map((operation) => ({ ...operation })) };
}

function cloneRequirement(value: MaterialRequirement): MaterialRequirement {
  return { ...value };
}

function cloneWorkOrder(value: WorkOrder): WorkOrder {
  return {
    ...value,
    materials: value.materials.map(cloneRequirement)
  };
}

function cloneReport(value: ProductionReport): ProductionReport {
  return { ...value };
}

function cloneInspection(value: QualityInspection): QualityInspection {
  return { ...value };
}

/* -------------------------------------------------------------------------- */
/* Service implementation                                                     */
/* -------------------------------------------------------------------------- */

class ManufacturingServiceImpl implements ManufacturingService {
  private readonly tenants = new Map<string, TenantManufacturing>();
  private inventory: InventoryLike | undefined;
  private eventSink: EventSink | undefined;
  private persistHook: PersistHook | undefined;
  private readonly allowOverproduction: boolean;

  constructor(options: ManufacturingModuleOptions) {
    this.inventory = options.inventory;
    this.allowOverproduction = options.allowOverproduction ?? false;
    this.tenants.set(DEFAULT_TENANT, this.createTenant());
  }

  bindInventory(inventory: InventoryLike | undefined): void {
    this.inventory = inventory;
  }

  /* Work centers ----------------------------------------------------------- */

  listWorkCenters(filter: WorkCenterFilter = {}, tenantId?: string): WorkCenter[] {
    if (filter.status !== undefined) assertEnum(filter.status, WORK_CENTER_STATUSES, "status");
    return [...this.tenant(tenantId).workCenters.values()]
      .filter(
        (center) =>
          (filter.status === undefined || center.status === filter.status) &&
          matches(filter.q, center.name, center.code)
      )
      .map(cloneWorkCenter)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  getWorkCenter(id: string, tenantId?: string): WorkCenter | undefined {
    const center = this.tenant(tenantId).workCenters.get(id);
    return center ? cloneWorkCenter(center) : undefined;
  }

  createWorkCenter(input: CreateWorkCenterInput, tenantId?: string): WorkCenter {
    const tenant = normalizeTenantId(tenantId);
    const name = requiredString(input?.name, "name");
    const capacityPerDay =
      input.capacityPerDay === undefined ? 8 : assertPositiveInteger(input.capacityPerDay, "capacityPerDay");
    const costPerHour =
      input.costPerHour === undefined ? 0 : assertNonNegativeInteger(input.costPerHour, "costPerHour");
    const now = new Date().toISOString();
    const center: WorkCenter = {
      id: createId("wc"),
      tenantId: tenant,
      name,
      code: optionalString(input.code, "code"),
      capacityPerDay,
      costPerHour,
      status: "active",
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).workCenters.set(center.id, center);
    this.emit("manufacturing.work_center.created", { workCenterId: center.id, name }, tenant);
    this.persist();
    return cloneWorkCenter(center);
  }

  updateWorkCenter(id: string, patch: UpdateWorkCenterInput, tenantId?: string): WorkCenter {
    const tenant = normalizeTenantId(tenantId);
    const center = this.requireWorkCenter(id, tenant);
    if (patch.name !== undefined) center.name = requiredString(patch.name, "name");
    if (patch.code !== undefined) center.code = optionalString(patch.code, "code");
    if (patch.capacityPerDay !== undefined) {
      center.capacityPerDay = assertPositiveInteger(patch.capacityPerDay, "capacityPerDay");
    }
    if (patch.costPerHour !== undefined) {
      center.costPerHour = assertNonNegativeInteger(patch.costPerHour, "costPerHour");
    }
    if (patch.status !== undefined) {
      center.status = assertEnum(patch.status, WORK_CENTER_STATUSES, "status");
    }
    center.updatedAt = new Date().toISOString();
    this.persist();
    return cloneWorkCenter(center);
  }

  archiveWorkCenter(id: string, tenantId?: string): WorkCenter {
    return this.updateWorkCenter(id, { status: "inactive" }, tenantId);
  }

  /* BOMs ------------------------------------------------------------------- */

  listBoms(filter: BomFilter = {}, tenantId?: string): BillOfMaterials[] {
    if (filter.status !== undefined) assertEnum(filter.status, BOM_STATUSES, "status");
    return [...this.tenant(tenantId).boms.values()]
      .filter(
        (bom) =>
          (filter.status === undefined || bom.status === filter.status) &&
          (filter.productId === undefined || bom.productId === filter.productId) &&
          matches(filter.q, bom.name, bom.productId, bom.version)
      )
      .map(cloneBom)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getBom(id: string, tenantId?: string): BillOfMaterials | undefined {
    const bom = this.tenant(tenantId).boms.get(id);
    return bom ? cloneBom(bom) : undefined;
  }

  createBom(input: CreateBomInput, tenantId?: string): BillOfMaterials {
    const tenant = normalizeTenantId(tenantId);
    const productId = requiredString(input?.productId, "productId");
    const name = requiredString(input.name, "name");
    const version = optionalString(input.version, "version") ?? "1";
    const outputQuantity =
      input.outputQuantity === undefined
        ? 1
        : assertPositiveInteger(input.outputQuantity, "outputQuantity");
    if (!Array.isArray(input.lines) || input.lines.length === 0) {
      throw new NabaError("VALIDATION_ERROR", "At least one BOM line is required", {
        status: 400
      });
    }
    const seen = new Set<string>();
    const lines = input.lines.map((line, index) => {
      const componentId = requiredString(line.componentId, `lines[${index}].componentId`);
      if (seen.has(componentId)) {
        throw new NabaError("DUPLICATE_BOM_COMPONENT", `Duplicate component ${componentId}`, {
          status: 409
        });
      }
      seen.add(componentId);
      return {
        componentId,
        description: optionalString(line.description, `lines[${index}].description`),
        quantity: assertPositiveInteger(line.quantity, `lines[${index}].quantity`),
        scrapPercent:
          line.scrapPercent === undefined
            ? 0
            : assertPercent(line.scrapPercent, `lines[${index}].scrapPercent`)
      };
    });
    const now = new Date().toISOString();
    const bom: BillOfMaterials = {
      id: createId("bom"),
      tenantId: tenant,
      productId,
      name,
      version,
      outputQuantity,
      lines,
      status: "draft",
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).boms.set(bom.id, bom);
    this.emit("manufacturing.bom.created", { bomId: bom.id, productId, version }, tenant);
    this.persist();
    return cloneBom(bom);
  }

  activateBom(id: string, tenantId?: string): BillOfMaterials {
    const tenant = normalizeTenantId(tenantId);
    const bom = this.requireBom(id, tenant);
    if (bom.status === "active") return cloneBom(bom);
    if (bom.status === "archived") {
      throw new NabaError("BOM_ARCHIVED", `BOM ${id} is archived`, { status: 409 });
    }
    for (const other of this.tenant(tenant).boms.values()) {
      if (other.id !== bom.id && other.productId === bom.productId && other.status === "active") {
        other.status = "archived";
        other.updatedAt = new Date().toISOString();
        this.emit(
          "manufacturing.bom.archived",
          { bomId: other.id, productId: other.productId, supersededBy: bom.id },
          tenant
        );
      }
    }
    bom.status = "active";
    bom.updatedAt = new Date().toISOString();
    this.emit("manufacturing.bom.activated", { bomId: bom.id, productId: bom.productId }, tenant);
    this.persist();
    return cloneBom(bom);
  }

  archiveBom(id: string, tenantId?: string): BillOfMaterials {
    const tenant = normalizeTenantId(tenantId);
    const bom = this.requireBom(id, tenant);
    if (bom.status === "archived") return cloneBom(bom);
    bom.status = "archived";
    bom.updatedAt = new Date().toISOString();
    this.emit("manufacturing.bom.archived", { bomId: bom.id, productId: bom.productId }, tenant);
    this.persist();
    return cloneBom(bom);
  }

  materialRequirements(bomId: string, quantity: number, tenantId?: string): MaterialRequirement[] {
    const tenant = normalizeTenantId(tenantId);
    const bom = this.requireBom(bomId, tenant);
    const orderQuantity = assertPositiveInteger(quantity, "quantity");
    return this.requirementsFor(bom, orderQuantity);
  }

  /* Routings --------------------------------------------------------------- */

  listRoutings(filter: RoutingFilter = {}, tenantId?: string): Routing[] {
    if (filter.status !== undefined) assertEnum(filter.status, ROUTING_STATUSES, "status");
    return [...this.tenant(tenantId).routings.values()]
      .filter(
        (routing) =>
          (filter.status === undefined || routing.status === filter.status) &&
          (filter.productId === undefined || routing.productId === filter.productId) &&
          matches(filter.q, routing.name, routing.productId)
      )
      .map(cloneRouting)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getRouting(id: string, tenantId?: string): Routing | undefined {
    const routing = this.tenant(tenantId).routings.get(id);
    return routing ? cloneRouting(routing) : undefined;
  }

  createRouting(input: CreateRoutingInput, tenantId?: string): Routing {
    const tenant = normalizeTenantId(tenantId);
    const productId = requiredString(input?.productId, "productId");
    const name = requiredString(input.name, "name");
    if (!Array.isArray(input.operations) || input.operations.length === 0) {
      throw new NabaError("VALIDATION_ERROR", "At least one routing operation is required", {
        status: 400
      });
    }
    const operations = input.operations.map((operation, index) => {
      const workCenterId = requiredString(
        operation.workCenterId,
        `operations[${index}].workCenterId`
      );
      this.requireWorkCenter(workCenterId, tenant);
      return {
        sequence:
          operation.sequence === undefined
            ? (index + 1) * 10
            : assertPositiveInteger(operation.sequence, `operations[${index}].sequence`),
        name: requiredString(operation.name, `operations[${index}].name`),
        workCenterId,
        setupMinutes:
          operation.setupMinutes === undefined
            ? 0
            : assertNonNegativeInteger(operation.setupMinutes, `operations[${index}].setupMinutes`),
        runMinutesPerUnit:
          operation.runMinutesPerUnit === undefined
            ? 0
            : assertNonNegativeInteger(
                operation.runMinutesPerUnit,
                `operations[${index}].runMinutesPerUnit`
              )
      };
    });
    const sequences = new Set(operations.map((operation) => operation.sequence));
    if (sequences.size !== operations.length) {
      throw new NabaError("DUPLICATE_OPERATION_SEQUENCE", "Routing sequences must be unique", {
        status: 409
      });
    }
    operations.sort((a, b) => a.sequence - b.sequence);
    const now = new Date().toISOString();
    const routing: Routing = {
      id: createId("rtg"),
      tenantId: tenant,
      productId,
      name,
      operations,
      status: "active",
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).routings.set(routing.id, routing);
    this.emit("manufacturing.routing.created", { routingId: routing.id, productId }, tenant);
    this.persist();
    return cloneRouting(routing);
  }

  archiveRouting(id: string, tenantId?: string): Routing {
    const routing = this.requireRouting(id, normalizeTenantId(tenantId));
    if (routing.status === "archived") return cloneRouting(routing);
    routing.status = "archived";
    routing.updatedAt = new Date().toISOString();
    this.persist();
    return cloneRouting(routing);
  }

  /* Work orders ------------------------------------------------------------ */

  listWorkOrders(filter: WorkOrderFilter = {}, tenantId?: string): WorkOrder[] {
    if (filter.status !== undefined) assertEnum(filter.status, WORK_ORDER_STATUSES, "status");
    return [...this.tenant(tenantId).workOrders.values()]
      .filter(
        (order) =>
          (filter.status === undefined || order.status === filter.status) &&
          (filter.productId === undefined || order.productId === filter.productId) &&
          matches(filter.q, order.number, order.productId, order.bomId)
      )
      .map(cloneWorkOrder)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getWorkOrder(id: string, tenantId?: string): WorkOrder | undefined {
    const order = this.tenant(tenantId).workOrders.get(id);
    return order ? cloneWorkOrder(order) : undefined;
  }

  createWorkOrder(input: CreateWorkOrderInput, tenantId?: string): WorkOrder {
    const tenant = normalizeTenantId(tenantId);
    const productId = requiredString(input?.productId, "productId");
    const bomId = requiredString(input.bomId, "bomId");
    const bom = this.requireBom(bomId, tenant);
    if (bom.productId !== productId) {
      throw new NabaError("BOM_PRODUCT_MISMATCH", `BOM ${bomId} is for ${bom.productId}`, {
        status: 409
      });
    }
    const quantity = assertPositiveInteger(input.quantity, "quantity");
    const routingId = optionalString(input.routingId, "routingId");
    if (routingId) {
      const routing = this.requireRouting(routingId, tenant);
      if (routing.productId !== productId) {
        throw new NabaError(
          "ROUTING_PRODUCT_MISMATCH",
          `Routing ${routingId} is for ${routing.productId}`,
          { status: 409 }
        );
      }
    }
    const now = new Date().toISOString();
    const order: WorkOrder = {
      id: createId("wo"),
      tenantId: tenant,
      number: this.nextWorkOrderNumber(tenant),
      productId,
      bomId,
      routingId,
      quantity,
      producedQuantity: 0,
      scrappedQuantity: 0,
      materials: this.requirementsFor(bom, quantity),
      status: "draft",
      plannedStart: optionalDate(input.plannedStart, "plannedStart"),
      plannedEnd: optionalDate(input.plannedEnd, "plannedEnd"),
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).workOrders.set(order.id, order);
    this.emit(
      "manufacturing.work_order.created",
      { workOrderId: order.id, number: order.number, productId, quantity },
      tenant
    );
    this.persist();
    return cloneWorkOrder(order);
  }

  releaseWorkOrder(id: string, tenantId?: string): WorkOrder {
    const tenant = normalizeTenantId(tenantId);
    const order = this.requireWorkOrder(id, tenant);
    if (order.status === "released") return cloneWorkOrder(order);
    if (order.status !== "draft") {
      throw new NabaError("INVALID_WORK_ORDER_STATE", `Work order ${id} is ${order.status}`, {
        status: 409
      });
    }
    const bom = this.requireBom(order.bomId, tenant);
    if (bom.status !== "active") {
      throw new NabaError(
        "BOM_NOT_ACTIVE",
        `BOM ${bom.id} must be active before releasing ${order.number}`,
        { status: 409 }
      );
    }
    order.status = "released";
    order.updatedAt = new Date().toISOString();
    this.emit(
      "manufacturing.work_order.released",
      { workOrderId: order.id, number: order.number },
      tenant
    );
    this.persist();
    return cloneWorkOrder(order);
  }

  startWorkOrder(id: string, tenantId?: string): WorkOrder {
    const tenant = normalizeTenantId(tenantId);
    const order = this.requireWorkOrder(id, tenant);
    if (order.status === "in_progress") return cloneWorkOrder(order);
    if (order.status !== "released") {
      throw new NabaError("INVALID_WORK_ORDER_STATE", `Work order ${id} is ${order.status}`, {
        status: 409
      });
    }
    if (this.inventory && order.materials.length > 0) {
      const reservation = this.inventory.reserve(
        order.materials.map((material) => ({
          sku: material.componentId,
          quantity: material.quantity
        })),
        order.number,
        tenant
      );
      order.materialReservationId = reservation.id;
    }
    order.status = "in_progress";
    order.actualStart = new Date().toISOString();
    order.updatedAt = order.actualStart;
    this.emit(
      "manufacturing.work_order.started",
      {
        workOrderId: order.id,
        number: order.number,
        reservationId: order.materialReservationId ?? null
      },
      tenant
    );
    this.persist();
    return cloneWorkOrder(order);
  }

  reportProduction(input: ReportProductionInput, tenantId?: string): ProductionReport {
    const tenant = normalizeTenantId(tenantId);
    const workOrderId = requiredString(input?.workOrderId, "workOrderId");
    const order = this.requireWorkOrder(workOrderId, tenant);
    if (order.status !== "in_progress") {
      throw new NabaError(
        "INVALID_WORK_ORDER_STATE",
        `Work order ${workOrderId} is ${order.status}; start it before reporting production`,
        { status: 409 }
      );
    }
    const produced = assertNonNegativeInteger(input.quantityProduced, "quantityProduced");
    const scrapped =
      input.quantityScrapped === undefined
        ? 0
        : assertNonNegativeInteger(input.quantityScrapped, "quantityScrapped");
    if (produced + scrapped === 0) {
      throw new NabaError("VALIDATION_ERROR", "Report at least one produced or scrapped unit", {
        status: 400
      });
    }
    const remaining = order.quantity - order.producedQuantity - order.scrappedQuantity;
    if (!this.allowOverproduction && produced + scrapped > remaining) {
      throw new NabaError(
        "OVER_PRODUCTION",
        `Report exceeds the remaining quantity ${remaining}`,
        { status: 409, details: { remaining, produced, scrapped } }
      );
    }
    const now = new Date().toISOString();
    const report: ProductionReport = {
      id: createId("prpt"),
      tenantId: tenant,
      workOrderId,
      quantityProduced: produced,
      quantityScrapped: scrapped,
      reportedAt: optionalDate(input.reportedAt, "reportedAt") ??
        now.slice(0, 10),
      operatorId: optionalString(input.operatorId, "operatorId"),
      notes: optionalString(input.notes, "notes"),
      createdAt: now
    };
    this.tenant(tenant).productionReports.set(report.id, report);
    order.producedQuantity += produced;
    order.scrappedQuantity += scrapped;
    order.updatedAt = now;
    this.emit(
      "manufacturing.production.reported",
      { workOrderId, reportId: report.id, produced, scrapped },
      tenant
    );

    if (order.producedQuantity + order.scrappedQuantity >= order.quantity) {
      this.completeWorkOrder(order, tenant);
    }
    this.persist();
    return cloneReport(report);
  }

  cancelWorkOrder(id: string, reason?: string, tenantId?: string): WorkOrder {
    const tenant = normalizeTenantId(tenantId);
    const order = this.requireWorkOrder(id, tenant);
    if (order.status === "cancelled") return cloneWorkOrder(order);
    if (order.status === "completed") {
      throw new NabaError("WORK_ORDER_COMPLETED", `Work order ${id} is completed`, {
        status: 409
      });
    }
    if (order.producedQuantity > 0) {
      throw new NabaError(
        "WORK_ORDER_HAS_PRODUCTION",
        `Work order ${id} already has production reports`,
        { status: 409 }
      );
    }
    if (order.materialReservationId && this.inventory) {
      this.inventory.release(order.materialReservationId, tenant);
      order.materialReservationId = undefined;
    }
    order.status = "cancelled";
    order.updatedAt = new Date().toISOString();
    this.emit(
      "manufacturing.work_order.cancelled",
      {
        workOrderId: order.id,
        number: order.number,
        reason: optionalString(reason, "reason") ?? null
      },
      tenant
    );
    this.persist();
    return cloneWorkOrder(order);
  }

  /* Production reports and quality ---------------------------------------- */

  listProductionReports(workOrderId?: string, tenantId?: string): ProductionReport[] {
    return [...this.tenant(tenantId).productionReports.values()]
      .filter((report) => workOrderId === undefined || report.workOrderId === workOrderId)
      .map(cloneReport)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  listInspections(workOrderId?: string, tenantId?: string): QualityInspection[] {
    return [...this.tenant(tenantId).inspections.values()]
      .filter((inspection) => workOrderId === undefined || inspection.workOrderId === workOrderId)
      .map(cloneInspection)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getInspection(id: string, tenantId?: string): QualityInspection | undefined {
    const inspection = this.tenant(tenantId).inspections.get(id);
    return inspection ? cloneInspection(inspection) : undefined;
  }

  createInspection(input: CreateInspectionInput, tenantId?: string): QualityInspection {
    const tenant = normalizeTenantId(tenantId);
    const workOrderId = requiredString(input?.workOrderId, "workOrderId");
    const order = this.requireWorkOrder(workOrderId, tenant);
    if (order.status === "cancelled") {
      throw new NabaError("WORK_ORDER_CANCELLED", `Work order ${workOrderId} is cancelled`, {
        status: 409
      });
    }
    const type = assertEnum(input.type, INSPECTION_TYPES, "type");
    const sampleSize =
      input.sampleSize === undefined ? 1 : assertPositiveInteger(input.sampleSize, "sampleSize");
    const defects =
      input.defects === undefined ? 0 : assertNonNegativeInteger(input.defects, "defects");
    if (defects > sampleSize) {
      throw new NabaError("VALIDATION_ERROR", "defects cannot exceed sampleSize", { status: 400 });
    }
    const now = new Date().toISOString();
    const inspection: QualityInspection = {
      id: createId("qi"),
      tenantId: tenant,
      workOrderId,
      type,
      status: "pending",
      sampleSize,
      defects,
      notes: optionalString(input.notes, "notes"),
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).inspections.set(inspection.id, inspection);
    this.persist();
    return cloneInspection(inspection);
  }

  completeInspection(
    id: string,
    status: Exclude<InspectionStatus, "pending">,
    defects?: number,
    tenantId?: string
  ): QualityInspection {
    const inspection = this.requireInspection(id, normalizeTenantId(tenantId));
    const outcome = assertEnum(status, ["passed", "failed"] as const, "status");
    if (inspection.status !== "pending") return cloneInspection(inspection);
    if (defects !== undefined) {
      inspection.defects = assertNonNegativeInteger(defects, "defects");
      if (inspection.defects > inspection.sampleSize) {
        throw new NabaError("VALIDATION_ERROR", "defects cannot exceed sampleSize", {
          status: 400
        });
      }
    }
    inspection.status = outcome;
    inspection.updatedAt = new Date().toISOString();
    this.emit(
      "manufacturing.quality_inspection.completed",
      {
        inspectionId: inspection.id,
        workOrderId: inspection.workOrderId,
        status: outcome,
        defects: inspection.defects
      },
      inspection.tenantId
    );
    this.persist();
    return cloneInspection(inspection);
  }

  summary(tenantId?: string): ManufacturingSummary {
    const state = this.tenant(tenantId);
    const orders = [...state.workOrders.values()];
    const produced = orders.reduce((total, order) => total + order.producedQuantity, 0);
    const scrapped = orders.reduce((total, order) => total + order.scrappedQuantity, 0);
    return {
      activeBoms: [...state.boms.values()].filter((bom) => bom.status === "active").length,
      activeRoutings: [...state.routings.values()].filter(
        (routing) => routing.status === "active"
      ).length,
      activeWorkCenters: [...state.workCenters.values()].filter(
        (center) => center.status === "active"
      ).length,
      openWorkOrders: orders.filter((order) =>
        ["draft", "released", "in_progress"].includes(order.status)
      ).length,
      inProgress: orders.filter((order) => order.status === "in_progress").length,
      completed: orders.filter((order) => order.status === "completed").length,
      producedQuantity: produced,
      scrappedQuantity: scrapped,
      scrapRate:
        produced + scrapped === 0
          ? 0
          : Math.round((scrapped / (produced + scrapped)) * 1000) / 10,
      pendingInspections: [...state.inspections.values()].filter(
        (inspection) => inspection.status === "pending"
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

  snapshot(): ManufacturingSnapshot {
    const tenants: Record<string, ManufacturingTenantState> = {};
    for (const [tenant, state] of this.tenants) {
      tenants[tenant] = {
        workCenters: [...state.workCenters.values()].map(cloneWorkCenter),
        boms: [...state.boms.values()].map(cloneBom),
        routings: [...state.routings.values()].map(cloneRouting),
        workOrders: [...state.workOrders.values()].map(cloneWorkOrder),
        productionReports: [...state.productionReports.values()].map(cloneReport),
        inspections: [...state.inspections.values()].map(cloneInspection)
      };
    }
    return { version: MANUFACTURING_SNAPSHOT_VERSION, tenants };
  }

  restore(snapshot: unknown): void {
    if (!isPlainObject(snapshot)) throw corruptSnapshot("expected an object");
    if (snapshot.version !== MANUFACTURING_SNAPSHOT_VERSION) {
      throw new NabaError(
        "STORE_VERSION_UNSUPPORTED",
        `Manufacturing snapshot version ${String(snapshot.version)} is not supported`,
        {
          status: 500,
          details: { found: snapshot.version, supported: MANUFACTURING_SNAPSHOT_VERSION }
        }
      );
    }
    if (!isPlainObject(snapshot.tenants)) throw corruptSnapshot("tenants must be an object");
    const next = new Map<string, TenantManufacturing>();
    for (const [tenant, raw] of Object.entries(snapshot.tenants)) {
      if (!isValidTenantId(tenant)) throw corruptSnapshot(`invalid tenant key "${tenant}"`);
      if (!isPlainObject(raw)) throw corruptSnapshot(`invalid tenant "${tenant}"`);
      next.set(tenant, this.parseTenant(tenant, raw));
    }
    this.tenants.clear();
    for (const [tenant, state] of next) this.tenants.set(tenant, state);
  }

  /* Internals -------------------------------------------------------------- */

  private requirementsFor(bom: BillOfMaterials, orderQuantity: number): MaterialRequirement[] {
    return bom.lines.map((line) => ({
      componentId: line.componentId,
      description: line.description,
      quantity: Math.ceil(
        (line.quantity * orderQuantity * (1 + line.scrapPercent / 100)) / bom.outputQuantity
      )
    }));
  }

  private completeWorkOrder(order: WorkOrder, tenant: string): void {
    const now = new Date().toISOString();
    if (order.materialReservationId && this.inventory) {
      this.inventory.commit(order.materialReservationId, tenant);
      order.materialReservationId = undefined;
    }
    if (this.inventory && this.inventory.get(order.productId, tenant)) {
      this.inventory.restock(order.productId, order.producedQuantity, tenant);
    }
    order.status = "completed";
    order.actualEnd = now;
    order.updatedAt = now;
    this.emit(
      "manufacturing.work_order.completed",
      {
        workOrderId: order.id,
        number: order.number,
        produced: order.producedQuantity,
        scrapped: order.scrappedQuantity
      },
      tenant
    );
  }

  private nextWorkOrderNumber(tenant: string): string {
    let max = 0;
    for (const order of this.tenant(tenant).workOrders.values()) {
      const match = /^WO-(\d+)$/.exec(order.number);
      if (match) max = Math.max(max, Number(match[1]));
    }
    return `WO-${String(max + 1).padStart(4, "0")}`;
  }

  private parseTenant(tenant: string, raw: Record<string, unknown>): TenantManufacturing {
    const state = this.createTenant();
    for (const value of this.requireArray(raw.workCenters, "workCenters")) {
      const center = parseWorkCenter(value, tenant);
      if (state.workCenters.has(center.id)) throw corruptSnapshot(`duplicate work center ${center.id}`);
      state.workCenters.set(center.id, center);
    }
    for (const value of this.requireArray(raw.boms, "boms")) {
      const bom = parseBom(value, tenant);
      if (state.boms.has(bom.id)) throw corruptSnapshot(`duplicate BOM ${bom.id}`);
      state.boms.set(bom.id, bom);
    }
    for (const value of this.requireArray(raw.routings, "routings")) {
      const routing = parseRouting(value, tenant);
      if (state.routings.has(routing.id)) throw corruptSnapshot(`duplicate routing ${routing.id}`);
      state.routings.set(routing.id, routing);
    }
    for (const value of this.requireArray(raw.workOrders, "workOrders")) {
      const order = parseWorkOrder(value, tenant);
      if (state.workOrders.has(order.id)) throw corruptSnapshot(`duplicate work order ${order.id}`);
      state.workOrders.set(order.id, order);
    }
    for (const value of this.requireArray(raw.productionReports, "productionReports")) {
      const report = parseProductionReport(value, tenant);
      if (state.productionReports.has(report.id)) {
        throw corruptSnapshot(`duplicate production report ${report.id}`);
      }
      state.productionReports.set(report.id, report);
    }
    for (const value of this.requireArray(raw.inspections, "inspections")) {
      const inspection = parseInspection(value, tenant);
      if (state.inspections.has(inspection.id)) {
        throw corruptSnapshot(`duplicate inspection ${inspection.id}`);
      }
      state.inspections.set(inspection.id, inspection);
    }
    return state;
  }

  private requireArray(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) throw corruptSnapshot(`${field} must be an array`);
    return value;
  }

  private tenant(tenantId?: string): TenantManufacturing {
    const id = normalizeTenantId(tenantId);
    let state = this.tenants.get(id);
    if (!state) {
      state = this.createTenant();
      this.tenants.set(id, state);
    }
    return state;
  }

  private createTenant(): TenantManufacturing {
    return {
      workCenters: new Map(),
      boms: new Map(),
      routings: new Map(),
      workOrders: new Map(),
      productionReports: new Map(),
      inspections: new Map()
    };
  }

  private requireWorkCenter(id: string, tenant: string): WorkCenter {
    const center = this.tenant(tenant).workCenters.get(id);
    if (!center) {
      throw new NabaError("WORK_CENTER_NOT_FOUND", `Work center ${id} not found`, { status: 404 });
    }
    return center;
  }

  private requireBom(id: string, tenant: string): BillOfMaterials {
    const bom = this.tenant(tenant).boms.get(id);
    if (!bom) throw new NabaError("BOM_NOT_FOUND", `BOM ${id} not found`, { status: 404 });
    return bom;
  }

  private requireRouting(id: string, tenant: string): Routing {
    const routing = this.tenant(tenant).routings.get(id);
    if (!routing) {
      throw new NabaError("ROUTING_NOT_FOUND", `Routing ${id} not found`, { status: 404 });
    }
    return routing;
  }

  private requireWorkOrder(id: string, tenant: string): WorkOrder {
    const order = this.tenant(tenant).workOrders.get(id);
    if (!order) {
      throw new NabaError("WORK_ORDER_NOT_FOUND", `Work order ${id} not found`, { status: 404 });
    }
    return order;
  }

  private requireInspection(id: string, tenant: string): QualityInspection {
    const inspection = this.tenant(tenant).inspections.get(id);
    if (!inspection) {
      throw new NabaError("INSPECTION_NOT_FOUND", `Inspection ${id} not found`, { status: 404 });
    }
    return inspection;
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

function snapshotInteger(value: unknown, field: string, min = 0): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min) {
    throw corruptSnapshot(`${field} must be an integer >= ${min}`);
  }
  return value;
}

function parseWorkCenter(value: unknown, tenant: string): WorkCenter {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid work center");
  const status = value.status;
  if (status !== "active" && status !== "inactive") throw corruptSnapshot("invalid work center status");
  return {
    id: snapshotString(value.id, "workCenter.id"),
    tenantId: tenant,
    name: snapshotString(value.name, "workCenter.name"),
    code: snapshotOptionalString(value.code, "workCenter.code"),
    capacityPerDay: snapshotInteger(value.capacityPerDay, "workCenter.capacityPerDay", 1),
    costPerHour: snapshotInteger(value.costPerHour, "workCenter.costPerHour"),
    status,
    createdAt: snapshotString(value.createdAt, "workCenter.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "workCenter.updatedAt")
  };
}

function parseBom(value: unknown, tenant: string): BillOfMaterials {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid BOM");
  const status = value.status;
  if (status !== "draft" && status !== "active" && status !== "archived") {
    throw corruptSnapshot("invalid BOM status");
  }
  if (!Array.isArray(value.lines)) throw corruptSnapshot("invalid BOM lines");
  return {
    id: snapshotString(value.id, "bom.id"),
    tenantId: tenant,
    productId: snapshotString(value.productId, "bom.productId"),
    name: snapshotString(value.name, "bom.name"),
    version: snapshotString(value.version, "bom.version"),
    outputQuantity: snapshotInteger(value.outputQuantity, "bom.outputQuantity", 1),
    lines: value.lines.map((line) => {
      if (!isPlainObject(line)) throw corruptSnapshot("invalid BOM line");
      return {
        componentId: snapshotString(line.componentId, "bomLine.componentId"),
        description: snapshotOptionalString(line.description, "bomLine.description"),
        quantity: snapshotInteger(line.quantity, "bomLine.quantity", 1),
        scrapPercent: typeof line.scrapPercent === "number" ? line.scrapPercent : 0
      };
    }),
    status,
    createdAt: snapshotString(value.createdAt, "bom.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "bom.updatedAt")
  };
}

function parseRouting(value: unknown, tenant: string): Routing {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid routing");
  const status = value.status;
  if (status !== "active" && status !== "archived") throw corruptSnapshot("invalid routing status");
  if (!Array.isArray(value.operations)) throw corruptSnapshot("invalid routing operations");
  return {
    id: snapshotString(value.id, "routing.id"),
    tenantId: tenant,
    productId: snapshotString(value.productId, "routing.productId"),
    name: snapshotString(value.name, "routing.name"),
    operations: value.operations.map((operation) => {
      if (!isPlainObject(operation)) throw corruptSnapshot("invalid routing operation");
      return {
        sequence: snapshotInteger(operation.sequence, "operation.sequence", 1),
        name: snapshotString(operation.name, "operation.name"),
        workCenterId: snapshotString(operation.workCenterId, "operation.workCenterId"),
        setupMinutes: snapshotInteger(operation.setupMinutes, "operation.setupMinutes"),
        runMinutesPerUnit: snapshotInteger(
          operation.runMinutesPerUnit,
          "operation.runMinutesPerUnit"
        )
      };
    }),
    status,
    createdAt: snapshotString(value.createdAt, "routing.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "routing.updatedAt")
  };
}

function parseWorkOrder(value: unknown, tenant: string): WorkOrder {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid work order");
  const status = value.status;
  if (
    status !== "draft" &&
    status !== "released" &&
    status !== "in_progress" &&
    status !== "completed" &&
    status !== "cancelled"
  ) {
    throw corruptSnapshot("invalid work order status");
  }
  if (!Array.isArray(value.materials)) throw corruptSnapshot("invalid work order materials");
  return {
    id: snapshotString(value.id, "workOrder.id"),
    tenantId: tenant,
    number: snapshotString(value.number, "workOrder.number"),
    productId: snapshotString(value.productId, "workOrder.productId"),
    bomId: snapshotString(value.bomId, "workOrder.bomId"),
    routingId: snapshotOptionalString(value.routingId, "workOrder.routingId"),
    quantity: snapshotInteger(value.quantity, "workOrder.quantity", 1),
    producedQuantity: snapshotInteger(value.producedQuantity, "workOrder.producedQuantity"),
    scrappedQuantity: snapshotInteger(value.scrappedQuantity, "workOrder.scrappedQuantity"),
    materials: value.materials.map((material) => {
      if (!isPlainObject(material)) throw corruptSnapshot("invalid material requirement");
      return {
        componentId: snapshotString(material.componentId, "material.componentId"),
        description: snapshotOptionalString(material.description, "material.description"),
        quantity: snapshotInteger(material.quantity, "material.quantity", 1)
      };
    }),
    status,
    plannedStart: snapshotOptionalString(value.plannedStart, "workOrder.plannedStart"),
    plannedEnd: snapshotOptionalString(value.plannedEnd, "workOrder.plannedEnd"),
    actualStart: snapshotOptionalString(value.actualStart, "workOrder.actualStart"),
    actualEnd: snapshotOptionalString(value.actualEnd, "workOrder.actualEnd"),
    materialReservationId: snapshotOptionalString(
      value.materialReservationId,
      "workOrder.materialReservationId"
    ),
    createdAt: snapshotString(value.createdAt, "workOrder.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "workOrder.updatedAt")
  };
}

function parseProductionReport(value: unknown, tenant: string): ProductionReport {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid production report");
  return {
    id: snapshotString(value.id, "productionReport.id"),
    tenantId: tenant,
    workOrderId: snapshotString(value.workOrderId, "productionReport.workOrderId"),
    quantityProduced: snapshotInteger(
      value.quantityProduced,
      "productionReport.quantityProduced"
    ),
    quantityScrapped: snapshotInteger(
      value.quantityScrapped,
      "productionReport.quantityScrapped"
    ),
    reportedAt: snapshotString(value.reportedAt, "productionReport.reportedAt"),
    operatorId: snapshotOptionalString(value.operatorId, "productionReport.operatorId"),
    notes: snapshotOptionalString(value.notes, "productionReport.notes"),
    createdAt: snapshotString(value.createdAt, "productionReport.createdAt")
  };
}

function parseInspection(value: unknown, tenant: string): QualityInspection {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid inspection");
  const type = value.type;
  if (type !== "incoming" && type !== "in_process" && type !== "final") {
    throw corruptSnapshot("invalid inspection type");
  }
  const status = value.status;
  if (status !== "pending" && status !== "passed" && status !== "failed") {
    throw corruptSnapshot("invalid inspection status");
  }
  return {
    id: snapshotString(value.id, "inspection.id"),
    tenantId: tenant,
    workOrderId: snapshotString(value.workOrderId, "inspection.workOrderId"),
    type,
    status,
    sampleSize: snapshotInteger(value.sampleSize, "inspection.sampleSize", 1),
    defects: snapshotInteger(value.defects, "inspection.defects"),
    notes: snapshotOptionalString(value.notes, "inspection.notes"),
    createdAt: snapshotString(value.createdAt, "inspection.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "inspection.updatedAt")
  };
}

/* -------------------------------------------------------------------------- */
/* Module factory                                                             */
/* -------------------------------------------------------------------------- */

export interface ManufacturingModuleOptions {
  allowOverproduction?: boolean;
  inventory?: InventoryLike;
  store?: StateStore;
}

export function createManufacturingModule(
  options: ManufacturingModuleOptions = {}
): NabaModule & { service: ManufacturingService } {
  const service = new ManufacturingServiceImpl(options);
  const store = options.store;

  return {
    name: "manufacturing",
    version: "0.1.0",
    service,
    async register(context) {
      const inventory = options.inventory ?? context.services.tryGet<InventoryLike>("inventory");
      service.bindInventory(inventory);
      if (store) {
        await store.init();
        const snapshot = await store.load<unknown>(MANUFACTURING_STATE_KEY);
        if (snapshot !== undefined) service.restore(snapshot);
        service.setPersistence((next) => {
          void store.save(MANUFACTURING_STATE_KEY, next).catch((error: unknown) => {
            context.logger.error("manufacturing persistence failed", {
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
          source: "manufacturing",
          correlationId: String(
            data.workOrderId ??
              data.bomId ??
              data.routingId ??
              data.workCenterId ??
              data.inspectionId ??
              "manufacturing"
          ),
          data
        });
      });
      context.services.set("manufacturing", service);

      const tenantOf = (tenantId?: string): string => tenantId ?? DEFAULT_TENANT;

      context.addRoute({
        method: "GET",
        path: "/api/manufacturing/work-centers",
        handler: (ctx) =>
          json({
            workCenters: service.listWorkCenters(
              {
                q: ctx.query.get("q") ?? undefined,
                status: (ctx.query.get("status") as WorkCenterStatus | null) ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/manufacturing/work-centers",
        handler: async (ctx) =>
          json(
            {
              workCenter: service.createWorkCenter(
                await body<CreateWorkCenterInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/manufacturing/work-centers/:id",
        handler: (ctx) => {
          const center = service.getWorkCenter(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!center) {
            throw new NabaError("WORK_CENTER_NOT_FOUND", "Work center not found", { status: 404 });
          }
          return json({ workCenter: center });
        }
      });
      context.addRoute({
        method: "PATCH",
        path: "/api/manufacturing/work-centers/:id",
        handler: async (ctx) =>
          json({
            workCenter: service.updateWorkCenter(
              ctx.params.id ?? "",
              await body<UpdateWorkCenterInput>(ctx),
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/manufacturing/work-centers/:id/archive",
        handler: (ctx) =>
          json({
            workCenter: service.archiveWorkCenter(ctx.params.id ?? "", tenantOf(ctx.tenantId))
          })
      });

      context.addRoute({
        method: "GET",
        path: "/api/manufacturing/boms",
        handler: (ctx) =>
          json({
            boms: service.listBoms(
              {
                q: ctx.query.get("q") ?? undefined,
                productId: ctx.query.get("productId") ?? undefined,
                status: (ctx.query.get("status") as BomStatus | null) ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/manufacturing/boms",
        handler: async (ctx) =>
          json(
            {
              bom: service.createBom(await body<CreateBomInput>(ctx), tenantOf(ctx.tenantId))
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/manufacturing/boms/:id",
        handler: (ctx) => {
          const bom = service.getBom(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!bom) throw new NabaError("BOM_NOT_FOUND", "BOM not found", { status: 404 });
          return json({ bom });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/manufacturing/boms/:id/activate",
        handler: (ctx) =>
          json({ bom: service.activateBom(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "POST",
        path: "/api/manufacturing/boms/:id/archive",
        handler: (ctx) =>
          json({ bom: service.archiveBom(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "GET",
        path: "/api/manufacturing/boms/:id/materials",
        handler: (ctx) => {
          const quantity = Number(ctx.query.get("quantity") ?? "1");
          return json({
            materials: service.materialRequirements(
              ctx.params.id ?? "",
              quantity,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });

      context.addRoute({
        method: "GET",
        path: "/api/manufacturing/routings",
        handler: (ctx) =>
          json({
            routings: service.listRoutings(
              {
                q: ctx.query.get("q") ?? undefined,
                productId: ctx.query.get("productId") ?? undefined,
                status: (ctx.query.get("status") as RoutingStatus | null) ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/manufacturing/routings",
        handler: async (ctx) =>
          json(
            {
              routing: service.createRouting(
                await body<CreateRoutingInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/manufacturing/routings/:id",
        handler: (ctx) => {
          const routing = service.getRouting(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!routing) {
            throw new NabaError("ROUTING_NOT_FOUND", "Routing not found", { status: 404 });
          }
          return json({ routing });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/manufacturing/routings/:id/archive",
        handler: (ctx) =>
          json({ routing: service.archiveRouting(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });

      context.addRoute({
        method: "GET",
        path: "/api/manufacturing/work-orders",
        handler: (ctx) =>
          json({
            workOrders: service.listWorkOrders(
              {
                q: ctx.query.get("q") ?? undefined,
                productId: ctx.query.get("productId") ?? undefined,
                status: (ctx.query.get("status") as WorkOrderStatus | null) ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/manufacturing/work-orders",
        handler: async (ctx) =>
          json(
            {
              workOrder: service.createWorkOrder(
                await body<CreateWorkOrderInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/manufacturing/work-orders/:id",
        handler: (ctx) => {
          const order = service.getWorkOrder(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!order) {
            throw new NabaError("WORK_ORDER_NOT_FOUND", "Work order not found", { status: 404 });
          }
          return json({ workOrder: order });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/manufacturing/work-orders/:id/release",
        handler: (ctx) =>
          json({ workOrder: service.releaseWorkOrder(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "POST",
        path: "/api/manufacturing/work-orders/:id/start",
        handler: (ctx) =>
          json({ workOrder: service.startWorkOrder(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "POST",
        path: "/api/manufacturing/work-orders/:id/reports",
        handler: async (ctx) => {
          const input = await body<Omit<ReportProductionInput, "workOrderId">>(ctx);
          return json(
            {
              report: service.reportProduction(
                { ...input, workOrderId: ctx.params.id ?? "" },
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          );
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/manufacturing/work-orders/:id/cancel",
        handler: async (ctx) => {
          const input = await optionalBody<{ reason?: string }>(ctx);
          return json({
            workOrder: service.cancelWorkOrder(
              ctx.params.id ?? "",
              input?.reason,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });
      context.addRoute({
        method: "GET",
        path: "/api/manufacturing/production-reports",
        handler: (ctx) =>
          json({
            productionReports: service.listProductionReports(
              ctx.query.get("workOrderId") ?? undefined,
              tenantOf(ctx.tenantId)
            )
          })
      });

      context.addRoute({
        method: "GET",
        path: "/api/manufacturing/quality-inspections",
        handler: (ctx) =>
          json({
            inspections: service.listInspections(
              ctx.query.get("workOrderId") ?? undefined,
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/manufacturing/quality-inspections",
        handler: async (ctx) =>
          json(
            {
              inspection: service.createInspection(
                await body<CreateInspectionInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/manufacturing/quality-inspections/:id",
        handler: (ctx) => {
          const inspection = service.getInspection(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!inspection) {
            throw new NabaError("INSPECTION_NOT_FOUND", "Inspection not found", { status: 404 });
          }
          return json({ inspection });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/manufacturing/quality-inspections/:id/complete",
        handler: async (ctx) => {
          const input = await body<{ status: "passed" | "failed"; defects?: number }>(ctx);
          return json({
            inspection: service.completeInspection(
              ctx.params.id ?? "",
              input.status,
              input.defects,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });
      context.addRoute({
        method: "GET",
        path: "/api/manufacturing/summary",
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
