import { useEffect, useRef } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';

/** The windows on screen, the last opened at the end. */
const boxes: HTMLElement[] = [];

/**
 * Spread the result on a dialog's box. Focus moves into it when it opens, Tab stays inside it, and closing it returns
 * focus to where it was. Escape is handled by the app for the windows it opens itself; a component that opens its own
 * window passes `onEscape`.
 */
export function useDialog<T extends HTMLElement = HTMLDivElement>(label: string, onEscape?: () => void) {
  const ref = useRef<T>(null);
  const escape = useRef(onEscape);
  escape.current = onEscape;

  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    boxes.push(box);
    const cameFrom = document.activeElement as HTMLElement | null;
    const stops = () => Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
    if (!box.contains(cameFrom)) box.focus({ preventScroll: true });

    let backwards = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && boxes.at(-1) === box) escape.current?.();
      if (e.key !== 'Tab') return;
      backwards = e.shiftKey;
      const list = stops();
      const edge = backwards ? list[0] : list.at(-1);
      if (!edge || (document.activeElement !== edge && !(backwards && document.activeElement === box))) return;
      e.preventDefault();
      (backwards ? list.at(-1) : list[0])?.focus();
    };
    // Leaving a chart frame by Tab gives no key event here, so focus that lands outside is brought back.
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof Node && !box.contains(e.target) && !(e.target as HTMLElement).closest?.('[aria-modal="true"], .kp-toast')) {
        (backwards ? stops().at(-1) : stops()[0])?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocus);
    return () => {
      boxes.splice(boxes.indexOf(box), 1);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('focusin', onFocus);
      if (cameFrom?.isConnected) cameFrom.focus({ preventScroll: true });
    };
  }, []);

  return { ref, role: 'dialog', 'aria-modal': true, 'aria-label': label, tabIndex: -1 } as const;
}
