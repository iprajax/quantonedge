import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/theme.css';

interface BoundaryState {
  error: Error | null;
}

class RootErrorBoundary extends React.Component<{ children: React.ReactNode }, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    const msg = this.state.error.message || 'Unexpected runtime error';
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          padding: 24,
          background: '#101312',
          color: '#eef4f2',
          fontFamily: 'Inter, system-ui, sans-serif',
        }}
      >
        <div
          style={{
            maxWidth: 480,
            width: '100%',
            padding: 24,
            borderRadius: 18,
            background: '#171c1b',
            border: '1px solid rgba(255,255,255,0.12)',
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, color: '#f2b866', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
            QuantOnEdge Recovery
          </div>
          <h2 style={{ margin: '8px 0 8px', fontSize: 20 }}>Terminal hit an unexpected state</h2>
          <p style={{ margin: '0 0 14px', fontSize: 13.5, color: '#a8b7b2', lineHeight: 1.5 }}>
            An older saved local chat or browser cache entry triggered a render error:
          </p>
          <pre
            style={{
              margin: '0 0 16px',
              padding: 10,
              borderRadius: 10,
              background: '#0d100f',
              color: '#f2b866',
              fontSize: 12,
              overflowX: 'auto',
              whiteSpace: 'pre-wrap',
            }}
          >
            {msg}
          </pre>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                padding: '9px 14px',
                borderRadius: 999,
                border: '1px solid rgba(255,255,255,0.16)',
                background: 'transparent',
                color: '#eef4f2',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Reload
            </button>
            <button
              type="button"
              onClick={() => {
                try {
                  localStorage.removeItem('kp_web_v1_chats');
                } catch {}
                window.location.reload();
              }}
              style={{
                padding: '9px 16px',
                borderRadius: 999,
                border: 'none',
                background: '#d4f57b',
                color: '#101613',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Clear Saved Chats &amp; Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </React.StrictMode>,
);
