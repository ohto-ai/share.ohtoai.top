import {
  Component,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { AlertTriangle } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Unhandled render error', error, info);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="fatal-error">
          <div className="fatal-error-card">
            <span className="fatal-error-icon" aria-hidden>
              <AlertTriangle size={24} />
            </span>
            <h1>页面遇到了一个问题</h1>
            <p>刷新页面通常可以解决。如果问题持续出现，请检查浏览器控制台。</p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.location.reload()}
            >
              刷新页面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}