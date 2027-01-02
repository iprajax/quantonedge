import React, { useEffect, useRef, useState } from 'react';
import { Guard } from './Guard';

/** 'load': its code could not be downloaded. 'crash': it stopped working. */
export type WindowFailure = 'load' | 'crash';

/**
 * A window whose code is downloaded when it is first opened. React.lazy keeps a failed download for good and throws it
 * into the page; here the page stays as it is, `onFail` closes the window, and opening it again asks again.
 */
export function lazyWindow<P extends object>(load: () => Promise<React.ComponentType<P>>): React.FC<P & { onFail: (why: WindowFailure) => void }> {
  let Window: React.ComponentType<P> | null = null;
  return function LazyWindow({ onFail, ...props }) {
    const [, setLoaded] = useState(Window !== null);
    const fail = useRef(onFail);
    fail.current = onFail;
    useEffect(() => {
      if (Window) return;
      let open = true;
      load().then(
        (component) => {
          Window = component;
          if (open) setLoaded(true);
        },
        () => open && fail.current('load'),
      );
      return () => {
        open = false;
      };
    }, []);
    if (!Window) return null;
    return (
      <Guard onCrash={() => onFail('crash')}>
        <Window {...(props as unknown as P)} />
      </Guard>
    );
  };
}
