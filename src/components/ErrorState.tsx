import { AlertTriangle } from 'lucide-react';
import type { ReactNode } from 'react';

interface Props {
  title: string;
  message: string;
  action?: ReactNode;
}

export function ErrorState({ title, message, action }: Props) {
  return (
    <div className="error-state">
      <span className="error-icon" aria-hidden>
        <AlertTriangle size={22} />
      </span>
      <h2>{title}</h2>
      <p>{message}</p>
      {action ? <div className="error-action">{action}</div> : null}
    </div>
  );
}