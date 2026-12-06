/**
 * Where a w×h menu opened at a point goes (window coordinates): below and to the right of the
 * point, or above and to the left of it where it would run off the window (as Windows places
 * right-click menus), and never nearer an edge than the margin.
 */
export function placeAtPoint(at: { x: number; y: number }, w: number, h: number, vw: number, vh: number, margin = 6): { x: number; y: number } {
  const x = at.x + w > vw - margin ? at.x - w : at.x;
  const y = at.y + h > vh - margin ? at.y - h : at.y;
  return { x: Math.max(margin, Math.min(x, vw - w - margin)), y: Math.max(margin, Math.min(y, vh - h - margin)) };
}
