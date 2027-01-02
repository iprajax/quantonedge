import { useEffect, useRef } from 'react';

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled)';

/**
 * For a pop-up window that is mounted only while it is open: focus moves in, Tab stays inside, Escape closes it,
 * and focus goes back to where it was. Put the returned ref on the element with role="dialog".
 */
export function useDialog<T extends HTMLElement>(onClose?: () => void) {
  const ref = useRef<T | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const stops = () => [...(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) || [])].filter((el) => el.offsetParent);
    (ref.current?.querySelector<HTMLElement>('[data-dialog-close]') || stops()[0])?.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current?.();
      if (e.key !== 'Tab') return;
      const list = stops();
      const edge = e.shiftKey ? list[0] : list[list.length - 1];
      if (document.activeElement === edge) {
        e.preventDefault();
        (e.shiftKey ? list[list.length - 1] : list[0])?.focus();
      }
    };
    // Tabbing out of a chart frame skips the handler above.
    const onFocusIn = (e: FocusEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) stops()[0]?.focus();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('focusin', onFocusIn);
      before?.focus?.({ preventScroll: true });
    };
  }, []);

  return ref;
}
