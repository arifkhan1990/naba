import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getRegistry } from "../packages/core/dist/src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, "..", "registry", "catalog.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(getRegistry().data, null, 2) + "\n");
console.log("wrote", out);
