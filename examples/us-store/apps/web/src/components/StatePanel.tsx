import type { ReactNode } from "react";

interface StatePanelProps {
  tone?: "neutral" | "error";
  title: string;
  message: string;
  action?: ReactNode;
  icon?: ReactNode;
}

export function StatePanel({
  tone = "neutral",
  title,
  message,
  action,
  icon,
}: StatePanelProps) {
  return (
    <div className={`state-panel state-panel-${tone}`}>
      {icon ? <div className="state-icon">{icon}</div> : null}
      <h3>{title}</h3>
      <p>{message}</p>
      {action ? <div className="state-action">{action}</div> : null}
    </div>
  );
}
