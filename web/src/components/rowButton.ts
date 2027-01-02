import type { KeyboardEvent, MouseEvent } from 'react';

type At = { x: number; y: number } | undefined;

/**
 * Makes a row that is not itself a button work like one, by mouse and by keyboard. A key pressed on a control inside the
 * row belongs to that control.
 */
export function rowButton(run: ((at: At) => void) | undefined | false | null | '') {
  if (!run) return {};
  return {
    tabIndex: 0,
    onClick: (e: MouseEvent) => run({ x: e.clientX, y: e.clientY }),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      run(undefined);
    },
  };
}
