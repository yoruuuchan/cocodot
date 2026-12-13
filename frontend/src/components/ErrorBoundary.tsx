// SPDX-License-Identifier: AGPL-3.0-only
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message =
      error instanceof Error && error.message
        ? error.message.slice(0, 240)
        : '渲染过程中发生未知错误';
    return {
      hasError: true,
      message,
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[CocoDot ErrorBoundary]', error, info.componentStack);
  }

  private handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleRecover = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="cd-error-boundary" role="alert">
        <div className="cd-error-card ya-surface">
          <div className="cd-error-icon" aria-hidden="true">
            <AlertTriangle size={24} strokeWidth={2} />
          </div>
          <h1 className="cd-error-title">界面遇到意外错误</h1>
          <p className="cd-error-desc">
            本地收藏与路线数据仍安全保留在设备中。你可以尝试恢复当前视图或重新加载应用。
          </p>
          {this.state.message && (
            <p className="cd-error-detail ya-mono">{this.state.message}</p>
          )}
          <div className="cd-error-actions">
            <button
              type="button"
              className="ya-btn ya-btn-primary"
              onClick={this.handleReload}
            >
              <RotateCcw size={15} strokeWidth={2} />
              <span>重新加载应用</span>
            </button>
            <button
              type="button"
              className="ya-btn ya-btn-secondary"
              onClick={this.handleRecover}
            >
              尝试恢复页面
            </button>
          </div>
        </div>
      </div>
    );
  }
}
