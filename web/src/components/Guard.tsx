import React from 'react';

interface GuardProps {
  /** Shown in place of a part that stopped working. */
  fallback?: React.ReactNode;
  onCrash?: () => void;
  children: React.ReactNode;
}

/** Keeps a part that stops working from taking the whole page with it. */
export class Guard extends React.Component<GuardProps, { crashed: boolean }> {
  state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  componentDidCatch() {
    this.props.onCrash?.();
  }

  render() {
    return this.state.crashed ? this.props.fallback ?? null : this.props.children;
  }
}
