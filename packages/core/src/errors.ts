/**
 * Stable, typed error surface for all NABA packages.
 *
 * Every public failure should use a stable `code` string so clients and the CLI
 * can branch on machine-readable behaviour instead of parsing messages.
 */
export class NabaError extends Error {
  code: string;
  status: number;
  details?: unknown;

  constructor(code: string, message: string, options?: { status?: number; details?: unknown }) {
    super(message);
    this.name = "NabaError";
    this.code = code;
    this.status = options?.status ?? 500;
    this.details = options?.details;
  }
}
