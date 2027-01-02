import React, { useState } from 'react';
import { LS_CHATS_KEY } from '../core/storage';

const CRASHED = 'kp_crashed';
/** What browsers say when a file of the page did not arrive. Nothing that is saved can cause that. */
const NOT_DOWNLOADED = /dynamically imported module|importing a module|module script|preload css|loading chunk/i;

const read = () => {
  try {
    return sessionStorage.getItem(CRASHED) === '1';
  } catch {
    return false;
  }
};
const write = (crashed: boolean) => {
  try {
    if (crashed) sessionStorage.setItem(CRASHED, '1');
    else sessionStorage.removeItem(CRASHED);
  } catch {
    // storage is blocked: the page then never offers to delete anything
  }
};

interface CrashPageProps {
  message: string;
  /** Reloading has already been tried and the page stopped again. */
  again: boolean;
}

export const CrashPage: React.FC<CrashPageProps> = ({ message, again }) => {
  const [asking, setAsking] = useState(false);
  const notDownloaded = NOT_DOWNLOADED.test(message);
  const reload = () => window.location.reload();
  return (
    <main className="kp-crash">
      <div className="kp-crash-box" role="alert">
        <h1 className="kp-modal-title">{notDownloaded ? 'Part of this page could not be loaded.' : 'This page stopped working.'}</h1>
        <p>{notDownloaded ? 'Your chats are still saved. Check your connection and reload.' : 'Your chats are still saved. Reload to try again.'}</p>
        {again && !notDownloaded && <p>If it stops every time, a saved chat may be the cause. Deleting the chats saved in this browser can help.</p>}
        <p className="kp-crash-detail">Details: {message}</p>
        <div className="kp-crash-acts">
          <button type="button" className="kp-primary-btn" onClick={reload}>
            Reload
          </button>
          {again && !notDownloaded && !asking && (
            <button type="button" className="kp-subtle-btn" onClick={() => setAsking(true)}>
              Delete saved chats
            </button>
          )}
        </div>
        {asking && (
          <div className="kp-crash-acts">
            <span>Delete every chat saved in this browser? This cannot be undone.</span>
            <button
              type="button"
              className="kp-subtle-btn tone-down"
              onClick={() => {
                localStorage.removeItem(LS_CHATS_KEY);
                reload();
              }}
            >
              Delete them
            </button>
            <button type="button" className="kp-subtle-btn" onClick={() => setAsking(false)}>
              Keep them
            </button>
          </div>
        )}
      </div>
    </main>
  );
};

/** Catches what nothing else caught. */
export class PageGuard extends React.Component<{ children: React.ReactNode }, { error: Error | null; again: boolean }> {
  state = { error: null as Error | null, again: false };

  static getDerivedStateFromError(error: Error) {
    return { error, again: read() };
  }

  componentDidCatch() {
    write(true);
  }

  componentDidMount() {
    // A page that has worked for a while did recover.
    window.setTimeout(() => !this.state.error && write(false), 15_000);
  }

  render() {
    return this.state.error ? <CrashPage message={this.state.error.message || 'unknown error'} again={this.state.again} /> : this.props.children;
  }
}
