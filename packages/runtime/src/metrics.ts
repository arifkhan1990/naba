/**
 * Minimal Prometheus text-format registry.
 *
 * Labels are bounded on purpose: response statuses are a small fixed set and
 * nothing else is labelled. Request paths are never used as labels, which would
 * make cardinality unbounded.
 */
export class MetricsRegistry {
  private requestsTotal = 0;
  private readonly responsesByStatus = new Map<number, number>();
  private durationSumMs = 0;
  private durationCount = 0;
  private rateLimitedTotal = 0;

  recordRequest(): void {
    this.requestsTotal += 1;
  }

  recordResponse(status: number, durationMs: number): void {
    this.responsesByStatus.set(status, (this.responsesByStatus.get(status) ?? 0) + 1);
    this.durationSumMs += durationMs;
    this.durationCount += 1;
  }

  recordRateLimited(): void {
    this.rateLimitedTotal += 1;
  }

  snapshot(): {
    requestsTotal: number;
    responsesByStatus: Array<[number, number]>;
    durationSumMs: number;
    durationCount: number;
    rateLimitedTotal: number;
  } {
    return {
      requestsTotal: this.requestsTotal,
      responsesByStatus: [...this.responsesByStatus.entries()].sort((a, b) => a[0] - b[0]),
      durationSumMs: this.durationSumMs,
      durationCount: this.durationCount,
      rateLimitedTotal: this.rateLimitedTotal
    };
  }

  render(uptimeSeconds: number): string {
    const lines: string[] = [
      "# HELP naba_http_requests_total Total HTTP requests handled by this process.",
      "# TYPE naba_http_requests_total counter",
      `naba_http_requests_total ${this.requestsTotal}`,
      "# HELP naba_http_responses_total Total HTTP responses by status code.",
      "# TYPE naba_http_responses_total counter"
    ];
    for (const [status, count] of [...this.responsesByStatus.entries()].sort((a, b) => a[0] - b[0])) {
      lines.push(`naba_http_responses_total{status="${status}"} ${count}`);
    }
    lines.push(
      "# HELP naba_http_request_duration_ms_sum Total request handling time in milliseconds.",
      "# TYPE naba_http_request_duration_ms_sum counter",
      `naba_http_request_duration_ms_sum ${formatNumber(this.durationSumMs)}`,
      "# HELP naba_http_request_duration_ms_count Number of timed requests.",
      "# TYPE naba_http_request_duration_ms_count counter",
      `naba_http_request_duration_ms_count ${this.durationCount}`,
      "# HELP naba_app_uptime_seconds Process uptime in seconds.",
      "# TYPE naba_app_uptime_seconds gauge",
      `naba_app_uptime_seconds ${formatNumber(uptimeSeconds)}`,
      "# HELP naba_rate_limited_total Requests rejected by the rate limiter.",
      "# TYPE naba_rate_limited_total counter",
      `naba_rate_limited_total ${this.rateLimitedTotal}`
    );
    return `${lines.join("\n")}\n`;
  }
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return String(Math.round(value * 1000) / 1000);
}
