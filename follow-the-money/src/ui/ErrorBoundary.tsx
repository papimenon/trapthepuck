import { Component, type ReactNode } from 'react';
import { KEYS } from '../domain/storage';

/** Last line of defence: if rendering ever throws (e.g. unexpected stored data), offer a reset instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  reset = () => {
    try { for (const k of Object.values(KEYS)) localStorage.removeItem(k); } catch { /* storage unavailable */ }
    location.reload();
  };
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" style={{ padding: 24, maxWidth: 560 }}>
        <h1>Something went wrong</h1>
        <p>Follow the Money hit an unexpected error. Your saved local data may be incompatible. You can reset it and reload.</p>
        <button type="button" className="btn btn-primary" onClick={this.reset}>Reset local data and reload</button>
      </div>
    );
  }
}
