import { money, NabaError } from "@nabasolution/core";
import type { Money } from "@nabasolution/core";

export interface EconomicNexusThreshold {
  country: string;
  region?: string;
  /** Gross sales threshold in minor units. */
  amount: number;
  currency: string;
  /** Calendar year used for the threshold window. Defaults to the sale year. */
  period?: "calendar-year" | "rolling-12-months";
}

export interface TaxSale {
  country: string;
  region?: string;
  amount: number;
  currency: string;
  occurredAt: string;
}

export interface NexusResult {
  country: string;
  region?: string;
  threshold: Money;
  grossSales: Money;
  exceeded: boolean;
  periodStart: string;
  periodEnd: string;
}

export interface NexusEvaluatorOptions {
  thresholds: EconomicNexusThreshold[];
  asOf?: string;
}

function iso(value: string, field: string): number {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new NabaError("INVALID_TAX_DATE", `${field} must be an ISO date`, { status: 400 });
  }
  return parsed;
}

function yearWindow(asOf: string): { start: string; end: string } {
  const date = new Date(asOf);
  const year = date.getUTCFullYear();
  return {
    start: new Date(Date.UTC(year, 0, 1)).toISOString(),
    end: new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999)).toISOString()
  };
}

function rollingWindow(asOf: string): { start: string; end: string } {
  const end = new Date(asOf);
  const start = new Date(end);
  start.setUTCFullYear(start.getUTCFullYear() - 1);
  start.setUTCMilliseconds(start.getUTCMilliseconds() + 1);
  return { start: start.toISOString(), end: end.toISOString() };
}

export function evaluateEconomicNexus(
  sales: TaxSale[],
  options: NexusEvaluatorOptions
): NexusResult[] {
  if (!Array.isArray(options.thresholds)) {
    throw new NabaError("INVALID_NEXUS_OPTIONS", "thresholds must be an array", { status: 400 });
  }
  if (!Array.isArray(sales)) {
    throw new NabaError("INVALID_NEXUS_SALES", "sales must be an array", { status: 400 });
  }
  const asOf = options.asOf ?? new Date().toISOString();
  iso(asOf, "asOf");

  return options.thresholds
    .map((threshold) => {
      const country = String(threshold.country).trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(country)) {
        throw new NabaError("INVALID_NEXUS_THRESHOLD", "threshold country must be a 2-letter code", {
          status: 400
        });
      }
      const region = threshold.region?.trim().toUpperCase();
      const thresholdMoney = money(threshold.amount, threshold.currency);
      if (thresholdMoney.amount < 0) {
        throw new NabaError("INVALID_NEXUS_THRESHOLD", "threshold amount cannot be negative", {
          status: 400
        });
      }
      const window =
        threshold.period === "rolling-12-months" ? rollingWindow(asOf) : yearWindow(asOf);
      const startMs = Date.parse(window.start);
      const endMs = Date.parse(window.end);
      let gross = 0;
      for (const sale of sales) {
        if (sale.country?.trim().toUpperCase() !== country) continue;
        if (region && (sale.region ?? "").trim().toUpperCase() !== region) continue;
        if (sale.currency !== threshold.currency) {
          throw new NabaError(
            "CURRENCY_MISMATCH",
            `Sale currency ${sale.currency} does not match threshold currency ${threshold.currency}`,
            { status: 400, details: { country, region } }
          );
        }
        const at = iso(sale.occurredAt, "sale.occurredAt");
        if (at < startMs || at > endMs) continue;
        if (!Number.isInteger(sale.amount) || sale.amount < 0) {
          throw new NabaError("INVALID_TAX_AMOUNT", "sale amount must be a non-negative integer", {
            status: 400
          });
        }
        gross += sale.amount;
      }
      return {
        country,
        ...(region ? { region } : {}),
        threshold: thresholdMoney,
        grossSales: { amount: gross, currency: threshold.currency },
        exceeded: gross >= thresholdMoney.amount,
        periodStart: window.start,
        periodEnd: window.end
      };
    })
    .sort((a, b) => `${a.country}-${a.region ?? ""}`.localeCompare(`${b.country}-${b.region ?? ""}`));
}

export interface TaxFilingRow {
  jurisdiction: string;
  category?: string;
  taxableAmount: number;
  taxAmount: number;
  rate: number;
}

export interface TaxFilingExport {
  jurisdiction: string;
  periodStart: string;
  periodEnd: string;
  currency: string;
  rows: TaxFilingRow[];
}

function csvCell(value: string | number): string {
  let text = String(value);
  // Prevent spreadsheet formula injection for text cells.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function renderTaxFilingCsv(input: TaxFilingExport): string {
  if (!input || typeof input !== "object") {
    throw new NabaError("INVALID_TAX_FILING", "filing input must be an object", { status: 400 });
  }
  money(0, input.currency);
  iso(input.periodStart, "periodStart");
  iso(input.periodEnd, "periodEnd");
  if (Date.parse(input.periodEnd) < Date.parse(input.periodStart)) {
    throw new NabaError("INVALID_TAX_FILING", "periodEnd must not precede periodStart", {
      status: 400
    });
  }
  const lines = [
    ["jurisdiction", "period_start", "period_end", "currency", "category", "taxable_amount", "tax_amount", "rate"].join(",")
  ];
  for (const row of input.rows ?? []) {
    if (!Number.isInteger(row.taxableAmount) || row.taxableAmount < 0) {
      throw new NabaError("INVALID_TAX_FILING", "taxableAmount must be a non-negative integer", {
        status: 400
      });
    }
    if (!Number.isInteger(row.taxAmount) || row.taxAmount < 0) {
      throw new NabaError("INVALID_TAX_FILING", "taxAmount must be a non-negative integer", {
        status: 400
      });
    }
    if (!Number.isFinite(row.rate) || row.rate < 0 || row.rate > 1) {
      throw new NabaError("INVALID_TAX_FILING", "rate must be between 0 and 1", { status: 400 });
    }
    lines.push(
      [
        csvCell(row.jurisdiction || input.jurisdiction),
        csvCell(input.periodStart),
        csvCell(input.periodEnd),
        csvCell(input.currency),
        csvCell(row.category ?? ""),
        csvCell(row.taxableAmount),
        csvCell(row.taxAmount),
        csvCell(String(row.rate))
      ].join(",")
    );
  }
  return `${lines.join("\n")}\n`;
}
