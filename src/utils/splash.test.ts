import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissSplash } from './splash';

const fakeSplash = () => ({ classList: { add: vi.fn() }, remove: vi.fn() });

describe('dismissSplash', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('fades the splash out before removing it', () => {
    const splash = fakeSplash();
    dismissSplash(splash);
    expect(splash.classList.add).toHaveBeenCalledWith('splash-done');
    expect(splash.remove).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(splash.remove).toHaveBeenCalledOnce();
  });

  it('does nothing when the splash is already gone', () => {
    expect(() => dismissSplash(null)).not.toThrow();
  });
});
