/** package.json merging so `add`/`remove` never delete user dependencies. */

export function mergePackageJson(
  existing: Record<string, unknown> | undefined,
  generated: Record<string, unknown>
): Record<string, unknown> {
  if (!existing) return generated;
  const merged: Record<string, unknown> = { ...generated };
  if (typeof existing.description === "string") merged.description = existing.description;
  const existingScripts = (existing.scripts as Record<string, string> | undefined) ?? {};
  merged.scripts = { ...(generated.scripts as Record<string, string>), ...existingScripts };
  const existingDeps = (existing.dependencies as Record<string, string> | undefined) ?? {};
  const generatedDeps = (generated.dependencies as Record<string, string> | undefined) ?? {};
  const deps: Record<string, string> = {};
  for (const [key, value] of Object.entries(existingDeps)) {
    if (!key.startsWith("@nabasolution/")) deps[key] = value;
  }
  Object.assign(deps, generatedDeps);
  merged.dependencies = deps;
  const existingDev = (existing.devDependencies as Record<string, string> | undefined) ?? {};
  const generatedDev = (generated.devDependencies as Record<string, string> | undefined) ?? {};
  merged.devDependencies = { ...existingDev, ...generatedDev };
  return merged;
}

export function usesWorkspaceVersions(existing: Record<string, unknown> | undefined): boolean {
  if (!existing) return false;
  const deps = existing.dependencies as Record<string, string> | undefined;
  if (!deps) return false;
  return Object.values(deps).some((version) => version === "workspace:*");
}
