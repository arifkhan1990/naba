/** Terminal output helpers: colour, tables and readline prompts (no dependencies). */

export interface Output {
  out(text?: string): void;
  err(text?: string): void;
}

let pipeGuardInstalled = false;

function installPipeGuard(): void {
  if (pipeGuardInstalled) return;
  pipeGuardInstalled = true;
  const exitOnPipe = (error: NodeJS.ErrnoException): void => {
    if (error.code === "EPIPE") process.exit(0);
  };
  process.stdout.on("error", exitOnPipe);
  process.stderr.on("error", exitOnPipe);
}

export function createOutput(): Output {
  installPipeGuard();
  return {
    out(text = ""): void {
      process.stdout.write(`${text}\n`);
    },
    err(text = ""): void {
      process.stderr.write(`${text}\n`);
    },
  };
}

export interface Style {
  enabled: boolean;
  bold(text: string): string;
  dim(text: string): string;
  red(text: string): string;
  green(text: string): string;
  yellow(text: string): string;
  blue(text: string): string;
  cyan(text: string): string;
  magenta(text: string): string;
  gray(text: string): string;
}

function wrap(enabled: boolean, open: number, close: number, text: string): string {
  if (!enabled) return text;
  return `\u001b[${open}m${text}\u001b[${close}m`;
}

export function createStyle(options?: { enabled?: boolean; noColorFlag?: boolean }): Style {
  const envDisabled = process.env.NO_COLOR !== undefined;
  const enabled =
    options?.enabled ??
    (!envDisabled && options?.noColorFlag !== true && process.stdout.isTTY === true);
  return {
    enabled,
    bold: (text) => wrap(enabled, 1, 22, text),
    dim: (text) => wrap(enabled, 2, 22, text),
    red: (text) => wrap(enabled, 31, 39, text),
    green: (text) => wrap(enabled, 32, 39, text),
    yellow: (text) => wrap(enabled, 33, 39, text),
    blue: (text) => wrap(enabled, 34, 39, text),
    cyan: (text) => wrap(enabled, 36, 39, text),
    magenta: (text) => wrap(enabled, 35, 39, text),
    gray: (text) => wrap(enabled, 90, 39, text),
  };
}

function padRight(value: string, width: number): string {
  return value + " ".repeat(Math.max(0, width - value.length));
}

export function renderTable(headers: string[], rows: string[][], indent = ""): string {
  const widths = headers.map((header, column) =>
    Math.max(header.length, ...rows.map((row) => (row[column] ?? "").length))
  );
  const lines: string[] = [];
  lines.push(indent + headers.map((header, i) => padRight(header, widths[i] ?? 0)).join("  "));
  lines.push(indent + widths.map((width) => "-".repeat(width)).join("  "));
  for (const row of rows) {
    lines.push(indent + row.map((cell, i) => padRight(cell ?? "", widths[i] ?? 0)).join("  "));
  }
  return lines.join("\n");
}

export function section(style: Style, title: string): string {
  return style.bold(style.cyan(title));
}

export function keyValue(style: Style, pairs: Array<[string, string]>, indent = "  "): string {
  const width = Math.max(...pairs.map(([key]) => key.length));
  return pairs
    .map(([key, value]) => `${indent}${style.gray(padRight(key, width))}  ${value}`)
    .join("\n");
}

export function statusBadge(style: Style, status: "ok" | "warn" | "fail" | "info"): string {
  if (status === "ok") return style.green("OK");
  if (status === "warn") return style.yellow("WARN");
  if (status === "fail") return style.red("FAIL");
  return style.cyan("INFO");
}

export interface Prompter {
  ask(label: string, defaultValue?: string): Promise<string>;
  select(label: string, choices: Array<{ value: string; label: string }>, defaultValue: string): Promise<string>;
  multiSelect(
    label: string,
    choices: Array<{ value: string; label: string }>,
    defaults: string[]
  ): Promise<string[]>;
  confirm(label: string, defaultYes: boolean): Promise<boolean>;
  close(): void;
}

export async function createPrompter(): Promise<Prompter> {
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });

  async function ask(label: string, defaultValue?: string): Promise<string> {
    const suffix = defaultValue !== undefined && defaultValue.length > 0 ? ` (${defaultValue})` : "";
    const answer = (await rl.question(`${label}${suffix}: `)).trim();
    if (answer.length > 0) return answer;
    return defaultValue ?? "";
  }

  async function select(
    label: string,
    choices: Array<{ value: string; label: string }>,
    defaultValue: string
  ): Promise<string> {
    const menu = choices
      .map((choice, index) => `    ${index + 1}. ${choice.label} ${`[${choice.value}]`}`)
      .join("\n");
    process.stdout.write(`${label}\n${menu}\n`);
    for (;;) {
      const answer = await ask(`  choose`, defaultValue);
      if (answer.length === 0) return defaultValue;
      const numeric = Number.parseInt(answer, 10);
      if (Number.isInteger(numeric) && numeric >= 1 && numeric <= choices.length) {
        const picked = choices[numeric - 1];
        if (picked) return picked.value;
      }
      const byId = choices.find((choice) => choice.value.toLowerCase() === answer.toLowerCase());
      if (byId) return byId.value;
      process.stdout.write(`  Unknown choice "${answer}". Enter a number or one of the ids.\n`);
    }
  }

  async function multiSelect(
    label: string,
    choices: Array<{ value: string; label: string }>,
    defaults: string[]
  ): Promise<string[]> {
    const menu = choices
      .map((choice, index) => `    ${index + 1}. ${choice.label} [${choice.value}]`)
      .join("\n");
    process.stdout.write(`${label}\n${menu}\n`);
    const fallback = defaults.join(",");
    for (;;) {
      const answer = await ask(`  comma separated numbers or ids, empty for default`, fallback);
      if (answer.trim().length === 0) return defaults;
      const picked: string[] = [];
      let invalid: string | undefined;
      for (const raw of answer.split(",").map((part) => part.trim()).filter(Boolean)) {
        const numeric = Number.parseInt(raw, 10);
        if (Number.isInteger(numeric) && numeric >= 1 && numeric <= choices.length) {
          const choice = choices[numeric - 1];
          if (choice && !picked.includes(choice.value)) picked.push(choice.value);
          continue;
        }
        const byId = choices.find((choice) => choice.value.toLowerCase() === raw.toLowerCase());
        if (byId) {
          if (!picked.includes(byId.value)) picked.push(byId.value);
          continue;
        }
        invalid = raw;
        break;
      }
      if (invalid === undefined) return picked;
      process.stdout.write(`  Unknown choice "${invalid}". Try again.\n`);
    }
  }

  async function confirm(label: string, defaultYes: boolean): Promise<boolean> {
    const answer = (await ask(`${label} ${defaultYes ? "[Y/n]" : "[y/N]"}`, defaultYes ? "y" : "n"))
      .trim()
      .toLowerCase();
    return answer === "y" || answer === "yes";
  }

  return {
    ask,
    select,
    multiSelect,
    confirm,
    close(): void {
      rl.close();
    },
  };
}
