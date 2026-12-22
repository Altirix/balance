/*
 * Two checks of any screen, run where screens are already open: after every web unit test
 * (apps/web/test/setup.ts) and on every screen of the design spec (tests/e2e, spec 49). A new
 * screen is covered as soon as one of its tests renders it.
 *
 * Both functions also run inside a page (`page.evaluate`), so each one stands on its own.
 */

/**
 * The texts of a page that a program wrote rather than a person: a date or month as it is stored
 * (`2026-12-22`), a missing or broken value, or copy with a name left unfilled.
 */
export function rawTexts(): string[] {
  const raw =
    /\b\d{4}-\d{2}(-\d{2})?\b|\b(NaN|undefined|null|Invalid Date|-?Infinity)\b|\[object |\$?\{\w+\}/;
  const texts: string[] = [];
  for (const element of document.body.querySelectorAll('*')) {
    // Shown as written: a file's own lines, and what the page does not draw.
    if (element.closest('script, style, template, pre, code, [data-verbatim]') !== null) continue;
    for (const node of element.childNodes)
      if (node.nodeType === 3) texts.push(node.textContent ?? '');
    for (const name of ['aria-label', 'aria-valuetext', 'alt', 'title', 'placeholder'])
      texts.push(element.getAttribute(name) ?? '');
  }
  return [...new Set(texts.filter((text) => raw.test(text)).map((text) => text.trim()))];
}

/**
 * The words of a page that do not fit: text that its own box cuts off, or that runs past the
 * side of the window. A list that scrolls sideways may hold more than it shows, and what a person
 * typed or a web address may be cut: its style sets `--typed: 1` where it cuts. The app's own
 * words and amounts always show in full.
 */
export function cutOffTexts(): string[] {
  const cut: string[] = [];
  const width = document.documentElement.clientWidth;
  for (const element of document.body.querySelectorAll('*')) {
    const own = [...element.childNodes].filter((n) => n.nodeType === 3 && n.textContent?.trim());
    const box = element.getBoundingClientRect();
    if (own.length === 0 || box.width <= 1 || box.height <= 1) continue;
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const style = getComputedStyle(element);
    if (style.getPropertyValue('--typed') !== '') continue;
    const clips = style.overflowX !== 'visible' && element.scrollWidth > element.clientWidth + 1;
    let scroller = element.parentElement;
    while (scroller !== null && !/auto|scroll/.test(getComputedStyle(scroller).overflowX))
      scroller = scroller.parentElement;
    // An inline box has no `clientWidth`: its own right edge is where its words end.
    const right = box.left + Math.max(box.width, element.clientWidth > 0 ? element.scrollWidth : 0);
    const outside = scroller === null && (right > width + 1 || box.left < -1);
    if (clips || outside) cut.push((element.textContent ?? '').trim().slice(0, 80));
  }
  return [...new Set(cut)];
}
