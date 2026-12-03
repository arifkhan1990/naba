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

export type AccountStatus = "active" | "inactive";
export type LeadStatus = "new" | "contacted" | "qualified" | "converted" | "disqualified";
export type OpportunityStage =
  | "prospecting"
  | "qualification"
  | "proposal"
  | "negotiation"
  | "won"
  | "lost";
export type ActivityType = "note" | "call" | "meeting" | "task" | "email";
export type ActivityStatus = "open" | "completed";
export type RelatedType = "lead" | "account" | "contact" | "opportunity";

export interface CrmAccount {
  id: string;
  tenantId: string;
  name: string;
  domain?: string;
  industry?: string;
  ownerId?: string;
  status: AccountStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CrmContact {
  id: string;
  tenantId: string;
  accountId?: string;
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  title?: string;
  ownerId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CrmLead {
  id: string;
  tenantId: string;
  name: string;
  company?: string;
  email?: string;
  phone?: string;
  source?: string;
  status: LeadStatus;
  score: number;
  ownerId?: string;
  notes?: string;
  convertedAccountId?: string;
  convertedContactId?: string;
  convertedOpportunityId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CrmOpportunity {
  id: string;
  tenantId: string;
  name: string;
  accountId: string;
  contactId?: string;
  amount: Money;
  stage: OpportunityStage;
  probability: number;
  expectedCloseDate?: string;
  ownerId?: string;
  lostReason?: string;
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
}

export interface CrmActivity {
  id: string;
  tenantId: string;
  type: ActivityType;
  subject: string;
  notes?: string;
  relatedType: RelatedType;
  relatedId: string;
  status: ActivityStatus;
  dueAt?: string;
  completedAt?: string;
  ownerId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAccountInput {
  name: string;
  domain?: string;
  industry?: string;
  ownerId?: string;
}

export interface UpdateAccountInput {
  name?: string;
  domain?: string;
  industry?: string;
  ownerId?: string;
  status?: AccountStatus;
}

export interface CreateContactInput {
  firstName: string;
  lastName?: string;
  email?: string;
  phone?: string;
  title?: string;
  accountId?: string;
  ownerId?: string;
}

export interface UpdateContactInput {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  title?: string;
  accountId?: string;
  ownerId?: string;
}

export interface CreateLeadInput {
  name: string;
  company?: string;
  email?: string;
  phone?: string;
  source?: string;
  score?: number;
  ownerId?: string;
  notes?: string;
}

export interface UpdateLeadInput {
  name?: string;
  company?: string;
  email?: string;
  phone?: string;
  source?: string;
  score?: number;
  ownerId?: string;
  notes?: string;
}

export interface ConvertLeadInput {
  accountName?: string;
  opportunityName?: string;
  amount?: number;
  currency?: string;
  stage?: OpportunityStage;
  expectedCloseDate?: string;
  ownerId?: string;
}

export interface ConvertLeadResult {
  lead: CrmLead;
  account: CrmAccount;
  contact: CrmContact;
  opportunity: CrmOpportunity;
}

export interface CreateOpportunityInput {
  name: string;
  accountId: string;
  contactId?: string;
  amount: number;
  currency?: string;
  stage?: OpportunityStage;
  probability?: number;
  expectedCloseDate?: string;
  ownerId?: string;
}

export interface UpdateOpportunityInput {
  name?: string;
  contactId?: string;
  amount?: number;
  currency?: string;
  probability?: number;
  expectedCloseDate?: string;
  ownerId?: string;
}

export interface ChangeStageOptions {
  probability?: number;
  lostReason?: string;
}

export interface CreateActivityInput {
  type: ActivityType;
  subject: string;
  notes?: string;
  relatedType: RelatedType;
  relatedId: string;
  dueAt?: string;
  ownerId?: string;
}

export interface AccountFilter {
  q?: string;
  status?: AccountStatus;
  ownerId?: string;
}

export interface ContactFilter {
  q?: string;
  accountId?: string;
  ownerId?: string;
}

export interface LeadFilter {
  q?: string;
  status?: LeadStatus;
  ownerId?: string;
}

export interface OpportunityFilter {
  q?: string;
  stage?: OpportunityStage;
  accountId?: string;
  ownerId?: string;
}

export interface ActivityFilter {
  relatedType?: RelatedType;
  relatedId?: string;
  status?: ActivityStatus;
  ownerId?: string;
}

export interface PipelineStageSummary {
  stage: OpportunityStage;
  count: number;
  value: number;
  weightedValue: number;
}

export interface CrmPipeline {
  currency: string;
  openCount: number;
  openValue: number;
  weightedValue: number;
  wonValue: number;
  lostValue: number;
  winRate: number;
  conversionRate: number;
  byStage: PipelineStageSummary[];
  leadCounts: Record<LeadStatus, number>;
}

/** Durable snapshot: all CRM state is partitioned by tenant. */
export interface CrmTenantState {
  accounts: CrmAccount[];
  contacts: CrmContact[];
  leads: CrmLead[];
  opportunities: CrmOpportunity[];
  activities: CrmActivity[];
}

export interface CrmSnapshot {
  version: 1;
  tenants: Record<string, CrmTenantState>;
}

export const CRM_SNAPSHOT_VERSION = 1;
export const CRM_STATE_KEY = "crm";

export interface CrmService {
  listAccounts(filter?: AccountFilter, tenantId?: string): CrmAccount[];
  getAccount(id: string, tenantId?: string): CrmAccount | undefined;
  createAccount(input: CreateAccountInput, tenantId?: string): CrmAccount;
  updateAccount(id: string, patch: UpdateAccountInput, tenantId?: string): CrmAccount;
  archiveAccount(id: string, tenantId?: string): CrmAccount;

  listContacts(filter?: ContactFilter, tenantId?: string): CrmContact[];
  getContact(id: string, tenantId?: string): CrmContact | undefined;
  createContact(input: CreateContactInput, tenantId?: string): CrmContact;
  updateContact(id: string, patch: UpdateContactInput, tenantId?: string): CrmContact;

  listLeads(filter?: LeadFilter, tenantId?: string): CrmLead[];
  getLead(id: string, tenantId?: string): CrmLead | undefined;
  createLead(input: CreateLeadInput, tenantId?: string): CrmLead;
  updateLead(id: string, patch: UpdateLeadInput, tenantId?: string): CrmLead;
  qualifyLead(id: string, tenantId?: string): CrmLead;
  disqualifyLead(id: string, reason?: string, tenantId?: string): CrmLead;
  convertLead(id: string, input?: ConvertLeadInput, tenantId?: string): ConvertLeadResult;

  listOpportunities(filter?: OpportunityFilter, tenantId?: string): CrmOpportunity[];
  getOpportunity(id: string, tenantId?: string): CrmOpportunity | undefined;
  createOpportunity(input: CreateOpportunityInput, tenantId?: string): CrmOpportunity;
  updateOpportunity(id: string, patch: UpdateOpportunityInput, tenantId?: string): CrmOpportunity;
  changeStage(
    id: string,
    stage: OpportunityStage,
    options?: ChangeStageOptions,
    tenantId?: string
  ): CrmOpportunity;
  winOpportunity(id: string, tenantId?: string): CrmOpportunity;
  loseOpportunity(id: string, reason: string, tenantId?: string): CrmOpportunity;

  listActivities(filter?: ActivityFilter, tenantId?: string): CrmActivity[];
  getActivity(id: string, tenantId?: string): CrmActivity | undefined;
  logActivity(input: CreateActivityInput, tenantId?: string): CrmActivity;
  completeActivity(id: string, tenantId?: string): CrmActivity;

  pipeline(tenantId?: string): CrmPipeline;
}

/* -------------------------------------------------------------------------- */
/* Constants and lifecycle rules                                              */
/* -------------------------------------------------------------------------- */

const ACCOUNT_STATUSES: AccountStatus[] = ["active", "inactive"];
const LEAD_STATUSES: LeadStatus[] = ["new", "contacted", "qualified", "converted", "disqualified"];
const OPEN_STAGES: OpportunityStage[] = ["prospecting", "qualification", "proposal", "negotiation"];
const STAGES: OpportunityStage[] = [...OPEN_STAGES, "won", "lost"];
const ACTIVITY_TYPES: ActivityType[] = ["note", "call", "meeting", "task", "email"];
const ACTIVITY_STATUSES: ActivityStatus[] = ["open", "completed"];
const RELATED_TYPES: RelatedType[] = ["lead", "account", "contact", "opportunity"];

const STAGE_PROBABILITY: Record<OpportunityStage, number> = {
  prospecting: 10,
  qualification: 25,
  proposal: 50,
  negotiation: 75,
  won: 100,
  lost: 0
};

const STAGE_TRANSITIONS: Record<OpportunityStage, OpportunityStage[]> = {
  prospecting: ["qualification", "proposal", "lost"],
  qualification: ["proposal", "lost"],
  proposal: ["negotiation", "won", "lost"],
  negotiation: ["won", "lost"],
  won: [],
  lost: []
};

/* -------------------------------------------------------------------------- */
/* Validation helpers                                                         */
/* -------------------------------------------------------------------------- */

type PersistHook = (snapshot: CrmSnapshot) => void;
type EventSink = (type: string, data: Record<string, unknown>, tenantId: string) => void;

interface TenantCrm {
  accounts: Map<string, CrmAccount>;
  contacts: Map<string, CrmContact>;
  leads: Map<string, CrmLead>;
  opportunities: Map<string, CrmOpportunity>;
  activities: Map<string, CrmActivity>;
}

function corruptSnapshot(reason: string): NabaError {
  return new NabaError("STORE_CORRUPT", `CRM snapshot is corrupt: ${reason}`, {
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

function parseIsoDate(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") {
    throw new NabaError("VALIDATION_ERROR", `${field} must be an ISO date string`, {
      status: 400,
      details: { field }
    });
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new NabaError("VALIDATION_ERROR", `${field} must be a valid date`, {
      status: 400,
      details: { field }
    });
  }
  return parsed.toISOString();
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

function assertScore(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100) {
    throw new NabaError("VALIDATION_ERROR", `${field} must be an integer between 0 and 100`, {
      status: 400,
      details: { field }
    });
  }
  return value;
}

function defaultLeadScore(input: CreateLeadInput): number {
  let score = 0;
  if (input.email?.trim()) score += 25;
  if (input.phone?.trim()) score += 20;
  if (input.company?.trim()) score += 25;
  if (input.source?.trim()) score += 10;
  if (input.notes?.trim()) score += 10;
  return Math.min(100, score);
}

function matches(query: string | undefined, ...values: Array<string | undefined>): boolean {
  if (!query?.trim()) return true;
  const needle = query.trim().toLowerCase();
  return values.some((value) => value?.toLowerCase().includes(needle));
}

function cloneAccount(account: CrmAccount): CrmAccount {
  return { ...account };
}

function cloneContact(contact: CrmContact): CrmContact {
  return { ...contact };
}

function cloneLead(lead: CrmLead): CrmLead {
  return { ...lead };
}

function cloneOpportunity(opportunity: CrmOpportunity): CrmOpportunity {
  return { ...opportunity, amount: { ...opportunity.amount } };
}

function cloneActivity(activity: CrmActivity): CrmActivity {
  return { ...activity };
}

function cloneConvertResult(result: ConvertLeadResult): ConvertLeadResult {
  return {
    lead: cloneLead(result.lead),
    account: cloneAccount(result.account),
    contact: cloneContact(result.contact),
    opportunity: cloneOpportunity(result.opportunity)
  };
}

/* -------------------------------------------------------------------------- */
/* Service implementation                                                     */
/* -------------------------------------------------------------------------- */

class CrmServiceImpl implements CrmService {
  private readonly tenants = new Map<string, TenantCrm>();
  private readonly currency: string;
  private readonly minimumQualificationScore: number;
  private eventSink: EventSink | undefined;
  private persistHook: PersistHook | undefined;

  constructor(options: CrmModuleOptions) {
    this.currency = normalizeCurrency(options.currency ?? "USD");
    this.minimumQualificationScore = options.minimumQualificationScore ?? 0;
    if (
      !Number.isInteger(this.minimumQualificationScore) ||
      this.minimumQualificationScore < 0 ||
      this.minimumQualificationScore > 100
    ) {
      throw new NabaError(
        "CRM_CONFIG_INVALID",
        "minimumQualificationScore must be an integer between 0 and 100"
      );
    }
    this.tenants.set(DEFAULT_TENANT, this.createTenant());
  }

  /* Accounts --------------------------------------------------------------- */

  listAccounts(filter: AccountFilter = {}, tenantId?: string): CrmAccount[] {
    if (filter.status !== undefined) assertEnum(filter.status, ACCOUNT_STATUSES, "status");
    return [...this.tenant(tenantId).accounts.values()]
      .filter(
        (account) =>
          (filter.status === undefined || account.status === filter.status) &&
          (filter.ownerId === undefined || account.ownerId === filter.ownerId) &&
          matches(filter.q, account.name, account.domain, account.industry)
      )
      .map(cloneAccount)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  getAccount(id: string, tenantId?: string): CrmAccount | undefined {
    const account = this.tenant(tenantId).accounts.get(id);
    return account ? cloneAccount(account) : undefined;
  }

  createAccount(input: CreateAccountInput, tenantId?: string): CrmAccount {
    const tenant = normalizeTenantId(tenantId);
    const name = requiredString(input?.name, "name");
    const now = new Date().toISOString();
    const account: CrmAccount = {
      id: createId("acc"),
      tenantId: tenant,
      name,
      domain: optionalString(input.domain, "domain"),
      industry: optionalString(input.industry, "industry"),
      ownerId: optionalString(input.ownerId, "ownerId"),
      status: "active",
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).accounts.set(account.id, account);
    this.emit("crm.account.created", { accountId: account.id, name: account.name }, tenant);
    this.persist();
    return cloneAccount(account);
  }

  updateAccount(id: string, patch: UpdateAccountInput, tenantId?: string): CrmAccount {
    const tenant = normalizeTenantId(tenantId);
    const account = this.requireAccount(id, tenant);
    if (patch.name !== undefined) account.name = requiredString(patch.name, "name");
    if (patch.domain !== undefined) account.domain = optionalString(patch.domain, "domain");
    if (patch.industry !== undefined) account.industry = optionalString(patch.industry, "industry");
    if (patch.ownerId !== undefined) account.ownerId = optionalString(patch.ownerId, "ownerId");
    if (patch.status !== undefined) {
      const status = assertEnum(patch.status, ACCOUNT_STATUSES, "status");
      if (status === "inactive") this.assertNoOpenOpportunities(account.id, tenant);
      account.status = status;
    }
    account.updatedAt = new Date().toISOString();
    this.emit("crm.account.updated", { accountId: account.id, name: account.name }, tenant);
    this.persist();
    return cloneAccount(account);
  }

  archiveAccount(id: string, tenantId?: string): CrmAccount {
    return this.updateAccount(id, { status: "inactive" }, tenantId);
  }

  /* Contacts --------------------------------------------------------------- */

  listContacts(filter: ContactFilter = {}, tenantId?: string): CrmContact[] {
    return [...this.tenant(tenantId).contacts.values()]
      .filter(
        (contact) =>
          (filter.accountId === undefined || contact.accountId === filter.accountId) &&
          (filter.ownerId === undefined || contact.ownerId === filter.ownerId) &&
          matches(filter.q, contact.firstName, contact.lastName, contact.email, contact.phone, contact.title)
      )
      .map(cloneContact)
      .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`));
  }

  getContact(id: string, tenantId?: string): CrmContact | undefined {
    const contact = this.tenant(tenantId).contacts.get(id);
    return contact ? cloneContact(contact) : undefined;
  }

  createContact(input: CreateContactInput, tenantId?: string): CrmContact {
    const tenant = normalizeTenantId(tenantId);
    const firstName = requiredString(input?.firstName, "firstName");
    const email = assertEmail(optionalString(input.email, "email"));
    const accountId = optionalString(input.accountId, "accountId");
    if (accountId) this.requireAccount(accountId, tenant);
    this.assertUniqueContactEmail(email, undefined, tenant);
    const now = new Date().toISOString();
    const contact: CrmContact = {
      id: createId("con"),
      tenantId: tenant,
      accountId,
      firstName,
      lastName: optionalString(input.lastName, "lastName") ?? "",
      email,
      phone: optionalString(input.phone, "phone"),
      title: optionalString(input.title, "title"),
      ownerId: optionalString(input.ownerId, "ownerId"),
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).contacts.set(contact.id, contact);
    this.emit(
      "crm.contact.created",
      { contactId: contact.id, accountId: contact.accountId, name: `${contact.firstName} ${contact.lastName}`.trim() },
      tenant
    );
    this.persist();
    return cloneContact(contact);
  }

  updateContact(id: string, patch: UpdateContactInput, tenantId?: string): CrmContact {
    const tenant = normalizeTenantId(tenantId);
    const contact = this.requireContact(id, tenant);
    if (patch.firstName !== undefined) contact.firstName = requiredString(patch.firstName, "firstName");
    if (patch.lastName !== undefined) contact.lastName = optionalString(patch.lastName, "lastName") ?? "";
    if (patch.email !== undefined) {
      const email = assertEmail(optionalString(patch.email, "email"));
      this.assertUniqueContactEmail(email, contact.id, tenant);
      contact.email = email;
    }
    if (patch.phone !== undefined) contact.phone = optionalString(patch.phone, "phone");
    if (patch.title !== undefined) contact.title = optionalString(patch.title, "title");
    if (patch.accountId !== undefined) {
      const accountId = optionalString(patch.accountId, "accountId");
      if (accountId) this.requireAccount(accountId, tenant);
      contact.accountId = accountId;
    }
    if (patch.ownerId !== undefined) contact.ownerId = optionalString(patch.ownerId, "ownerId");
    contact.updatedAt = new Date().toISOString();
    this.emit(
      "crm.contact.updated",
      { contactId: contact.id, accountId: contact.accountId },
      tenant
    );
    this.persist();
    return cloneContact(contact);
  }

  /* Leads ------------------------------------------------------------------ */

  listLeads(filter: LeadFilter = {}, tenantId?: string): CrmLead[] {
    if (filter.status !== undefined) assertEnum(filter.status, LEAD_STATUSES, "status");
    return [...this.tenant(tenantId).leads.values()]
      .filter(
        (lead) =>
          (filter.status === undefined || lead.status === filter.status) &&
          (filter.ownerId === undefined || lead.ownerId === filter.ownerId) &&
          matches(filter.q, lead.name, lead.company, lead.email, lead.phone, lead.source, lead.notes)
      )
      .map(cloneLead)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getLead(id: string, tenantId?: string): CrmLead | undefined {
    const lead = this.tenant(tenantId).leads.get(id);
    return lead ? cloneLead(lead) : undefined;
  }

  createLead(input: CreateLeadInput, tenantId?: string): CrmLead {
    const tenant = normalizeTenantId(tenantId);
    const name = requiredString(input?.name, "name");
    const email = assertEmail(optionalString(input.email, "email"));
    const score =
      input.score === undefined ? defaultLeadScore(input) : assertScore(input.score, "score");
    const now = new Date().toISOString();
    const lead: CrmLead = {
      id: createId("lead"),
      tenantId: tenant,
      name,
      company: optionalString(input.company, "company"),
      email,
      phone: optionalString(input.phone, "phone"),
      source: optionalString(input.source, "source"),
      status: "new",
      score,
      ownerId: optionalString(input.ownerId, "ownerId"),
      notes: optionalString(input.notes, "notes"),
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).leads.set(lead.id, lead);
    this.emit("crm.lead.created", { leadId: lead.id, name: lead.name, score: lead.score }, tenant);
    this.persist();
    return cloneLead(lead);
  }

  updateLead(id: string, patch: UpdateLeadInput, tenantId?: string): CrmLead {
    const tenant = normalizeTenantId(tenantId);
    const lead = this.requireLead(id, tenant);
    if (lead.status === "converted") {
      throw new NabaError("LEAD_ALREADY_CONVERTED", `Lead ${id} has already been converted`, {
        status: 409
      });
    }
    if (patch.name !== undefined) lead.name = requiredString(patch.name, "name");
    if (patch.company !== undefined) lead.company = optionalString(patch.company, "company");
    if (patch.email !== undefined) lead.email = assertEmail(optionalString(patch.email, "email"));
    if (patch.phone !== undefined) lead.phone = optionalString(patch.phone, "phone");
    if (patch.source !== undefined) lead.source = optionalString(patch.source, "source");
    if (patch.score !== undefined) lead.score = assertScore(patch.score, "score");
    if (patch.ownerId !== undefined) lead.ownerId = optionalString(patch.ownerId, "ownerId");
    if (patch.notes !== undefined) lead.notes = optionalString(patch.notes, "notes");
    lead.updatedAt = new Date().toISOString();
    this.persist();
    return cloneLead(lead);
  }

  qualifyLead(id: string, tenantId?: string): CrmLead {
    const lead = this.requireLead(id, normalizeTenantId(tenantId));
    if (lead.status === "qualified") return cloneLead(lead);
    if (lead.status !== "new" && lead.status !== "contacted") {
      throw new NabaError(
        "INVALID_LEAD_STATE",
        `Lead ${id} is ${lead.status} and cannot be qualified`,
        { status: 409, details: { status: lead.status } }
      );
    }
    if (!lead.email && !lead.phone) {
      throw new NabaError(
        "LEAD_NOT_CONTACTABLE",
        "A lead needs an email or phone before it can be qualified",
        { status: 422 }
      );
    }
    if (lead.score < this.minimumQualificationScore) {
      throw new NabaError(
        "LEAD_SCORE_TOO_LOW",
        `Lead ${id} score ${lead.score} is below the minimum ${this.minimumQualificationScore}`,
        { status: 422, details: { score: lead.score, minimum: this.minimumQualificationScore } }
      );
    }
    lead.status = "qualified";
    lead.updatedAt = new Date().toISOString();
    this.emit("crm.lead.qualified", { leadId: lead.id, score: lead.score }, lead.tenantId);
    this.persist();
    return cloneLead(lead);
  }

  disqualifyLead(id: string, reason?: string, tenantId?: string): CrmLead {
    const lead = this.requireLead(id, normalizeTenantId(tenantId));
    if (lead.status === "disqualified") return cloneLead(lead);
    if (lead.status === "converted") {
      throw new NabaError("LEAD_ALREADY_CONVERTED", `Lead ${id} has already been converted`, {
        status: 409
      });
    }
    lead.status = "disqualified";
    lead.updatedAt = new Date().toISOString();
    this.emit(
      "crm.lead.disqualified",
      { leadId: lead.id, reason: optionalString(reason, "reason") ?? null },
      lead.tenantId
    );
    this.persist();
    return cloneLead(lead);
  }

  convertLead(id: string, input: ConvertLeadInput = {}, tenantId?: string): ConvertLeadResult {
    const tenant = normalizeTenantId(tenantId);
    const lead = this.requireLead(id, tenant);
    if (lead.status === "converted") {
      throw new NabaError("LEAD_ALREADY_CONVERTED", `Lead ${id} has already been converted`, {
        status: 409,
        details: {
          accountId: lead.convertedAccountId,
          contactId: lead.convertedContactId,
          opportunityId: lead.convertedOpportunityId
        }
      });
    }
    if (lead.status !== "qualified") {
      throw new NabaError(
        "INVALID_LEAD_STATE",
        `Lead ${id} must be qualified before conversion (currently ${lead.status})`,
        { status: 409, details: { status: lead.status } }
      );
    }

    const accountName =
      optionalString(input.accountName, "accountName") ??
      optionalString(lead.company, "company") ??
      lead.name;
    const opportunityName =
      optionalString(input.opportunityName, "opportunityName") ?? `${lead.name} opportunity`;
    const amount = input.amount === undefined ? 0 : input.amount;
    const stage = input.stage ?? "prospecting";
    this.assertOpenStage(stage);
    this.assertUniqueContactEmail(lead.email, undefined, tenant);

    // Validate everything before mutating: conversion is one logical operation.
    const now = new Date().toISOString();
    const account: CrmAccount = {
      id: createId("acc"),
      tenantId: tenant,
      name: accountName,
      ownerId: optionalString(input.ownerId, "ownerId") ?? lead.ownerId,
      status: "active",
      createdAt: now,
      updatedAt: now
    };
    const [firstName, ...rest] = lead.name.trim().split(/\s+/);
    const contact: CrmContact = {
      id: createId("con"),
      tenantId: tenant,
      accountId: account.id,
      firstName: firstName ?? lead.name,
      lastName: rest.join(" "),
      email: lead.email,
      phone: lead.phone,
      ownerId: lead.ownerId,
      createdAt: now,
      updatedAt: now
    };
    const opportunity: CrmOpportunity = {
      id: createId("opp"),
      tenantId: tenant,
      name: opportunityName,
      accountId: account.id,
      contactId: contact.id,
      amount: this.normalizeMoney(amount, input.currency),
      stage,
      probability: STAGE_PROBABILITY[stage],
      expectedCloseDate: parseIsoDate(input.expectedCloseDate, "expectedCloseDate"),
      ownerId: optionalString(input.ownerId, "ownerId") ?? lead.ownerId,
      createdAt: now,
      updatedAt: now
    };

    const state = this.tenant(tenant);
    state.accounts.set(account.id, account);
    state.contacts.set(contact.id, contact);
    state.opportunities.set(opportunity.id, opportunity);
    lead.status = "converted";
    lead.convertedAccountId = account.id;
    lead.convertedContactId = contact.id;
    lead.convertedOpportunityId = opportunity.id;
    lead.updatedAt = now;

    this.emit("crm.account.created", { accountId: account.id, name: account.name }, tenant);
    this.emit(
      "crm.contact.created",
      {
        contactId: contact.id,
        accountId: contact.accountId,
        name: `${contact.firstName} ${contact.lastName}`.trim()
      },
      tenant
    );
    this.emit(
      "crm.opportunity.created",
      {
        opportunityId: opportunity.id,
        accountId: opportunity.accountId,
        amount: opportunity.amount.amount,
        currency: opportunity.amount.currency,
        stage: opportunity.stage
      },
      tenant
    );
    this.emit(
      "crm.lead.converted",
      {
        leadId: lead.id,
        accountId: account.id,
        contactId: contact.id,
        opportunityId: opportunity.id
      },
      tenant
    );
    this.persist();
    return cloneConvertResult({ lead, account, contact, opportunity });
  }

  /* Opportunities ---------------------------------------------------------- */

  listOpportunities(filter: OpportunityFilter = {}, tenantId?: string): CrmOpportunity[] {
    if (filter.stage !== undefined) assertEnum(filter.stage, STAGES, "stage");
    return [...this.tenant(tenantId).opportunities.values()]
      .filter(
        (opportunity) =>
          (filter.stage === undefined || opportunity.stage === filter.stage) &&
          (filter.accountId === undefined || opportunity.accountId === filter.accountId) &&
          (filter.ownerId === undefined || opportunity.ownerId === filter.ownerId) &&
          matches(filter.q, opportunity.name, opportunity.lostReason, opportunity.accountId)
      )
      .map(cloneOpportunity)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getOpportunity(id: string, tenantId?: string): CrmOpportunity | undefined {
    const opportunity = this.tenant(tenantId).opportunities.get(id);
    return opportunity ? cloneOpportunity(opportunity) : undefined;
  }

  createOpportunity(input: CreateOpportunityInput, tenantId?: string): CrmOpportunity {
    const tenant = normalizeTenantId(tenantId);
    const name = requiredString(input?.name, "name");
    const accountId = requiredString(input?.accountId, "accountId");
    const account = this.requireAccount(accountId, tenant);
    if (account.status !== "active") {
      throw new NabaError(
        "ACCOUNT_INACTIVE",
        `Account ${accountId} is inactive and cannot receive new opportunities`,
        { status: 409 }
      );
    }
    const contactId = optionalString(input.contactId, "contactId");
    if (contactId) this.assertContactOnAccount(contactId, accountId, tenant);
    const stage = input.stage ?? "prospecting";
    this.assertOpenStage(stage);
    const amount = this.normalizeMoney(input.amount, input.currency);
    const now = new Date().toISOString();
    const opportunity: CrmOpportunity = {
      id: createId("opp"),
      tenantId: tenant,
      name,
      accountId,
      contactId,
      amount,
      stage,
      probability:
        input.probability === undefined
          ? STAGE_PROBABILITY[stage]
          : assertScore(input.probability, "probability"),
      expectedCloseDate: parseIsoDate(input.expectedCloseDate, "expectedCloseDate"),
      ownerId: optionalString(input.ownerId, "ownerId"),
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).opportunities.set(opportunity.id, opportunity);
    this.emit(
      "crm.opportunity.created",
      {
        opportunityId: opportunity.id,
        accountId: opportunity.accountId,
        amount: opportunity.amount.amount,
        currency: opportunity.amount.currency,
        stage: opportunity.stage
      },
      tenant
    );
    this.persist();
    return cloneOpportunity(opportunity);
  }

  updateOpportunity(
    id: string,
    patch: UpdateOpportunityInput,
    tenantId?: string
  ): CrmOpportunity {
    const tenant = normalizeTenantId(tenantId);
    const opportunity = this.requireOpportunity(id, tenant);
    this.assertOpenOpportunity(opportunity);
    if (patch.name !== undefined) opportunity.name = requiredString(patch.name, "name");
    if (patch.amount !== undefined) {
      opportunity.amount = this.normalizeMoney(patch.amount, patch.currency);
    } else if (patch.currency !== undefined) {
      opportunity.amount = this.normalizeMoney(opportunity.amount.amount, patch.currency);
    }
    if (patch.contactId !== undefined) {
      const contactId = optionalString(patch.contactId, "contactId");
      if (contactId) this.assertContactOnAccount(contactId, opportunity.accountId, tenant);
      opportunity.contactId = contactId;
    }
    if (patch.probability !== undefined) {
      opportunity.probability = assertScore(patch.probability, "probability");
    }
    if (patch.expectedCloseDate !== undefined) {
      opportunity.expectedCloseDate = parseIsoDate(patch.expectedCloseDate, "expectedCloseDate");
    }
    if (patch.ownerId !== undefined) opportunity.ownerId = optionalString(patch.ownerId, "ownerId");
    opportunity.updatedAt = new Date().toISOString();
    this.persist();
    return cloneOpportunity(opportunity);
  }

  changeStage(
    id: string,
    stage: OpportunityStage,
    options: ChangeStageOptions = {},
    tenantId?: string
  ): CrmOpportunity {
    const tenant = normalizeTenantId(tenantId);
    const opportunity = this.requireOpportunity(id, tenant);
    assertEnum(stage, STAGES, "stage");
    if (opportunity.stage === stage) return cloneOpportunity(opportunity);
    this.assertOpenOpportunity(opportunity);
    const allowed = STAGE_TRANSITIONS[opportunity.stage];
    if (!allowed.includes(stage)) {
      throw new NabaError(
        "INVALID_STAGE_TRANSITION",
        `Opportunity ${id} cannot move from ${opportunity.stage} to ${stage}`,
        {
          status: 409,
          details: { from: opportunity.stage, to: stage, allowed }
        }
      );
    }

    if (stage === "won" && opportunity.amount.amount <= 0) {
      throw new NabaError(
        "OPPORTUNITY_AMOUNT_REQUIRED",
        "An opportunity needs a positive amount before it can be won",
        { status: 422 }
      );
    }

    const lostReason =
      stage === "lost" ? requiredString(options.lostReason, "lostReason") : undefined;
    const previousStage = opportunity.stage;
    opportunity.stage = stage;
    opportunity.probability =
      options.probability === undefined
        ? STAGE_PROBABILITY[stage]
        : assertScore(options.probability, "probability");
    if (stage === "won") opportunity.probability = 100;
    if (stage === "lost") opportunity.probability = 0;
    opportunity.lostReason = lostReason;
    opportunity.closedAt = stage === "won" || stage === "lost" ? new Date().toISOString() : undefined;
    opportunity.updatedAt = new Date().toISOString();

    this.emit(
      "crm.opportunity.stage_changed",
      {
        opportunityId: opportunity.id,
        accountId: opportunity.accountId,
        from: previousStage,
        to: stage,
        amount: opportunity.amount.amount,
        currency: opportunity.amount.currency
      },
      tenant
    );
    if (stage === "won") {
      this.emit(
        "crm.opportunity.won",
        {
          opportunityId: opportunity.id,
          accountId: opportunity.accountId,
          amount: opportunity.amount.amount,
          currency: opportunity.amount.currency
        },
        tenant
      );
    }
    if (stage === "lost") {
      this.emit(
        "crm.opportunity.lost",
        { opportunityId: opportunity.id, accountId: opportunity.accountId, reason: lostReason },
        tenant
      );
    }
    this.persist();
    return cloneOpportunity(opportunity);
  }

  winOpportunity(id: string, tenantId?: string): CrmOpportunity {
    return this.changeStage(id, "won", {}, tenantId);
  }

  loseOpportunity(id: string, reason: string, tenantId?: string): CrmOpportunity {
    return this.changeStage(id, "lost", { lostReason: reason }, tenantId);
  }

  /* Activities ------------------------------------------------------------- */

  listActivities(filter: ActivityFilter = {}, tenantId?: string): CrmActivity[] {
    if (filter.relatedType !== undefined) {
      assertEnum(filter.relatedType, RELATED_TYPES, "relatedType");
    }
    if (filter.status !== undefined) assertEnum(filter.status, ACTIVITY_STATUSES, "status");
    return [...this.tenant(tenantId).activities.values()]
      .filter(
        (activity) =>
          (filter.relatedType === undefined || activity.relatedType === filter.relatedType) &&
          (filter.relatedId === undefined || activity.relatedId === filter.relatedId) &&
          (filter.status === undefined || activity.status === filter.status) &&
          (filter.ownerId === undefined || activity.ownerId === filter.ownerId)
      )
      .map(cloneActivity)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getActivity(id: string, tenantId?: string): CrmActivity | undefined {
    const activity = this.tenant(tenantId).activities.get(id);
    return activity ? cloneActivity(activity) : undefined;
  }

  logActivity(input: CreateActivityInput, tenantId?: string): CrmActivity {
    const tenant = normalizeTenantId(tenantId);
    const type = assertEnum(input?.type, ACTIVITY_TYPES, "type");
    const relatedType = assertEnum(input.relatedType, RELATED_TYPES, "relatedType");
    const relatedId = requiredString(input.relatedId, "relatedId");
    this.assertRelatedExists(relatedType, relatedId, tenant);
    const now = new Date().toISOString();
    const activity: CrmActivity = {
      id: createId("act"),
      tenantId: tenant,
      type,
      subject: requiredString(input.subject, "subject"),
      notes: optionalString(input.notes, "notes"),
      relatedType,
      relatedId,
      status: "open",
      dueAt: parseIsoDate(input.dueAt, "dueAt"),
      ownerId: optionalString(input.ownerId, "ownerId"),
      createdAt: now,
      updatedAt: now
    };
    this.tenant(tenant).activities.set(activity.id, activity);
    this.emit(
      "crm.activity.logged",
      {
        activityId: activity.id,
        type: activity.type,
        relatedType: activity.relatedType,
        relatedId: activity.relatedId
      },
      tenant
    );
    this.persist();
    return cloneActivity(activity);
  }

  completeActivity(id: string, tenantId?: string): CrmActivity {
    const tenant = normalizeTenantId(tenantId);
    const activity = this.requireActivity(id, tenant);
    if (activity.status === "completed") return cloneActivity(activity);
    activity.status = "completed";
    activity.completedAt = new Date().toISOString();
    activity.updatedAt = activity.completedAt;
    this.emit(
      "crm.activity.completed",
      {
        activityId: activity.id,
        relatedType: activity.relatedType,
        relatedId: activity.relatedId
      },
      tenant
    );
    this.persist();
    return cloneActivity(activity);
  }

  /* Pipeline --------------------------------------------------------------- */

  pipeline(tenantId?: string): CrmPipeline {
    const state = this.tenant(tenantId);
    const opportunities = [...state.opportunities.values()];
    const byStage = STAGES.map((stage) => {
      const rows = opportunities.filter((opportunity) => opportunity.stage === stage);
      return {
        stage,
        count: rows.length,
        value: rows.reduce((total, opportunity) => total + opportunity.amount.amount, 0),
        weightedValue: rows.reduce(
          (total, opportunity) =>
            total + Math.round((opportunity.amount.amount * opportunity.probability) / 100),
          0
        )
      };
    });
    const open = opportunities.filter((opportunity) => OPEN_STAGES.includes(opportunity.stage));
    const won = opportunities.filter((opportunity) => opportunity.stage === "won");
    const lost = opportunities.filter((opportunity) => opportunity.stage === "lost");
    const leads = [...state.leads.values()];
    const converted = leads.filter((lead) => lead.status === "converted").length;
    const closed = won.length + lost.length;

    const leadCounts = LEAD_STATUSES.reduce(
      (counts, status) => {
        counts[status] = leads.filter((lead) => lead.status === status).length;
        return counts;
      },
      {} as Record<LeadStatus, number>
    );

    return {
      currency: this.currency,
      openCount: open.length,
      openValue: open.reduce((total, opportunity) => total + opportunity.amount.amount, 0),
      weightedValue: open.reduce(
        (total, opportunity) =>
          total + Math.round((opportunity.amount.amount * opportunity.probability) / 100),
        0
      ),
      wonValue: won.reduce((total, opportunity) => total + opportunity.amount.amount, 0),
      lostValue: lost.reduce((total, opportunity) => total + opportunity.amount.amount, 0),
      winRate: closed === 0 ? 0 : roundPercent((won.length / closed) * 100),
      conversionRate: leads.length === 0 ? 0 : roundPercent((converted / leads.length) * 100),
      byStage,
      leadCounts
    };
  }

  /* Persistence / events --------------------------------------------------- */

  setEventSink(sink: EventSink): void {
    this.eventSink = sink;
  }

  setPersistence(hook: PersistHook | undefined): void {
    this.persistHook = hook;
  }

  snapshot(): CrmSnapshot {
    const tenants: Record<string, CrmTenantState> = {};
    for (const [tenant, state] of this.tenants) {
      tenants[tenant] = {
        accounts: [...state.accounts.values()].map(cloneAccount),
        contacts: [...state.contacts.values()].map(cloneContact),
        leads: [...state.leads.values()].map(cloneLead),
        opportunities: [...state.opportunities.values()].map(cloneOpportunity),
        activities: [...state.activities.values()].map(cloneActivity)
      };
    }
    return { version: CRM_SNAPSHOT_VERSION, tenants };
  }

  restore(snapshot: unknown): void {
    if (!isPlainObject(snapshot)) throw corruptSnapshot("expected an object");
    if (snapshot.version !== CRM_SNAPSHOT_VERSION) {
      throw new NabaError(
        "STORE_VERSION_UNSUPPORTED",
        `CRM snapshot version ${String(snapshot.version)} is not supported`,
        {
          status: 500,
          details: { found: snapshot.version, supported: CRM_SNAPSHOT_VERSION }
        }
      );
    }
    if (!isPlainObject(snapshot.tenants)) throw corruptSnapshot("tenants must be an object");
    const next = new Map<string, TenantCrm>();
    for (const [tenant, raw] of Object.entries(snapshot.tenants)) {
      if (!isValidTenantId(tenant)) throw corruptSnapshot(`invalid tenant key "${tenant}"`);
      if (!isPlainObject(raw)) throw corruptSnapshot(`invalid tenant "${tenant}"`);
      next.set(tenant, this.parseTenant(tenant, raw));
    }
    this.tenants.clear();
    for (const [tenant, state] of next) this.tenants.set(tenant, state);
  }

  /* Internals -------------------------------------------------------------- */

  private parseTenant(tenant: string, raw: Record<string, unknown>): TenantCrm {
    const state = this.createTenant();
    state.accounts.clear();
    state.contacts.clear();
    state.leads.clear();
    state.opportunities.clear();
    state.activities.clear();

    for (const value of this.requireArray(raw.accounts, "accounts")) {
      const account = parseAccount(value, tenant);
      if (state.accounts.has(account.id)) throw corruptSnapshot(`duplicate account ${account.id}`);
      state.accounts.set(account.id, account);
    }
    for (const value of this.requireArray(raw.contacts, "contacts")) {
      const contact = parseContact(value, tenant);
      if (state.contacts.has(contact.id)) throw corruptSnapshot(`duplicate contact ${contact.id}`);
      if (contact.accountId && !state.accounts.has(contact.accountId)) {
        throw corruptSnapshot(`contact ${contact.id} references missing account`);
      }
      state.contacts.set(contact.id, contact);
    }
    for (const value of this.requireArray(raw.leads, "leads")) {
      const lead = parseLead(value, tenant);
      if (state.leads.has(lead.id)) throw corruptSnapshot(`duplicate lead ${lead.id}`);
      state.leads.set(lead.id, lead);
    }
    for (const value of this.requireArray(raw.opportunities, "opportunities")) {
      const opportunity = parseOpportunity(value, tenant);
      if (state.opportunities.has(opportunity.id)) {
        throw corruptSnapshot(`duplicate opportunity ${opportunity.id}`);
      }
      if (!state.accounts.has(opportunity.accountId)) {
        throw corruptSnapshot(`opportunity ${opportunity.id} references missing account`);
      }
      if (opportunity.contactId && !state.contacts.has(opportunity.contactId)) {
        throw corruptSnapshot(`opportunity ${opportunity.id} references missing contact`);
      }
      state.opportunities.set(opportunity.id, opportunity);
    }
    for (const value of this.requireArray(raw.activities, "activities")) {
      const activity = parseActivity(value, tenant);
      if (state.activities.has(activity.id)) throw corruptSnapshot(`duplicate activity ${activity.id}`);
      state.activities.set(activity.id, activity);
    }
    return state;
  }

  private requireArray(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) throw corruptSnapshot(`${field} must be an array`);
    return value;
  }

  private tenant(tenantId?: string): TenantCrm {
    const id = normalizeTenantId(tenantId);
    let state = this.tenants.get(id);
    if (!state) {
      state = this.createTenant();
      this.tenants.set(id, state);
    }
    return state;
  }

  private createTenant(): TenantCrm {
    return {
      accounts: new Map(),
      contacts: new Map(),
      leads: new Map(),
      opportunities: new Map(),
      activities: new Map()
    };
  }

  private requireAccount(id: string, tenant: string): CrmAccount {
    const account = this.tenant(tenant).accounts.get(id);
    if (!account) {
      throw new NabaError("ACCOUNT_NOT_FOUND", `Account ${id} not found`, { status: 404 });
    }
    return account;
  }

  private requireContact(id: string, tenant: string): CrmContact {
    const contact = this.tenant(tenant).contacts.get(id);
    if (!contact) {
      throw new NabaError("CONTACT_NOT_FOUND", `Contact ${id} not found`, { status: 404 });
    }
    return contact;
  }

  private requireLead(id: string, tenant: string): CrmLead {
    const lead = this.tenant(tenant).leads.get(id);
    if (!lead) {
      throw new NabaError("LEAD_NOT_FOUND", `Lead ${id} not found`, { status: 404 });
    }
    return lead;
  }

  private requireOpportunity(id: string, tenant: string): CrmOpportunity {
    const opportunity = this.tenant(tenant).opportunities.get(id);
    if (!opportunity) {
      throw new NabaError("OPPORTUNITY_NOT_FOUND", `Opportunity ${id} not found`, { status: 404 });
    }
    return opportunity;
  }

  private requireActivity(id: string, tenant: string): CrmActivity {
    const activity = this.tenant(tenant).activities.get(id);
    if (!activity) {
      throw new NabaError("ACTIVITY_NOT_FOUND", `Activity ${id} not found`, { status: 404 });
    }
    return activity;
  }

  private assertContactOnAccount(contactId: string, accountId: string, tenant: string): void {
    const contact = this.requireContact(contactId, tenant);
    if (contact.accountId !== accountId) {
      throw new NabaError(
        "CONTACT_ACCOUNT_MISMATCH",
        `Contact ${contactId} does not belong to account ${accountId}`,
        { status: 409 }
      );
    }
  }

  private assertUniqueContactEmail(
    email: string | undefined,
    exceptId: string | undefined,
    tenant: string
  ): void {
    if (!email) return;
    for (const contact of this.tenant(tenant).contacts.values()) {
      if (contact.id !== exceptId && contact.email === email) {
        throw new NabaError(
          "DUPLICATE_CONTACT_EMAIL",
          `Contact email ${email} already exists`,
          { status: 409 }
        );
      }
    }
  }

  private assertNoOpenOpportunities(accountId: string, tenant: string): void {
    const open = [...this.tenant(tenant).opportunities.values()].find(
      (opportunity) =>
        opportunity.accountId === accountId && OPEN_STAGES.includes(opportunity.stage)
    );
    if (open) {
      throw new NabaError(
        "ACCOUNT_HAS_OPEN_OPPORTUNITIES",
        `Account ${accountId} still has open opportunity ${open.id}`,
        { status: 409, details: { opportunityId: open.id } }
      );
    }
  }

  private assertOpenStage(stage: OpportunityStage): void {
    assertEnum(stage, STAGES, "stage");
    if (!OPEN_STAGES.includes(stage)) {
      throw new NabaError(
        "INVALID_OPPORTUNITY_STAGE",
        `Opportunity must be created in an open stage, not ${stage}`,
        { status: 400, details: { allowed: OPEN_STAGES } }
      );
    }
  }

  private assertOpenOpportunity(opportunity: CrmOpportunity): void {
    if (opportunity.stage === "won" || opportunity.stage === "lost") {
      throw new NabaError(
        "OPPORTUNITY_CLOSED",
        `Opportunity ${opportunity.id} is already ${opportunity.stage}`,
        { status: 409, details: { stage: opportunity.stage } }
      );
    }
  }

  private assertRelatedExists(type: RelatedType, id: string, tenant: string): void {
    switch (type) {
      case "account":
        this.requireAccount(id, tenant);
        return;
      case "contact":
        this.requireContact(id, tenant);
        return;
      case "lead":
        this.requireLead(id, tenant);
        return;
      case "opportunity":
        this.requireOpportunity(id, tenant);
        return;
    }
  }

  private normalizeMoney(amount: unknown, currency?: string): Money {
    if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 0) {
      throw new NabaError("VALIDATION_ERROR", "amount must be a non-negative integer", {
        status: 400,
        details: { field: "amount" }
      });
    }
    const code = normalizeCurrency(currency ?? this.currency);
    if (code !== this.currency) {
      throw new NabaError(
        "CURRENCY_MISMATCH",
        `CRM is configured for ${this.currency}, received ${code}`,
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

function parseAccount(value: unknown, tenant: string): CrmAccount {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid account");
  const status = value.status;
  if (status !== "active" && status !== "inactive") throw corruptSnapshot("invalid account status");
  return {
    id: snapshotString(value.id, "account.id"),
    tenantId: tenant,
    name: snapshotString(value.name, "account.name"),
    domain: snapshotOptionalString(value.domain, "account.domain"),
    industry: snapshotOptionalString(value.industry, "account.industry"),
    ownerId: snapshotOptionalString(value.ownerId, "account.ownerId"),
    status,
    createdAt: snapshotString(value.createdAt, "account.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "account.updatedAt")
  };
}

function parseContact(value: unknown, tenant: string): CrmContact {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid contact");
  return {
    id: snapshotString(value.id, "contact.id"),
    tenantId: tenant,
    accountId: snapshotOptionalString(value.accountId, "contact.accountId"),
    firstName: snapshotString(value.firstName, "contact.firstName"),
    lastName: snapshotOptionalString(value.lastName, "contact.lastName") ?? "",
    email: snapshotOptionalString(value.email, "contact.email"),
    phone: snapshotOptionalString(value.phone, "contact.phone"),
    title: snapshotOptionalString(value.title, "contact.title"),
    ownerId: snapshotOptionalString(value.ownerId, "contact.ownerId"),
    createdAt: snapshotString(value.createdAt, "contact.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "contact.updatedAt")
  };
}

function parseLead(value: unknown, tenant: string): CrmLead {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid lead");
  const status = value.status;
  if (typeof status !== "string" || !LEAD_STATUSES.includes(status as LeadStatus)) {
    throw corruptSnapshot("invalid lead status");
  }
  if (typeof value.score !== "number" || !Number.isInteger(value.score) || value.score < 0 || value.score > 100) {
    throw corruptSnapshot("invalid lead score");
  }
  return {
    id: snapshotString(value.id, "lead.id"),
    tenantId: tenant,
    name: snapshotString(value.name, "lead.name"),
    company: snapshotOptionalString(value.company, "lead.company"),
    email: snapshotOptionalString(value.email, "lead.email"),
    phone: snapshotOptionalString(value.phone, "lead.phone"),
    source: snapshotOptionalString(value.source, "lead.source"),
    status: status as LeadStatus,
    score: value.score,
    ownerId: snapshotOptionalString(value.ownerId, "lead.ownerId"),
    notes: snapshotOptionalString(value.notes, "lead.notes"),
    convertedAccountId: snapshotOptionalString(value.convertedAccountId, "lead.convertedAccountId"),
    convertedContactId: snapshotOptionalString(value.convertedContactId, "lead.convertedContactId"),
    convertedOpportunityId: snapshotOptionalString(
      value.convertedOpportunityId,
      "lead.convertedOpportunityId"
    ),
    createdAt: snapshotString(value.createdAt, "lead.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "lead.updatedAt")
  };
}

function parseOpportunity(value: unknown, tenant: string): CrmOpportunity {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid opportunity");
  const stage = value.stage;
  if (typeof stage !== "string" || !STAGES.includes(stage as OpportunityStage)) {
    throw corruptSnapshot("invalid opportunity stage");
  }
  const amount = value.amount;
  if (!isPlainObject(amount)) throw corruptSnapshot("invalid opportunity amount");
  if (
    typeof amount.amount !== "number" ||
    !Number.isInteger(amount.amount) ||
    amount.amount < 0 ||
    typeof amount.currency !== "string"
  ) {
    throw corruptSnapshot("invalid opportunity money");
  }
  if (
    typeof value.probability !== "number" ||
    !Number.isInteger(value.probability) ||
    value.probability < 0 ||
    value.probability > 100
  ) {
    throw corruptSnapshot("invalid opportunity probability");
  }
  return {
    id: snapshotString(value.id, "opportunity.id"),
    tenantId: tenant,
    name: snapshotString(value.name, "opportunity.name"),
    accountId: snapshotString(value.accountId, "opportunity.accountId"),
    contactId: snapshotOptionalString(value.contactId, "opportunity.contactId"),
    amount: { amount: amount.amount, currency: amount.currency },
    stage: stage as OpportunityStage,
    probability: value.probability,
    expectedCloseDate: snapshotOptionalString(value.expectedCloseDate, "opportunity.expectedCloseDate"),
    ownerId: snapshotOptionalString(value.ownerId, "opportunity.ownerId"),
    lostReason: snapshotOptionalString(value.lostReason, "opportunity.lostReason"),
    createdAt: snapshotString(value.createdAt, "opportunity.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "opportunity.updatedAt"),
    closedAt: snapshotOptionalString(value.closedAt, "opportunity.closedAt")
  };
}

function parseActivity(value: unknown, tenant: string): CrmActivity {
  if (!isPlainObject(value)) throw corruptSnapshot("invalid activity");
  const type = value.type;
  if (typeof type !== "string" || !ACTIVITY_TYPES.includes(type as ActivityType)) {
    throw corruptSnapshot("invalid activity type");
  }
  const status = value.status;
  if (status !== "open" && status !== "completed") throw corruptSnapshot("invalid activity status");
  const relatedType = value.relatedType;
  if (typeof relatedType !== "string" || !RELATED_TYPES.includes(relatedType as RelatedType)) {
    throw corruptSnapshot("invalid activity relatedType");
  }
  return {
    id: snapshotString(value.id, "activity.id"),
    tenantId: tenant,
    type: type as ActivityType,
    subject: snapshotString(value.subject, "activity.subject"),
    notes: snapshotOptionalString(value.notes, "activity.notes"),
    relatedType: relatedType as RelatedType,
    relatedId: snapshotString(value.relatedId, "activity.relatedId"),
    status,
    dueAt: snapshotOptionalString(value.dueAt, "activity.dueAt"),
    completedAt: snapshotOptionalString(value.completedAt, "activity.completedAt"),
    ownerId: snapshotOptionalString(value.ownerId, "activity.ownerId"),
    createdAt: snapshotString(value.createdAt, "activity.createdAt"),
    updatedAt: snapshotString(value.updatedAt, "activity.updatedAt")
  };
}

function snapshotString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value) throw corruptSnapshot(`${field} must be a string`);
  return value;
}

function snapshotOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw corruptSnapshot(`${field} must be a string`);
  return value;
}

function normalizeCurrency(value: string | undefined): string {
  const code = String(value ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new NabaError("CRM_CONFIG_INVALID", "currency must be a three-letter ISO code");
  }
  return code;
}

function roundPercent(value: number): number {
  return Math.round(value * 10) / 10;
}

/* -------------------------------------------------------------------------- */
/* Module factory                                                             */
/* -------------------------------------------------------------------------- */

export interface CrmModuleOptions {
  currency?: string;
  minimumQualificationScore?: number;
  store?: StateStore;
}

export function createCrmModule(options: CrmModuleOptions = {}): NabaModule & {
  service: CrmService;
} {
  const service = new CrmServiceImpl(options);
  const store = options.store;

  return {
    name: "crm",
    version: "0.1.0",
    service,
    async register(context) {
      if (store) {
        await store.init();
        const snapshot = await store.load<unknown>(CRM_STATE_KEY);
        if (snapshot !== undefined) service.restore(snapshot);
        service.setPersistence((next) => {
          void store.save(CRM_STATE_KEY, next).catch((error: unknown) => {
            context.logger.error("crm persistence failed", {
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
          source: "crm",
          correlationId: String(
            type.startsWith("crm.lead.")
              ? data.leadId ?? data.accountId ?? data.contactId ?? "crm"
              : data.opportunityId ??
                  data.leadId ??
                  data.accountId ??
                  data.contactId ??
                  data.activityId ??
                  "crm"
          ),
          data
        });
      });
      context.services.set("crm", service);

      const tenantOf = (tenantId?: string): string => tenantId ?? DEFAULT_TENANT;

      context.addRoute({
        method: "GET",
        path: "/api/crm/accounts",
        handler: (ctx) =>
          json({
            accounts: service.listAccounts(
              {
                q: ctx.query.get("q") ?? undefined,
                status: (ctx.query.get("status") as AccountStatus | null) ?? undefined,
                ownerId: ctx.query.get("ownerId") ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/crm/accounts",
        handler: async (ctx) =>
          json(
            { account: service.createAccount(await body<CreateAccountInput>(ctx), tenantOf(ctx.tenantId)) },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/crm/accounts/:id",
        handler: (ctx) => {
          const account = service.getAccount(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!account) {
            throw new NabaError("ACCOUNT_NOT_FOUND", "Account not found", { status: 404 });
          }
          return json({ account });
        }
      });
      context.addRoute({
        method: "PATCH",
        path: "/api/crm/accounts/:id",
        handler: async (ctx) =>
          json({
            account: service.updateAccount(
              ctx.params.id ?? "",
              await body<UpdateAccountInput>(ctx),
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/crm/accounts/:id/archive",
        handler: (ctx) =>
          json({ account: service.archiveAccount(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });

      context.addRoute({
        method: "GET",
        path: "/api/crm/contacts",
        handler: (ctx) =>
          json({
            contacts: service.listContacts(
              {
                q: ctx.query.get("q") ?? undefined,
                accountId: ctx.query.get("accountId") ?? undefined,
                ownerId: ctx.query.get("ownerId") ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/crm/contacts",
        handler: async (ctx) =>
          json(
            { contact: service.createContact(await body<CreateContactInput>(ctx), tenantOf(ctx.tenantId)) },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/crm/contacts/:id",
        handler: (ctx) => {
          const contact = service.getContact(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!contact) {
            throw new NabaError("CONTACT_NOT_FOUND", "Contact not found", { status: 404 });
          }
          return json({ contact });
        }
      });
      context.addRoute({
        method: "PATCH",
        path: "/api/crm/contacts/:id",
        handler: async (ctx) =>
          json({
            contact: service.updateContact(
              ctx.params.id ?? "",
              await body<UpdateContactInput>(ctx),
              tenantOf(ctx.tenantId)
            )
          })
      });

      context.addRoute({
        method: "GET",
        path: "/api/crm/leads",
        handler: (ctx) =>
          json({
            leads: service.listLeads(
              {
                q: ctx.query.get("q") ?? undefined,
                status: (ctx.query.get("status") as LeadStatus | null) ?? undefined,
                ownerId: ctx.query.get("ownerId") ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/crm/leads",
        handler: async (ctx) =>
          json(
            { lead: service.createLead(await body<CreateLeadInput>(ctx), tenantOf(ctx.tenantId)) },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/crm/leads/:id",
        handler: (ctx) => {
          const lead = service.getLead(ctx.params.id ?? "", tenantOf(ctx.tenantId));
          if (!lead) throw new NabaError("LEAD_NOT_FOUND", "Lead not found", { status: 404 });
          return json({ lead });
        }
      });
      context.addRoute({
        method: "PATCH",
        path: "/api/crm/leads/:id",
        handler: async (ctx) =>
          json({
            lead: service.updateLead(
              ctx.params.id ?? "",
              await body<UpdateLeadInput>(ctx),
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/crm/leads/:id/qualify",
        handler: (ctx) =>
          json({ lead: service.qualifyLead(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "POST",
        path: "/api/crm/leads/:id/disqualify",
        handler: async (ctx) => {
          const input = await optionalBody<{ reason?: string }>(ctx);
          return json({
            lead: service.disqualifyLead(
              ctx.params.id ?? "",
              input?.reason,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/crm/leads/:id/convert",
        handler: async (ctx) => {
          const input = await optionalBody<ConvertLeadInput>(ctx);
          return json(
            service.convertLead(ctx.params.id ?? "", input ?? {}, tenantOf(ctx.tenantId)),
            { status: 201 }
          );
        }
      });

      context.addRoute({
        method: "GET",
        path: "/api/crm/opportunities",
        handler: (ctx) =>
          json({
            opportunities: service.listOpportunities(
              {
                q: ctx.query.get("q") ?? undefined,
                stage: (ctx.query.get("stage") as OpportunityStage | null) ?? undefined,
                accountId: ctx.query.get("accountId") ?? undefined,
                ownerId: ctx.query.get("ownerId") ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/crm/opportunities",
        handler: async (ctx) =>
          json(
            {
              opportunity: service.createOpportunity(
                await body<CreateOpportunityInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "GET",
        path: "/api/crm/opportunities/:id",
        handler: (ctx) => {
          const opportunity = service.getOpportunity(
            ctx.params.id ?? "",
            tenantOf(ctx.tenantId)
          );
          if (!opportunity) {
            throw new NabaError("OPPORTUNITY_NOT_FOUND", "Opportunity not found", { status: 404 });
          }
          return json({ opportunity });
        }
      });
      context.addRoute({
        method: "PATCH",
        path: "/api/crm/opportunities/:id",
        handler: async (ctx) =>
          json({
            opportunity: service.updateOpportunity(
              ctx.params.id ?? "",
              await body<UpdateOpportunityInput>(ctx),
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/crm/opportunities/:id/stage",
        handler: async (ctx) => {
          const input = await body<{ stage: OpportunityStage } & ChangeStageOptions>(ctx);
          return json({
            opportunity: service.changeStage(
              ctx.params.id ?? "",
              input.stage,
              { probability: input.probability, lostReason: input.lostReason },
              tenantOf(ctx.tenantId)
            )
          });
        }
      });
      context.addRoute({
        method: "POST",
        path: "/api/crm/opportunities/:id/win",
        handler: (ctx) =>
          json({ opportunity: service.winOpportunity(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "POST",
        path: "/api/crm/opportunities/:id/lose",
        handler: async (ctx) => {
          const input = await body<{ reason: string }>(ctx);
          return json({
            opportunity: service.loseOpportunity(
              ctx.params.id ?? "",
              input.reason,
              tenantOf(ctx.tenantId)
            )
          });
        }
      });

      context.addRoute({
        method: "GET",
        path: "/api/crm/activities",
        handler: (ctx) =>
          json({
            activities: service.listActivities(
              {
                relatedType: (ctx.query.get("relatedType") as RelatedType | null) ?? undefined,
                relatedId: ctx.query.get("relatedId") ?? undefined,
                status: (ctx.query.get("status") as ActivityStatus | null) ?? undefined,
                ownerId: ctx.query.get("ownerId") ?? undefined
              },
              tenantOf(ctx.tenantId)
            )
          })
      });
      context.addRoute({
        method: "POST",
        path: "/api/crm/activities",
        handler: async (ctx) =>
          json(
            {
              activity: service.logActivity(
                await body<CreateActivityInput>(ctx),
                tenantOf(ctx.tenantId)
              )
            },
            { status: 201 }
          )
      });
      context.addRoute({
        method: "POST",
        path: "/api/crm/activities/:id/complete",
        handler: (ctx) =>
          json({ activity: service.completeActivity(ctx.params.id ?? "", tenantOf(ctx.tenantId)) })
      });
      context.addRoute({
        method: "GET",
        path: "/api/crm/pipeline",
        handler: (ctx) => json(service.pipeline(tenantOf(ctx.tenantId)))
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
