# Releasing NABA to npm

All `@nabasolution/*` packages ship together with **one version**. The scope is
owned by the `nabasolution` npm org (`nabatech` is an owner); publishing needs a
token with package write access to that scope.

## Prerequisites

- npm account with 2FA, logged in locally (`npm login`) or an `NPM_TOKEN`
  automation token stored as the `npm` environment secret in GitHub.
- Rights to the `@nabasolution` scope. Check with
  `npm access list packages @nabasolution` after logging in.
- A clean working tree on `main`.

## 1. Bump the version

```bash
node scripts/bump-version.mjs 0.2.0
pnpm install --lockfile-only
```

The script updates the root `package.json`, all 39 `packages/**/package.json`
and the catalog manifests (`naba.package.json`). `release:check` fails if the
versions diverge.

## 2. Verify

```bash
pnpm install
pnpm verify          # build + unit tests + BD/US acceptance probes
pnpm release:check   # metadata, packability, one version
```

Optionally build a local bundle and smoke-test it as an external user:

```bash
pnpm release:pack    # release/packages/*.tgz + README + PACKAGES.json
```

## 3. Commit and tag

```bash
git add -A
git commit -m "release: v0.2.0"
git tag v0.2.0
git push origin main --tags
```

## 4. Publish

Preferred path — GitHub Actions trusted publishing:

1. In npm, open **Access → Trusted publishing** for the `@nabasolution` scope and add
   the repository `arifkhan1990/naba` with workflow `release.yml` and
   environment `npm`.
2. In GitHub, create an environment named `npm` (optionally with required
   reviewers).
3. Run **Actions → Release → Run workflow**, type `publish`, confirm.

The workflow builds, tests, runs both acceptance probes, re-checks release
readiness, then publishes with `--provenance` (OIDC, no long-lived token).

Fallback path — from a logged-in machine:

```bash
pnpm install
pnpm build
pnpm release:check
pnpm -r publish --access public --no-git-checks
```

`pnpm publish` rewrites `workspace:*` into the real version, so the published
manifests are self-contained. Do not use `npm publish` from a package directory
directly: npm leaves `workspace:*` untouched.

If the account is limited to **25 publishes per day**, use the dependency-safe
two-day plan in [NPM-PUBLISH-BATCHES.md](NPM-PUBLISH-BATCHES.md) (25 + 14).

## 5. Verify the public install

```bash
npx @nabasolution/cli --version
npx @nabasolution/cli create /tmp/my-store --country BD --preset ecommerce --yes
cd /tmp/my-store && npm install && npm run build && npm test && npm start
```

## Notes

- `@nabasolution/cli` ships `templates/` inside the tarball; `pnpm release:check`
  fails if the copy is missing.
- Generated projects pin `@nabasolution/*` to the CLI version, so bumping the framework
  does not silently produce mixed-version projects.
- Never commit `.env`, `~/.npmrc`, or tokens. Publishing uses 2FA/trusted
  publishing only.
