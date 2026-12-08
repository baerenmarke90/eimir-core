import { useEffect } from 'react';

/** Root attribute that shows the status-bar backdrop (see styles.css). */
export const PAGE_SCROLLED_ATTRIBUTE = 'data-page-scrolled';

/**
 * How far the visual viewport is panned below the layout viewport, in px.
 * styles.css moves the backdrop by it so it stays under the status bar.
 */
export const VISUAL_VIEWPORT_OFFSET_PROPERTY = '--visual-viewport-offset-top';

/**
 * Marks the root while the page is scrolled away from its top, so the
 * backdrop behind the system status bar fades in and scrolled content no
 * longer runs under the clock and status icons (#2063). At the very top the
 * backdrop stays hidden and hero colours reach the screen edge unchanged.
 *
 * iOS (WKWebView and Safari) opens the software keyboard by panning the
 * visual viewport instead of resizing the page: `scrollY` stays 0 and fixed
 * elements stay at the layout viewport's top, now above the screen. The pan
 * therefore also counts as scrolled, and the backdrop follows it. Android
 * resizes the WebView for the keyboard, so its offset stays 0.
 *
 * Replace `scroll-state` (Motion Contract 4.2): the scroll position sets a
 * state, and styles.css cross-fades the backdrop with `--duration-transition`
 * (`0ms` with reduced motion). The state depends only on being at the very
 * top, so it needs no travel hysteresis (`ScrollState` is for travel-based
 * states such as the floating create tuck); there is no per-pixel
 * scroll-linked transform.
 */
export function useStatusBarScrim(): void {
  useEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    let frame = 0;
    const evaluate = () => {
      frame = 0;
      const panned = Math.max(0, Math.round(viewport?.offsetTop ?? 0));
      if (panned > 0) {
        root.style.setProperty(VISUAL_VIEWPORT_OFFSET_PROPERTY, `${panned}px`);
      } else root.style.removeProperty(VISUAL_VIEWPORT_OFFSET_PROPERTY);
      if (window.scrollY > 0 || panned > 0) {
        root.setAttribute(PAGE_SCROLLED_ATTRIBUTE, '');
      } else root.removeAttribute(PAGE_SCROLLED_ATTRIBUTE);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(evaluate);
    };
    evaluate();
    window.addEventListener('scroll', onScroll, { passive: true });
    viewport?.addEventListener('scroll', onScroll, { passive: true });
    viewport?.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      viewport?.removeEventListener('scroll', onScroll);
      viewport?.removeEventListener('resize', onScroll);
      root.removeAttribute(PAGE_SCROLLED_ATTRIBUTE);
      root.style.removeProperty(VISUAL_VIEWPORT_OFFSET_PROPERTY);
    };
  }, []);
}
