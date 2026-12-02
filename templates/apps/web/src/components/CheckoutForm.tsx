import { useEffect, useState } from "react";
import type {
  ChangeEvent,
  FormEvent,
} from "react";
import type { NormalizedMeta, ProviderOption } from "../types";
import {
  CHECKOUT_FIELD_IDS as FIELD_IDS,
  CHECKOUT_FIELD_ORDER as FIELD_ORDER,
  toCheckoutPayloadValues,
  validateCheckout,
  type CheckoutField,
  type CheckoutValues,
  type FieldErrors,
} from "../checkout";
import { isUSStore, stateOptionLabel, US_STATES } from "../tax";

export type { CheckoutValues } from "../checkout";

const EMPTY_PROVIDERS: ProviderOption[] = [];

interface CheckoutFormProps {
  meta: NormalizedMeta | null;
  submitting: boolean;
  submitError: string | null;
  onSubmit: (values: CheckoutValues) => void;
  onShippingChange?: (shippingProvider: string) => void;
  onRegionChange?: (region: string) => void;
}

export function CheckoutForm({
  meta,
  submitting,
  submitError,
  onSubmit,
  onShippingChange,
  onRegionChange,
}: CheckoutFormProps) {
  const usStore = isUSStore(meta);
  const [values, setValues] = useState<CheckoutValues>({
    name: "",
    phone: "",
    address: "",
    postalCode: "",
    region: "",
    paymentProvider: "",
    shippingProvider: "",
  });
  const [errors, setErrors] = useState<FieldErrors>({});

  const payments = meta?.payments ?? EMPTY_PROVIDERS;
  const shipping = meta?.shipping ?? EMPTY_PROVIDERS;
  const providerSignature = `${payments.map((p) => p.id).join("|")}::${shipping
    .map((s) => s.id)
    .join("|")}`;

  // Default to the first configured provider so the sandbox demo is one click
  // away, while keeping a placeholder for genuinely empty provider lists.
  useEffect(() => {
    setValues((previous) => {
      const paymentProvider = payments.some(
        (option) => option.id === previous.paymentProvider,
      )
        ? previous.paymentProvider
        : (payments[0]?.id ?? "");
      const shippingProvider = shipping.some(
        (option) => option.id === previous.shippingProvider,
      )
        ? previous.shippingProvider
        : (shipping[0]?.id ?? "");

      if (
        paymentProvider === previous.paymentProvider &&
        shippingProvider === previous.shippingProvider
      ) {
        return previous;
      }

      return { ...previous, paymentProvider, shippingProvider };
    });
  }, [providerSignature, payments, shipping]);

  useEffect(() => {
    if (values.shippingProvider) onShippingChange?.(values.shippingProvider);
  }, [values.shippingProvider, onShippingChange]);

  useEffect(() => {
    if (usStore) onRegionChange?.(values.region);
  }, [usStore, values.region, onRegionChange]);

  function handleChange(field: CheckoutField) {
    return (
      event: ChangeEvent<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >,
    ) => {
      const value = event.target.value;
      setValues((previous) => ({ ...previous, [field]: value }));
      setErrors((previous) => {
        if (!(field in previous)) return previous;
        const next = { ...previous };
        delete next[field];
        return next;
      });
    };
  }

  function handleBlur(field: CheckoutField) {
    return () => {
      const message = validateCheckout(values, meta)[field];
      setErrors((previous) => {
        if (message) {
          if (previous[field] === message) return previous;
          return { ...previous, [field]: message };
        }
        if (!(field in previous)) return previous;
        const next = { ...previous };
        delete next[field];
        return next;
      });
    };
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = validateCheckout(values, meta);
    setErrors(nextErrors);

    const firstInvalid = FIELD_ORDER.find((field) => nextErrors[field]);
    if (firstInvalid) {
      document.getElementById(FIELD_IDS[firstInvalid])?.focus();
      return;
    }

    onSubmit(toCheckoutPayloadValues(values, meta));
  }

  const phonePlaceholder = meta?.phonePrefix
    ? `${meta.phonePrefix} 1XXXXXXXXX`
    : "Include your country code";
  const postalPlaceholder = meta?.postalExample
    ? `e.g. ${meta.postalExample}`
    : "Postal code";

  return (
    <form
      className="checkout-form"
      onSubmit={handleSubmit}
      noValidate
      aria-busy={submitting}
    >
      {submitError ? (
        <p className="form-error" role="alert">
          {submitError}
        </p>
      ) : null}

      <fieldset className="form-section" disabled={submitting}>
        <legend>Contact &amp; delivery</legend>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="customer-name">
              Full name{" "}
              <span className="req" aria-hidden="true">
                *
              </span>
            </label>
            <input
              id="customer-name"
              name="name"
              type="text"
              autoComplete="name"
              placeholder="e.g. Ayesha Rahman"
              value={values.name}
              onChange={handleChange("name")}
              onBlur={handleBlur("name")}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? "customer-name-error" : undefined}
              required
            />
            {errors.name ? (
              <p className="field-error" id="customer-name-error" role="alert">
                {errors.name}
              </p>
            ) : null}
          </div>

          <div className="field">
            <label htmlFor="customer-phone">
              Phone{" "}
              <span className="req" aria-hidden="true">
                *
              </span>
            </label>
            <input
              id="customer-phone"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder={phonePlaceholder}
              value={values.phone}
              onChange={handleChange("phone")}
              onBlur={handleBlur("phone")}
              aria-invalid={Boolean(errors.phone)}
              aria-describedby={
                errors.phone ? "customer-phone-error" : undefined
              }
              required
            />
            {errors.phone ? (
              <p className="field-error" id="customer-phone-error" role="alert">
                {errors.phone}
              </p>
            ) : null}
          </div>

          <div className="field field-full">
            <label htmlFor="customer-address">
              Delivery address{" "}
              <span className="req" aria-hidden="true">
                *
              </span>
            </label>
            <textarea
              id="customer-address"
              name="address"
              rows={3}
              autoComplete="street-address"
              placeholder="House, road, area, city"
              value={values.address}
              onChange={handleChange("address")}
              onBlur={handleBlur("address")}
              aria-invalid={Boolean(errors.address)}
              aria-describedby={
                errors.address ? "customer-address-error" : undefined
              }
              required
            />
            {errors.address ? (
              <p
                className="field-error"
                id="customer-address-error"
                role="alert"
              >
                {errors.address}
              </p>
            ) : null}
          </div>

          {usStore ? (
            <div className="field">
              <label htmlFor="customer-state">
                State{" "}
                <span className="req" aria-hidden="true">
                  *
                </span>
              </label>
              <select
                id="customer-state"
                name="region"
                autoComplete="address-level1"
                value={values.region}
                onChange={handleChange("region")}
                onBlur={handleBlur("region")}
                aria-invalid={Boolean(errors.region)}
                aria-describedby={
                  errors.region
                    ? "customer-state-error customer-state-hint"
                    : "customer-state-hint"
                }
                disabled={submitting}
                required
              >
                <option value="">Select a state</option>
                {US_STATES.map((state) => (
                  <option key={state.code} value={state.code}>
                    {stateOptionLabel(state)}
                  </option>
                ))}
              </select>
              <p className="field-hint" id="customer-state-hint">
                Sales tax follows the delivery state.
              </p>
              {errors.region ? (
                <p
                  className="field-error"
                  id="customer-state-error"
                  role="alert"
                >
                  {errors.region}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="field">
            <label htmlFor="customer-postal">
              Postal code{" "}
              <span className="req" aria-hidden="true">
                *
              </span>
            </label>
            <input
              id="customer-postal"
              name="postalCode"
              type="text"
              autoComplete="postal-code"
              placeholder={postalPlaceholder}
              value={values.postalCode}
              onChange={handleChange("postalCode")}
              onBlur={handleBlur("postalCode")}
              aria-invalid={Boolean(errors.postalCode)}
              aria-describedby={
                errors.postalCode ? "customer-postal-error" : undefined
              }
              required
            />
            {errors.postalCode ? (
              <p
                className="field-error"
                id="customer-postal-error"
                role="alert"
              >
                {errors.postalCode}
              </p>
            ) : null}
          </div>
        </div>
      </fieldset>

      <fieldset className="form-section" disabled={submitting}>
        <legend>Payment &amp; shipping</legend>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="payment-provider">
              Payment provider{" "}
              <span className="req" aria-hidden="true">
                *
              </span>
            </label>
            <select
              id="payment-provider"
              name="paymentProvider"
              value={values.paymentProvider}
              onChange={handleChange("paymentProvider")}
              onBlur={handleBlur("paymentProvider")}
              aria-invalid={Boolean(errors.paymentProvider)}
              aria-describedby={
                errors.paymentProvider ? "payment-provider-error" : undefined
              }
              disabled={submitting || payments.length === 0}
              required
            >
              <option value="">
                {payments.length === 0
                  ? "No payment providers reported"
                  : "Select a payment provider"}
              </option>
              {payments.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            {payments.length === 0 ? (
              <p className="field-hint field-hint-warn">
                /api/meta did not list payment providers. Add one to
                naba.config.ts.
              </p>
            ) : null}
            {errors.paymentProvider ? (
              <p
                className="field-error"
                id="payment-provider-error"
                role="alert"
              >
                {errors.paymentProvider}
              </p>
            ) : null}
          </div>

          <div className="field">
            <label htmlFor="shipping-provider">
              Shipping provider{" "}
              <span className="req" aria-hidden="true">
                *
              </span>
            </label>
            <select
              id="shipping-provider"
              name="shippingProvider"
              value={values.shippingProvider}
              onChange={handleChange("shippingProvider")}
              onBlur={handleBlur("shippingProvider")}
              aria-invalid={Boolean(errors.shippingProvider)}
              aria-describedby={
                errors.shippingProvider
                  ? "shipping-provider-error"
                  : undefined
              }
              disabled={submitting || shipping.length === 0}
              required
            >
              <option value="">
                {shipping.length === 0
                  ? "No shipping providers reported"
                  : "Select a shipping provider"}
              </option>
              {shipping.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            {shipping.length === 0 ? (
              <p className="field-hint field-hint-warn">
                /api/meta did not list shipping providers. Add one to
                naba.config.ts.
              </p>
            ) : null}
            {errors.shippingProvider ? (
              <p
                className="field-error"
                id="shipping-provider-error"
                role="alert"
              >
                {errors.shippingProvider}
              </p>
            ) : null}
          </div>
        </div>

        <p className="form-note">
          Providers are deterministic sandbox adapters. No real charge or
          shipment is created.
        </p>
      </fieldset>

      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary btn-lg btn-block"
          disabled={submitting}
          aria-busy={submitting}
        >
          {submitting ? "Placing order…" : "Place sandbox order"}
        </button>
      </div>
    </form>
  );
}
