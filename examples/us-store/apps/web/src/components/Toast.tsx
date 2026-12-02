import { useEffect } from "react";
import { CloseIcon } from "./Icons";

export type ToastTone = "success" | "error" | "info";

export interface ToastMessage {
  id: number;
  tone: ToastTone;
  message: string;
}

interface ToastProps {
  toast: ToastMessage;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  useEffect(() => {
    const timer = window.setTimeout(
      onDismiss,
      toast.tone === "error" ? 8000 : 5000,
    );
    return () => window.clearTimeout(timer);
  }, [toast.id, toast.tone, onDismiss]);

  return (
    <div className="toast-region">
      <div
        className={`toast toast-${toast.tone}`}
        role={toast.tone === "error" ? "alert" : "status"}
        aria-live={toast.tone === "error" ? "assertive" : "polite"}
      >
        <p className="toast-message">{toast.message}</p>
        <button
          type="button"
          className="icon-button icon-button-sm"
          onClick={onDismiss}
          aria-label="Dismiss notification"
        >
          <CloseIcon width={16} height={16} />
        </button>
      </div>
    </div>
  );
}
