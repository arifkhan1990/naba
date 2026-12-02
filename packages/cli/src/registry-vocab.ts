/** Registry-derived vocabulary used to validate AI proposals and scaffold metadata. */

import type { NabaRegistry } from "@nabasolution/core";

export function registryCapabilities(registry: NabaRegistry): string[] {
  const values = new Set<string>();
  for (const domain of registry.listDomains()) {
    for (const capability of domain.capabilities) values.add(capability);
  }
  for (const manifest of registry.data.packages) {
    for (const capability of manifest.naba.provides ?? []) values.add(capability);
  }
  return [...values].sort();
}

/** Capabilities that exist only behind planned/not-implemented packages. */
export function plannedOnlyCapabilities(registry: NabaRegistry): Set<string> {
  const implemented = new Set<string>();
  const planned = new Set<string>();
  for (const domain of registry.listDomains()) {
    const target = domain.status === "implemented" ? implemented : planned;
    for (const capability of domain.capabilities) target.add(capability);
  }
  for (const manifest of registry.data.packages) {
    const target =
      manifest.naba.implemented && manifest.naba.maturity !== "planned" ? implemented : planned;
    for (const capability of manifest.naba.provides ?? []) target.add(capability);
  }
  for (const capability of implemented) planned.delete(capability);
  return planned;
}
