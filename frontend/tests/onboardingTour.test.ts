// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canAutoStartOnboarding,
  getTourBounds,
  getTourSpotlight,
  measureTourAnchor,
  ONBOARDING_STORAGE_KEY,
  placeTourCard,
  readOnboardingStatus,
  writeOnboardingStatus,
} from '../src/utils/onboarding';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('onboarding eligibility and storage', () => {
  it('reads only recognized completion states from the current versioned key', () => {
    const entries = new Map([['cocodot-onboarding-v0', 'completed']]);
    const setItem = vi.fn((key: string, value: string) => entries.set(key, value));
    vi.stubGlobal('window', {
      localStorage: { getItem: (key: string) => entries.get(key) ?? null, setItem },
    });

    expect(readOnboardingStatus()).toBeNull();
    writeOnboardingStatus('skipped');
    expect(setItem).toHaveBeenLastCalledWith('cocodot-onboarding-v1', 'skipped');
    expect(readOnboardingStatus()).toBe('skipped');
    writeOnboardingStatus('completed');
    expect(readOnboardingStatus()).toBe('completed');
    entries.set(ONBOARDING_STORAGE_KEY, 'unknown');
    expect(readOnboardingStatus()).toBeNull();
  });

  it('handles storage access and write failures', () => {
    vi.stubGlobal('window', {
      get localStorage() { throw new Error('Storage is blocked'); },
    });
    expect(readOnboardingStatus()).toBeNull();
    expect(() => writeOnboardingStatus('completed')).not.toThrow();

    vi.stubGlobal('window', {
      localStorage: { setItem() { throw new Error('Quota exceeded'); } },
    });
    expect(() => writeOnboardingStatus('skipped')).not.toThrow();
  });

  const idle = {
    authState: 'authenticated',
    earthDiveActive: false,
    overlayOpen: false,
    alreadyShown: false,
  } as const;

  it('allows auto-start on the authenticated home screen', () => {
    expect(canAutoStartOnboarding(idle)).toBe(true);
  });

  it.each([
    { authState: 'checking' },
    { authState: 'unauthenticated' },
    { earthDiveActive: true },
    { overlayOpen: true },
    { alreadyShown: true },
  ] as const)('blocks auto-start when %j', (override) => {
    expect(canAutoStartOnboarding({ ...idle, ...override })).toBe(false);
  });
});

describe('spotlight measurement and card placement', () => {
  const viewport = { x: 0, y: 0, width: 390, height: 844 };
  const bounds = getTourBounds(viewport, { top: 0, right: 0, bottom: 0, left: 0 });
  const card = { width: 320, height: 154 };

  it('unions the search box and filter control with a rounded seven-pixel rim', () => {
    expect(getTourSpotlight([
      { x: 28, y: 20, width: 220, height: 44, radius: 22 },
      { x: 258, y: 20, width: 58, height: 44, radius: 20 },
    ], viewport)).toEqual({ x: 21, y: 13, width: 302, height: 58, radius: 29 });
  });

  it('intersects a partly visible spotlight with the visual viewport', () => {
    const zoomed = { x: 15, y: 50, width: 280, height: 550 };
    const spotlight = getTourSpotlight([
      { x: 278, y: 562, width: 40, height: 60, radius: 20 },
    ], zoomed);
    expect(spotlight).toEqual({ x: 271, y: 555, width: 24, height: 45, radius: 12 });
  });

  it('ignores hidden, empty, and off-screen targets and centers the card', () => {
    const hiddenTarget = { getBoundingClientRect: vi.fn() };
    const emptyTarget = { getBoundingClientRect: () => ({ x: 40, y: 50, width: 0, height: 0 }) };
    const offScreenTarget = { getBoundingClientRect: () => ({ x: 40, y: -46, width: 80, height: 32 }) };
    vi.stubGlobal('document', {
      querySelectorAll: () => [hiddenTarget, emptyTarget, offScreenTarget],
    });
    vi.stubGlobal('getComputedStyle', (element: unknown) => ({
      visibility: element === hiddenTarget ? 'hidden' : 'visible',
      opacity: '1',
      borderTopLeftRadius: '12px',
    }));

    const spotlight = measureTourAnchor('add-place', viewport);
    expect(hiddenTarget.getBoundingClientRect).not.toHaveBeenCalled();
    expect(spotlight).toBeNull();
    expect(placeTourCard(bounds, card, spotlight)).toEqual({ x: 35, y: 345, side: 'center' });
  });

  it('places the mobile card above a bottom-right capsule and points within its rounded rim', () => {
    const spotlight = { x: 328, y: 652, width: 62, height: 94, radius: 30 };
    expect(placeTourCard(bounds, card, spotlight)).toEqual({
      x: 58,
      y: 484,
      side: 'top',
      arrowOffset: 296,
    });
  });

  it('places the card below a top anchor while honoring safe-area and visual-viewport offsets', () => {
    const safeBounds = getTourBounds(
      { x: 20, y: 30, width: 350, height: 720 },
      { top: 44, right: 6, bottom: 32, left: 8 },
    );
    expect(safeBounds).toEqual({ x: 40, y: 86, width: 312, height: 620 });
    expect(placeTourCard(safeBounds, card, {
      x: 220, y: 75, width: 75, height: 46, radius: 23,
    })).toEqual({ x: 40, y: 135, side: 'bottom', arrowOffset: 217.5 });
  });

  it.each([
    { targetX: 22, side: 'right', cardX: 76 },
    { targetX: 938, side: 'left', cardX: 604 },
  ])('chooses $side when a landscape view has no vertical fit', ({ targetX, side, cardX }) => {
    const landscape = { x: 12, y: 12, width: 976, height: 216 };
    expect(placeTourCard(landscape, card, {
      x: targetX, y: 90, width: 40, height: 60, radius: 20,
    })).toEqual({ x: cardX, y: 43, side, arrowOffset: 77 });
  });

  it('keeps the fallback within compact viewports when no side can fit', () => {
    const compact = { x: 15, y: 36, width: 240, height: 120 };
    expect(placeTourCard(compact, card, {
      x: 85, y: 70, width: 90, height: 44, radius: 22,
    })).toEqual({ x: 15, y: 36, side: 'center' });
  });
});
