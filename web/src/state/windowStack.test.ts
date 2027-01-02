import { describe, expect, it } from 'vitest';
import { WindowStack } from './windowStack';

/** A browser's history: `back` arrives later, as in a browser. */
function browser(...pages: string[]) {
  const steps: { page: string; state: unknown }[] = pages.map((page) => ({ page, state: null }));
  let at = steps.length - 1;
  let pending = 0;
  const history = {
    get state() {
      return steps[at].state;
    },
    pushState(state: unknown) {
      steps.splice(at + 1, steps.length, { page: steps[at].page, state });
      at += 1;
    },
    back() {
      pending += 1;
    },
  };
  const stack = new WindowStack(history as never);
  const open: string[] = [];
  const set = (ids: string[]) => {
    open.splice(0, open.length, ...ids);
    stack.update([...open]);
  };
  const pop = () => {
    at -= 1;
    const closes = stack.popped();
    if (closes) set(open.filter((id) => id !== closes));
  };
  return {
    set,
    pressBack: pop,
    settle: () => {
      while (pending) {
        pending -= 1;
        pop();
      }
    },
    now: () => ({ page: steps[at].page, open: [...open] }),
  };
}

describe('Back with a window open', () => {
  it('closes the window and stays on the desk; the next Back leaves it', () => {
    const b = browser('landing', 'desk');
    b.set(['setup']);
    b.pressBack();
    expect(b.now()).toEqual({ page: 'desk', open: [] });
    b.pressBack();
    expect(b.now()).toEqual({ page: 'landing', open: [] });
  });

  it('closes only the last of two windows', () => {
    const b = browser('landing', 'desk');
    b.set(['side panel']);
    b.set(['wheel', 'side panel']);
    b.pressBack();
    expect(b.now()).toEqual({ page: 'desk', open: ['side panel'] });
    b.pressBack();
    expect(b.now()).toEqual({ page: 'desk', open: [] });
  });

  it('needs no extra Back after a window was closed with its button', () => {
    const b = browser('landing', 'desk');
    for (let i = 0; i < 3; i++) {
      b.set(['setup']);
      b.set([]);
      b.settle();
    }
    expect(b.now()).toEqual({ page: 'desk', open: [] });
    b.pressBack();
    expect(b.now().page).toBe('landing');
  });

  it('still closes a window that was opened right after another was closed', () => {
    const b = browser('landing', 'desk');
    b.set(['setup']);
    b.set([]);
    b.set(['what-if']);
    b.settle();
    expect(b.now()).toEqual({ page: 'desk', open: ['what-if'] });
    b.pressBack();
    expect(b.now()).toEqual({ page: 'desk', open: [] });
  });
});
