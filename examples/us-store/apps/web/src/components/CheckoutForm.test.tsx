import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CheckoutForm } from "./CheckoutForm";
import type { NormalizedMeta } from "../types";

function meta(countryCode: string): NormalizedMeta {
  return {
    appName: "NABA Store",
    countryCode,
    taxLabel: countryCode === "US" ? "Sales Tax" : "VAT",
    taxRate: countryCode === "US" ? 0 : 0.15,
    moduleCount: 3,
    payments: [{ id: countryCode === "US" ? "stripe" : "bkash", label: "Pay" }],
    shipping: [{ id: countryCode === "US" ? "usps" : "pathao", label: "Ship" }],
  };
}

const props = {
  submitting: false,
  submitError: null,
  onSubmit: () => undefined,
};

describe("CheckoutForm region field", () => {
  it("renders the required State select with the supported states for US", () => {
    const html = renderToStaticMarkup(
      <CheckoutForm meta={meta("US")} {...props} />,
    );

    expect(html).toContain('id="customer-state"');
    expect(html).toContain('name="region"');
    expect(html).toContain("Select a state");
    expect(html).toContain("California (CA) · 7.25%");
    expect(html).toContain("Sales tax follows the delivery state.");
    // 19 supported states + the empty placeholder option.
    const stateBlock = html
      .slice(html.indexOf('id="customer-state"'))
      .split("</select>")[0];
    expect(stateBlock?.match(/<option /g)?.length).toBe(20);
  });

  it("hides the State select for Bangladesh", () => {
    const html = renderToStaticMarkup(
      <CheckoutForm meta={meta("BD")} {...props} />,
    );

    expect(html).not.toContain('id="customer-state"');
    expect(html).not.toContain("Sales tax follows");
  });
});
