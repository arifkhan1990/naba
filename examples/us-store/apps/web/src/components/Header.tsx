import { CartIcon } from "./Icons";

export type ApiState = "loading" | "online" | "offline";

interface HeaderProps {
  appName: string;
  countryCode?: string;
  flag?: string;
  currency?: string;
  moduleCount: number;
  apiState: ApiState;
  cartCount: number;
  onOpenCart: () => void;
}

const API_TEXT: Record<ApiState, string> = {
  loading: "Connecting",
  online: "API online",
  offline: "API offline",
};

export function Header({
  appName,
  countryCode,
  flag,
  currency,
  moduleCount,
  apiState,
  cartCount,
  onOpenCart,
}: HeaderProps) {
  return (
    <header className="site-header">
      <div className="container header-inner">
        <a className="brand" href="#top" aria-label={`${appName} — back to top`}>
          <span className="brand-mark" aria-hidden="true">
            N
          </span>
          <span className="brand-text">
            <span className="brand-name">{appName}</span>
            <span className="brand-sub">NABA v0.2 storefront</span>
          </span>
        </a>

        <div className="header-meta" aria-label="Store configuration">
          <span className="meta-chip">
            <span className="meta-label">Country</span>
            <span className="meta-value">
              {flag ? (
                <span className="meta-flag" aria-hidden="true">
                  {flag}
                </span>
              ) : null}
              {countryCode ?? "—"}
            </span>
          </span>
          <span className="meta-chip">
            <span className="meta-label">Currency</span>
            <span className="meta-value">{currency ?? "—"}</span>
          </span>
          <span className="meta-chip meta-chip--modules">
            <span className="meta-label">Modules</span>
            <span className="meta-value">{moduleCount}</span>
          </span>
        </div>

        <div className="header-actions">
          <span
            className={`api-badge api-${apiState}`}
            role="status"
            aria-live="polite"
          >
            <span className="status-dot" aria-hidden="true" />
            {API_TEXT[apiState]}
          </span>
          <button
            type="button"
            className="cart-button"
            onClick={onOpenCart}
            aria-label={
              cartCount > 0
                ? `Open cart, ${cartCount} item${cartCount === 1 ? "" : "s"}`
                : "Open cart, empty"
            }
          >
            <CartIcon width={18} height={18} />
            <span className="cart-button-label">Cart</span>
            {cartCount > 0 ? (
              <span className="cart-count" aria-hidden="true">
                {cartCount}
              </span>
            ) : null}
          </button>
        </div>
      </div>
    </header>
  );
}
