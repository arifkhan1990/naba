import type { ApiState } from "./Header";
import { taxLabel as formatTaxLabel } from "../format";

interface HeroProps {
  countryCode?: string;
  countryName?: string;
  flag?: string;
  currency?: string;
  taxName?: string;
  taxRate?: number;
  moduleCount: number;
  apiState: ApiState;
}

export function Hero({
  countryCode,
  countryName,
  flag,
  currency,
  taxName,
  taxRate,
  moduleCount,
  apiState,
}: HeroProps) {
  const loading = apiState === "loading";

  return (
    <section className="hero" id="top" aria-labelledby="hero-title">
      <div className="container hero-inner">
        <div className="hero-copy">
          <p className="eyebrow">Sandbox storefront · NABA v0.2</p>
          <h1 id="hero-title">Commerce that adapts to the country it runs in.</h1>
          <p className="lede">
            Browse the seeded catalog, get a live cart quote, and complete a
            sandbox checkout against the runtime API. Currency, tax, and
            providers all come from your NABA configuration.
          </p>
          <div className="hero-actions">
            <a className="btn btn-primary" href="#catalog">
              Browse products
            </a>
            <a className="btn btn-secondary" href="#checkout">
              Go to checkout
            </a>
          </div>
        </div>

        <dl className="hero-facts" aria-label="Runtime configuration">
          <div>
            <dt>Country</dt>
            <dd>
              {loading
                ? "…"
                : countryCode
                  ? (
                      <>
                        {flag ? (
                          <span className="meta-flag" aria-hidden="true">
                            {flag}
                          </span>
                        ) : null}
                        {countryCode}
                        {countryName ? (
                          <span className="fact-sub"> · {countryName}</span>
                        ) : null}
                      </>
                    )
                  : "Not reported"}
            </dd>
          </div>
          <div>
            <dt>Currency</dt>
            <dd>{loading ? "…" : (currency ?? "Not reported")}</dd>
          </div>
          <div>
            <dt>Tax</dt>
            <dd>
              {loading
                ? "…"
                : formatTaxLabel(taxName, taxRate)}
            </dd>
          </div>
          <div>
            <dt>Modules</dt>
            <dd>{loading ? "…" : moduleCount}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
