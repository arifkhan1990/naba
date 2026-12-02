# NABA browser E2E

Playwright end-to-end coverage for the generated demo stores. The same five
tests run on three engines: **Chromium (default), Firefox, and WebKit**.

| Test | What it proves |
| --- | --- |
| `tests/bd-storefront.spec.ts` | BD store boots, seeded catalog renders, VAT 15% quote, bKash + Pathao checkout, sandbox verify, confirmed order and `jrn_…` accounting journal. |
| `tests/us-storefront.spec.ts` | US state is required, CA re-quotes at 7.25% (`US-CA`), changing shipping changes the quote, Stripe + USPS checkout, verify + journal. |
| `tests/admin-auth.spec.ts` | With `NABA_REQUIRE_ADMIN_AUTH=1`: accounting is 401 without a token, 403 with a token missing `accounting.read`, and 200 after minting a token with the 64-char issuer key. Payment verification is also guarded. |

The `admin-auth` spec drives the API directly (`request` fixture), so it runs
identically on every project; the two storefront specs drive the real page in
whichever browser the project selects.

## Install

From the repo root, the workspace install links `@playwright/test` into `e2e/`:

```bash
pnpm install
pnpm --filter @nabasolution/e2e exec playwright install chromium firefox webkit
```

`pnpm --filter @nabasolution/e2e install:browsers` runs the same install. On Linux,
Firefox and WebKit also need OS libraries, which `playwright install` does not
install on its own:

```bash
pnpm --filter @nabasolution/e2e exec playwright install --with-deps firefox webkit   # needs sudo
```

Without root, the packages Playwright reports as missing are enough
(Ubuntu 24.04: `libevent-2.1-7t64 libavif16 libgav1-1 libyuv0`). In containers
and CI, `--with-deps` is the supported path.

If a system Chrome/Chromium is already available, skip the Chromium download and
point at it. This variable only affects the `chromium` project:

```bash
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/google-chrome pnpm --filter @nabasolution/e2e test
```

The global setup also runs `pnpm --filter "demo-store..." --filter "us-store..." build`
(which includes workspace dependencies, so it works from a clean checkout) and
`npm ci` inside `examples/*/apps/web` when their `node_modules` is missing. No
root install is required from inside `e2e/`.

## Run

Chromium is the default `test` script; the other engines have their own script:

```bash
pnpm --filter @nabasolution/e2e test           # Chromium (default), headless
pnpm --filter @nabasolution/e2e test:firefox   # Firefox
pnpm --filter @nabasolution/e2e test:webkit    # WebKit
pnpm --filter @nabasolution/e2e test:all       # all three projects, serially

pnpm --filter @nabasolution/e2e test:headed    # Chromium, watch the browser
pnpm --filter @nabasolution/e2e test:ui        # Playwright UI mode
pnpm --filter @nabasolution/e2e report          # open the last HTML report
```

Equivalently, without the scripts:

```bash
pnpm --filter @nabasolution/e2e exec playwright test --project=firefox
pnpm --filter @nabasolution/e2e exec playwright test --project=webkit
pnpm --filter @nabasolution/e2e exec playwright test --project=chromium --project=firefox
```

`test` runs Chromium when you do not name a project, and only what you name when
you do:

```bash
pnpm --filter @nabasolution/e2e test -- --project=firefox   # Firefox only
pnpm --filter @nabasolution/e2e test -- --project=webkit    # WebKit only
```

That default lives in `run.mjs`, the small `playwright test` wrapper the scripts
call: it appends `--project=chromium` only when no `--project` was passed, and
strips the `--` separator pnpm forwards. Baking the flag into the script itself
would not work — Playwright unions repeated `--project` flags, so
`test -- --project=firefox` would then run Chromium **and** Firefox.

Artifacts, kept per run and per project (a failed Firefox test writes
`[firefox]`-suffixed artifacts in the same folders):

- `e2e/playwright-report/` — HTML report
- `e2e/test-results/` — traces, screenshots, videos (on failure)
- `e2e/test-results/server-logs/` — API and Vite stdout/stderr

`e2e/.tmp/` holds disposable PGlite data and audit JSONL; teardown deletes it.

## Servers the setup starts

| Process | URL | Notes |
| --- | --- | --- |
| BD API (`demo-store`) | `http://127.0.0.1:3123` | temp `NABA_DATA_DIR` + audit log |
| US API (`us-store`) | `http://127.0.0.1:3124` | temp `NABA_DATA_DIR` + audit log |
| Admin API (`demo-store`) | `http://127.0.0.1:3125` | `NABA_REQUIRE_ADMIN_AUTH=1`, issuer key, strong auth secret |
| BD Vite | `http://127.0.0.1:5173` | `VITE_API_BASE=http://127.0.0.1:3123` |
| US Vite | `http://127.0.0.1:5174` | `VITE_API_BASE=http://127.0.0.1:3124` |

The servers are plain `webServer`-free child processes started once in
`global-setup.ts` and killed by process group in `global-teardown.ts`. This is
deliberate: five processes with different env/data dirs are easier to isolate
than five `webServer` entries, and the setup can build before launching. The
servers are shared by every project in a run, which is why work is serial.

## Cross-browser notes

- `playwright.config.ts` defines three projects: `chromium`
  (`Desktop Chrome`), `firefox` (`Desktop Firefox`), and `webkit`
  (`Desktop Safari`). All use the same base URL, trace/screenshot/video policy,
  timeouts, and `workers: 1`; no project overrides the server setup.
- Tests are engine-neutral on purpose: role/text/id-based locators
  (`getByRole`, `#customer-name`, `#order-result`) plus a few stable class hooks
  for layout rows that have no ARIA role (`tests/support.ts`). Nothing depends
  on Chromium-only APIs, `:has()`-style selectors, or DevTools behaviour.
- BD money is never pinned: `bn-BD` renders Bengali digits with a trailing
  symbol, and digit shaping can differ by font stack, so the tests assert the
  **VAT rate label** and that rows are populated. US `en-US` amounts are stable
  and pinned where useful (`$5.99` / `$8.99`).
- The checkout flow waits for the first field to actually take focus before
  filling it. That wait is what keeps the flow deterministic across engines,
  because scroll timing after the drawer closes differs between them.

## Notes / limits

- Tests run serially (`workers: 1`) because the example APIs share seeded stock.
  `test:all` therefore takes roughly three times a single-engine run.
- Two browsers must not run against the same host at the same time: the ports
  above are fixed. `test:all` is serial, and CI should give each engine its own
  runner/job (see below) or run them one after another.
- The generated examples are read-only inputs. Selectors live in
  `tests/support.ts`; update them there if the storefront markup changes.

## CI

Playwright CI jobs are owned by the workflow in `.github/workflows/`
(Workstream C, devops). The contract this package expects:

```bash
# once per job, for the engine that job runs
pnpm --filter @nabasolution/e2e exec playwright install --with-deps firefox
# then pick one:
pnpm --filter @nabasolution/e2e test:firefox
pnpm --filter @nabasolution/e2e test -- --project=firefox
```

Suggested shape (devops owns the file):

```yaml
strategy:
  fail-fast: false
  matrix:
    project: [chromium, firefox, webkit]
steps:
  - run: pnpm --filter @nabasolution/e2e exec playwright install --with-deps ${{ matrix.project }}
  - run: pnpm --filter @nabasolution/e2e test -- --project=${{ matrix.project }}
  - if: failure()
    uses: actions/upload-artifact@v4
    with:
      name: e2e-${{ matrix.project }}-report
      path: |
        e2e/playwright-report/
        e2e/test-results/
```

One job (or matrix entry) per engine, each on its own runner: the API/Vite ports
are fixed, so parallel engines on one machine would collide. Upload
`e2e/playwright-report/` and `e2e/test-results/` on failure (`if: failure()` /
`if: always()`), and keep `workers: 1` — the run is serial by design. The HTML
report folder is rewritten by every run, hence the per-project artifact name.
