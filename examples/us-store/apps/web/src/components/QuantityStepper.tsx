import { MinusIcon, PlusIcon } from "./Icons";

interface QuantityStepperProps {
  value: number;
  min?: number;
  max: number;
  onChange: (next: number) => void;
  /** Accessible name, usually the product name. */
  label: string;
  size?: "sm" | "md";
  disabled?: boolean;
}

export function QuantityStepper({
  value,
  min = 1,
  max,
  onChange,
  label,
  size = "md",
  disabled = false,
}: QuantityStepperProps) {
  const safeMax = Math.max(max, 0);
  const canDecrease = !disabled && value > min;
  const canIncrease = !disabled && value < safeMax;

  return (
    <div
      className={`stepper${size === "sm" ? " stepper-sm" : ""}`}
      role="group"
      aria-label={`Quantity for ${label}`}
    >
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - 1))}
        disabled={!canDecrease}
        aria-label={`Decrease quantity for ${label}`}
      >
        <MinusIcon width={16} height={16} />
      </button>
      <span className="stepper-value" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        onClick={() => onChange(Math.min(safeMax, value + 1))}
        disabled={!canIncrease}
        aria-label={`Increase quantity for ${label}`}
      >
        <PlusIcon width={16} height={16} />
      </button>
    </div>
  );
}
