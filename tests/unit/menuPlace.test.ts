import { describe, expect, it } from 'vitest';
import { placeAtPoint } from '@ui/components/menuPlace';

describe('placeAtPoint (where a right-click menu opens)', () => {
  it('opens below and to the right of the pointer when it fits', () => {
    expect(placeAtPoint({ x: 300, y: 200 }, 280, 460, 1280, 800)).toEqual({ x: 300, y: 200 });
  });

  it('opens above the pointer near the bottom of the window, and to its left near the right edge', () => {
    expect(placeAtPoint({ x: 300, y: 600 }, 280, 460, 1280, 800)).toEqual({ x: 300, y: 140 });
    expect(placeAtPoint({ x: 1100, y: 200 }, 280, 460, 1280, 800)).toEqual({ x: 820, y: 200 });
    expect(placeAtPoint({ x: 1100, y: 600 }, 280, 460, 1280, 800)).toEqual({ x: 820, y: 140 });
  });

  it('stays inside the window when it fits neither way', () => {
    // Taller than the room above and below the pointer: at the top margin.
    expect(placeAtPoint({ x: 100, y: 300 }, 280, 600, 1280, 700)).toEqual({ x: 100, y: 6 });
    // Bigger than the window: pinned to the top-left margin.
    expect(placeAtPoint({ x: 50, y: 50 }, 2000, 1000, 1280, 800)).toEqual({ x: 6, y: 6 });
  });
});
