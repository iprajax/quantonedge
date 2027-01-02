const MARK = 'kpWindow';

/** True while the page's current step in the browser's history was made by an open window. */
export const isWindowStep = (history: Pick<History, 'state'>): boolean => Boolean(history.state?.[MARK]);

/**
 * The windows open over the page, in the order they were opened. While there are any, the browser's history has one
 * step for them, so Back closes the last one instead of leaving the page under it.
 */
export class WindowStack {
  private order: string[] = [];
  /** Our own step back is on its way: the next popstate is not the visitor's. */
  private stepping = false;

  constructor(private readonly history: Pick<History, 'state' | 'pushState' | 'back'>) {}

  get top(): string | undefined {
    return this.order.at(-1);
  }

  /** Call whenever the windows that are open have changed. */
  update(open: string[]): void {
    this.order = [...this.order.filter((id) => open.includes(id)), ...open.filter((id) => !this.order.includes(id))];
    if (open.length && !isWindowStep(this.history)) this.history.pushState({ [MARK]: true }, '');
    else if (!open.length && isWindowStep(this.history) && !this.stepping) {
      this.stepping = true;
      this.history.back();
    }
  }

  /** Call on every popstate. Returns the window that Back should close. */
  popped(): string | undefined {
    if (isWindowStep(this.history)) return undefined;
    if (!this.stepping) return this.top;
    this.stepping = false;
    this.update(this.order); // one may have been opened in the meantime
    return undefined;
  }
}
