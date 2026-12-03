# NABA npm publish batches (25 + 14)

> **2026-12-03 update:** npm's 25/day limit applies to **new package names**,
> not new versions. All 39 packages are published at `0.1.1`; this 25+14 plan
> is kept as a fallback for a brand-new scope or npm account.

Use this plan when the publishing account is limited to **25 packages per day**
or when you prefer a staged rollout. The order is dependency-safe: every
package is published after the packages it depends on.

Prerequisites are in [RELEASING.md](RELEASING.md): version bump, clean tree,
`pnpm verify`, and `pnpm release:check`.

> Do not run `npm publish` from a package directory: it leaves `workspace:*`
> in the published manifest. `pnpm --filter <name> publish` rewrites it.

## Day 1 — 25 packages

Foundation, business domains, country packs and one payment adapter.

```bash
cd /path/to/naba

BATCH=(
  "@nabasolution/core"
  "@nabasolution/runtime"
  "@nabasolution/auth-oidc"
  "@nabasolution/persistence"
  "@nabasolution/database-postgres"
  "@nabasolution/tax"
  "@nabasolution/cli"
  "@nabasolution/inventory"
  "@nabasolution/payment"
  "@nabasolution/accounting"
  "@nabasolution/auth"
  "@nabasolution/commerce"
  "@nabasolution/crm"
  "@nabasolution/procurement"
  "@nabasolution/hrm"
  "@nabasolution/payroll"
  "@nabasolution/manufacturing"
  "@nabasolution/country-bd"
  "@nabasolution/country-us"
  "@nabasolution/country-gb"
  "@nabasolution/country-ae"
  "@nabasolution/country-in"
  "@nabasolution/country-sg"
  "@nabasolution/country-ca"
  "@nabasolution/country-sa"
)

for pkg in "${BATCH[@]}"; do
  echo "publishing $pkg"
  pnpm --filter "$pkg" publish --access public --no-git-checks || break
done
```

Why this order:

- `runtime`, `auth-oidc`, `persistence` and `database-postgres` come before the
  packages that import them.
- `auth` follows `auth-oidc`.
- `commerce` follows `inventory`, `payment` and `tax`.
- `payroll` follows `hrm`; manufacturing can use inventory when present.
- Country and integration packages only need `core`, which is first.

## Day 2 — 14 packages

Remaining payment, shipping and messaging adapters.

```bash
cd /path/to/naba

BATCH=(
  "@nabasolution/payment-sslcommerz"
  "@nabasolution/payment-bkash"
  "@nabasolution/payment-nagad"
  "@nabasolution/payment-stripe"
  "@nabasolution/payment-paypal"
  "@nabasolution/payment-googlepay"
  "@nabasolution/shipping-pathao"
  "@nabasolution/shipping-steadfast"
  "@nabasolution/shipping-usps"
  "@nabasolution/shipping-ups"
  "@nabasolution/shipping-fedex"
  "@nabasolution/sms-bulksms"
  "@nabasolution/sms-twilio"
  "@nabasolution/email-resend"
)

for pkg in "${BATCH[@]}"; do
  echo "publishing $pkg"
  pnpm --filter "$pkg" publish --access public --no-git-checks || break
done
```

## Verify after each batch

```bash
npm view @nabasolution/core version
npm view @nabasolution/crm version
npm view @nabasolution/procurement version
npm view @nabasolution/hrm version
npm view @nabasolution/payroll version

npx @nabasolution/cli --version
```

After day 2, run the public install probe from `RELEASING.md`:

```bash
npx @nabasolution/cli create /tmp/my-store \
  --country BD --preset ecommerce --yes
cd /tmp/my-store && npm install && npm run build && npm test && npm start
```

## If a publish fails

- **`E409`/already published**: that version exists. Either skip it (if the
  published content is correct) or bump the version and restart the batch.
- **`EOTP`**: use an automation token or complete the 2FA challenge; do not
  disable 2FA on the account.
- **`workspace:*` in a tarball**: stop; the package was published with npm
  instead of pnpm. Bump the version and republish with `pnpm --filter`.
- **Rate limit**: stop the loop and resume the remaining packages the next day.
  The batch lists are already ordered, so resume at the failed package.

## Notes

- The trusted-publishing GitHub workflow publishes all packages in one run. Use
  it only when the 25/day limit does not apply.
- `pnpm release:check` must still report **39 packages packable** before the
  first batch.
