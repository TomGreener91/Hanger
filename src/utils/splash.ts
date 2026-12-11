const FADE_MS = 250;

type SplashElement = Pick<Element, 'remove'> & { classList: Pick<DOMTokenList, 'add'> };

/** Fade out and remove the loading screen that index.html paints before the app starts. */
export function dismissSplash(splash: SplashElement | null): void {
  if (!splash) return;
  splash.classList.add('splash-done');
  setTimeout(() => splash.remove(), FADE_MS);
}
