/** Shared command context so tests can inject a registry and capture output. */

import type { NabaRegistry } from "@nabasolution/core";
import { createOutput, createStyle, type Output, type Style } from "./ui.js";
import { loadRegistrySafe } from "./plan.js";

export interface CommandContext {
  registry?: NabaRegistry;
  output: Output;
  style: Style;
  interactive: boolean;
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdoutIsTTY: boolean;
}

export interface ContextOptions {
  registry?: NabaRegistry;
  output?: Output;
  style?: Style;
  interactive?: boolean;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

export function createContext(options: ContextOptions = {}): CommandContext {
  const output = options.output ?? createOutput();
  const stdoutIsTTY = process.stdout.isTTY === true;
  return {
    registry: options.registry,
    output,
    style: options.style ?? createStyle({ enabled: stdoutIsTTY && process.env.NO_COLOR === undefined }),
    interactive: options.interactive ?? (process.stdin.isTTY === true && stdoutIsTTY),
    cwd: options.cwd ?? process.cwd(),
    env: options.env ?? process.env,
    stdoutIsTTY,
  };
}

export function registryOf(ctx: CommandContext): NabaRegistry {
  if (!ctx.registry) ctx.registry = loadRegistrySafe();
  return ctx.registry;
}

export function printJson(output: Output, value: unknown): void {
  output.out(JSON.stringify(value, null, 2));
}
