import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Check, Info, X } from 'lucide-react';

type ToastKind = 'success' | 'error' | 'info';

interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
}

interface ToastContextValue {
  push: (message: string, kind?: ToastKind) => void;
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<string, number>());

  const dismiss = useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      timers.current.delete(id);
    }
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const push = useCallback(
    (message: string, kind: ToastKind = 'info') => {
      const id = crypto.randomUUID();
      setItems((current) => [
        ...current.slice(-3),
        { id, kind, message },
      ]);
      const timeout = window.setTimeout(
        () => dismiss(id),
        kind === 'error' ? 5200 : 3200,
      );
      timers.current.set(id, timeout);
    },
    [dismiss],
  );

  const success = useCallback(
    (message: string) => push(message, 'success'),
    [push],
  );
  const error = useCallback(
    (message: string) => push(message, 'error'),
    [push],
  );
  const info = useCallback(
    (message: string) => push(message, 'info'),
    [push],
  );

  const value = useMemo(
    () => ({ push, success, error, info }),
    [push, success, error, info],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-stack" aria-live="polite" aria-atomic="false">
        {items.map((item) => (
          <div key={item.id} className={`toast toast-${item.kind}`}>
            <span className="toast-icon" aria-hidden>
              {item.kind === 'success' ? (
                <Check size={16} />
              ) : item.kind === 'error' ? (
                <X size={16} />
              ) : (
                <Info size={16} />
              )}
            </span>
            <span className="toast-message">{item.message}</span>
            <button
              type="button"
              className="toast-close"
              onClick={() => dismiss(item.id)}
              aria-label="关闭提示"
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return context;
}