// The page itself never scrolls: each screen scrolls inside main.app, with the tab bar below it in the flow (see
// styles.css). On iOS 26, anything fixed to the bottom of a scrolling page comes loose once the keyboard has been
// open (WebKit bug 297779) and drifts up the screen as it scrolls: seen on a member's iPhone on 1 January 2027.
// With no page to scroll, nothing can drift.

/** The element each screen scrolls in. */
export function screenScroller(): HTMLElement | null {
  return document.querySelector<HTMLElement>('main.app');
}

let hold: { el: HTMLElement; before: string; count: number } | null = null;

/** Holds the screen still behind a sheet or the camera; returns the undo. Counted, so sheets that close in any
 *  order never leave the screen stuck. */
export function holdScreen(): () => void {
  if (!hold) {
    const el = screenScroller() ?? document.body;
    hold = { el, before: el.style.overflow, count: 0 };
    el.style.overflow = 'hidden';
  }
  hold.count += 1;
  let released = false;
  return () => {
    if (released || !hold) return;
    released = true;
    hold.count -= 1;
    if (hold.count === 0) {
      hold.el.style.overflow = hold.before;
      hold = null;
    }
  };
}

const FIELD = 'input, textarea, select, [contenteditable="true"]';

/** iOS can also leave the page shifted once the keyboard closes. The page never scrolls in this app, so once no
 *  field has focus, putting it back at the top is always right, unless the person has zoomed in. */
export function keepPageStill() {
  const view = window.visualViewport;
  const settle = () => {
    if (document.activeElement?.matches(FIELD)) return; // the keyboard may still be up
    if (view && Math.abs(view.scale - 1) > 0.01) return;
    if (window.scrollY === 0 && (view?.offsetTop ?? 0) === 0) return;
    window.scrollTo(0, 0);
  };
  document.addEventListener('focusout', () => window.setTimeout(settle, 100));
  view?.addEventListener('resize', settle); // the keyboard finished closing
}
