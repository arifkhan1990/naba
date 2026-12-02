import { useState } from "react";
import type { Product } from "../types";
import { initials, stockInfo } from "../catalog";
import { formatMoney } from "../format";
import { AlertIcon, BagIcon, RefreshIcon } from "./Icons";
import { QuantityStepper } from "./QuantityStepper";
import { StatePanel } from "./StatePanel";

export type CatalogState = "loading" | "ready" | "error";

interface ProductGridProps {
  products: Product[];
  state: CatalogState;
  error: string | null;
  currency?: string;
  locale?: string;
  onAdd: (product: Product, quantity: number) => void;
  onRetry: () => void;
}

interface ProductCardProps {
  product: Product;
  currency?: string;
  locale?: string;
  onAdd: (product: Product, quantity: number) => void;
}

function ProductCard({
  product,
  currency,
  locale,
  onAdd,
}: ProductCardProps) {
  const [quantity, setQuantity] = useState(1);
  const [imageFailed, setImageFailed] = useState(false);
  const info = stockInfo(product);
  const effectiveQuantity = Math.min(
    Math.max(quantity, 1),
    Math.max(info.max, 1),
  );
  const price = formatMoney(product.price, {
    currency: currency || product.price.currency,
    locale,
  });

  return (
    <article className="product-card" aria-labelledby={`product-${product.id}`}>
      <div className="product-media">
        {product.image && !imageFailed ? (
          <img
            src={product.image}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={() => setImageFailed(true)}
          />
        ) : (
          <div className="product-media-fallback" aria-hidden="true">
            {initials(product.name)}
          </div>
        )}
      </div>

      <div className="product-body">
        <div className="product-topline">
          <span className="product-sku" title={product.sku || product.id}>
            {product.sku || product.id}
          </span>
          <span className={`stock stock-${info.tone}`}>{info.label}</span>
        </div>

        <h3 id={`product-${product.id}`} title={product.name}>
          {product.name}
        </h3>
        <p className="product-description">
          {product.description || "No description provided."}
        </p>

        <div className="product-footer">
          <p className="product-price">{price}</p>
          <div className="product-controls">
            <QuantityStepper
              value={effectiveQuantity}
              max={info.max}
              onChange={setQuantity}
              label={product.name}
              size="sm"
              disabled={info.out}
            />
            <button
              type="button"
              className="btn btn-primary add-button"
              onClick={() => onAdd(product, effectiveQuantity)}
              disabled={info.out}
            >
              {info.out ? "Out of stock" : "Add to cart"}
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

function SkeletonGrid() {
  return (
    <>
      <p className="sr-only" role="status">
        Loading products…
      </p>
      <div className="product-grid" aria-hidden="true">
        {Array.from({ length: 6 }, (_, index) => (
          <div className="product-card skeleton-card" key={index}>
            <div className="product-media skeleton" />
            <div className="product-body">
              <div className="skeleton skeleton-line skeleton-line-sm" />
              <div className="skeleton skeleton-line" />
              <div className="skeleton skeleton-line skeleton-line-md" />
              <div className="skeleton skeleton-line skeleton-line-sm" />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

export function ProductGrid({
  products,
  state,
  error,
  currency,
  locale,
  onAdd,
  onRetry,
}: ProductGridProps) {
  if (state === "loading") {
    return <SkeletonGrid />;
  }

  if (state === "error") {
    return (
      <StatePanel
        tone="error"
        title="Catalog unavailable"
        message={
          error ??
          "The catalog route could not be reached. Check that the runtime is running and retry."
        }
        icon={<AlertIcon width={22} height={22} />}
        action={
          <button type="button" className="btn btn-secondary" onClick={onRetry}>
            <RefreshIcon width={16} height={16} />
            Retry catalog
          </button>
        }
      />
    );
  }

  if (products.length === 0) {
    return (
      <StatePanel
        title="No products yet"
        message="The catalog responded with an empty list. Seed the commerce module to see products here."
        icon={<BagIcon width={22} height={22} />}
        action={
          <button type="button" className="btn btn-secondary" onClick={onRetry}>
            <RefreshIcon width={16} height={16} />
            Refresh catalog
          </button>
        }
      />
    );
  }

  return (
    <div className="product-grid">
      {products.map((product) => (
        <ProductCard
          key={product.id}
          product={product}
          currency={currency}
          locale={locale}
          onAdd={onAdd}
        />
      ))}
    </div>
  );
}
