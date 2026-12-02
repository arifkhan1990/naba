#!/usr/bin/env node
/**
 * Best-effort local SBOM generator for the NABA API image.
 *
 * This script never fabricates output. It requires a real scanner:
 *   - syft (preferred): https://github.com/anchore/syft#installation
 *   - or Docker Desktop's `docker sbom` plugin
 *
 * CI does not use this script; it uses anchore/sbom-action@v0, which bundles
 * syft and writes the same CycloneDX JSON. Local usage:
 *
 *   node scripts/sbom.mjs
 *   node scripts/sbom.mjs --image naba-api:slim --output artifacts/sbom/naba-api.cdx.json
 *
 * Exit codes: 0 success, 1 scan failed/invalid output, 2 no scanner available.
 */
import { spawnSync } from "node:child_process";
import { mkdir, readFile, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const HELP = `NABA local SBOM generator

Usage:
  node scripts/sbom.mjs [options]

Options:
  --image <ref>      Image to scan (default: naba-api:slim)
  --output <path>    Output file (default: artifacts/sbom/naba-api.cdx.json)
  --format <name>    syft/docker-sbom format (default: cyclonedx-json)
  --help             Show this help

Requires one of:
  - syft on PATH (preferred)
  - Docker Desktop's "docker sbom" plugin

CI uses anchore/sbom-action@v0 instead; this script is for local verification.
`;

function parseArgs(argv) {
  const options = {
    image: "naba-api:slim",
    output: "artifacts/sbom/naba-api.cdx.json",
    format: "cyclonedx-json"
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg) continue;
    if (arg === "--help" || arg === "-h") return { help: true };
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);

    const equals = arg.indexOf("=");
    const flag = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
    let value = equals === -1 ? argv[index + 1] : arg.slice(equals + 1);
    if (equals === -1) {
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`Missing value for --${flag}`);
      }
      index += 1;
    }

    switch (flag) {
      case "image":
        options.image = value;
        break;
      case "output":
        options.output = value;
        break;
      case "format":
        options.format = value;
        break;
      default:
        throw new Error(`Unknown option: --${flag}`);
    }
  }
  return options;
}

function commandWorks(command, args) {
  const result = spawnSync(command, args, { stdio: "ignore" });
  return result.status === 0;
}

function hasDockerSbomPlugin() {
  const info = spawnSync("docker", ["info", "--format", "{{json .ClientInfo.Plugins}}"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"]
  });
  if (info.status === 0) {
    try {
      const plugins = JSON.parse(info.stdout);
      if (Array.isArray(plugins) && plugins.some((plugin) => plugin?.Name === "sbom")) {
        return true;
      }
      return false;
    } catch {
      // Fall through to the help-text probe.
    }
  }
  const help = spawnSync("docker", ["sbom", "--help"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"]
  });
  return help.status === 0 && /software bill of materials/i.test(help.stdout ?? "");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(HELP);
    return;
  }

  const output = resolve(process.cwd(), options.output);
  await mkdir(dirname(output), { recursive: true });

  const hasSyft = commandWorks("syft", ["--version"]);
  const hasDockerSbom = hasDockerSbomPlugin();

  let result;
  if (hasSyft) {
    process.stdout.write(`Using syft for ${options.image}...\n`);
    result = spawnSync(
      "syft",
      [options.image, "-o", `${options.format}=${output}`],
      { stdio: "inherit" }
    );
  } else if (hasDockerSbom) {
    process.stdout.write(`Using docker sbom for ${options.image}...\n`);
    result = spawnSync(
      "docker",
      ["sbom", "--format", options.format, "--output", output, options.image],
      { stdio: "inherit" }
    );
  } else {
    process.stderr.write(
      [
        "No SBOM scanner found; refusing to write a placeholder.",
        "",
        "Install one of:",
        "  - syft: https://github.com/anchore/syft#installation",
        "  - Docker Desktop (provides `docker sbom`)",
        "",
        "CI uses anchore/sbom-action@v0 and does not require a local scanner.",
        ""
      ].join("\n")
    );
    process.exitCode = 2;
    return;
  }

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`SBOM scanner exited with status ${result.status ?? "unknown"}`);
  }

  const info = await stat(output).catch(() => undefined);
  if (!info || info.size === 0) {
    throw new Error(`SBOM scanner produced no output at ${output}`);
  }

  const text = await readFile(output, "utf8");
  try {
    const parsed = JSON.parse(text);
    if (options.format === "cyclonedx-json") {
      if (parsed.bomFormat !== "CycloneDX" || !parsed.specVersion) {
        throw new Error("output is not a CycloneDX JSON document");
      }
    }
  } catch (error) {
    throw new Error(
      `SBOM output at ${output} is not valid JSON for ${options.format}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  process.stdout.write(
    `SBOM written: ${output} (${info.size} bytes, format=${options.format}, image=${options.image})\n`
  );
}

main().catch((error) => {
  process.stderr.write(`sbom failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
