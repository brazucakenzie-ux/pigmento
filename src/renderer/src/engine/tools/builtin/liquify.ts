import type { Point } from '../../core/geometry';
import { LIQUIFY_MODES, LiquifyObject, type LiquifyMode } from '../../live/LiquifyObject';
import type { ToolContext, ToolPointerEvent } from '../Tool';
import { registerTool } from '../ToolRegistry';

/** Steps along a stroke, this fraction of the size apart. */
const SPACING = 0.08;
/** While the pointer is held still, Twirl, Pinch, Bloat and Restore keep working, a step this often (ms). */
const HOLD_MS = 30;

function liquifyOf(ctx: ToolContext): LiquifyObject | null {
  return ctx.live instanceof LiquifyObject ? ctx.live : null;
}

/** Starts liquifying the active layer (inside the selection, if there is one), or carries on. */
function start(ctx: ToolContext): LiquifyObject | null {
  const was = liquifyOf(ctx);
  if (was) return was;
  ctx.commitLive();
  if (!ctx.canPaint()) return null;
  const layer = ctx.doc.activeRaster;
  if (!layer) return null;
  const obj = new LiquifyObject(layer.surface, ctx.doc.selection?.maskView() ?? null);
  ctx.setLive(obj);
  return obj;
}

interface Stroke {
  obj: LiquifyObject;
  /** Where the last step was. */
  last: Point;
  pressure: number;
  reverse: boolean;
  timer: number | null;
}

let stroke: Stroke | null = null;

function options(ctx: ToolContext): { mode: LiquifyMode; size: number; strength: number; pressure: boolean } {
  const o = ctx.options('liquify');
  const mode = (LIQUIFY_MODES as readonly string[]).includes(String(o.mode)) ? (o.mode as LiquifyMode) : 'push';
  return { mode, size: Number(o.size ?? 100), strength: Number(o.strength ?? 50) / 100, pressure: o.pressure !== false };
}

function pressureOf(e: ToolPointerEvent, use: boolean): number {
  return use && e.pointerType === 'pen' ? Math.max(0.05, e.pressure) : 1;
}

/** Steps from the last one towards p, a spacing apart; the pixels change at once. */
function stepTo(ctx: ToolContext, s: Stroke, p: Point): void {
  const o = options(ctx);
  const gap = Math.max(1, o.size * SPACING);
  const dist = Math.hypot(p.x - s.last.x, p.y - s.last.y);
  const n = Math.floor(dist / gap);
  for (let k = 1; k <= n; k++) {
    const at = { x: s.last.x + ((p.x - s.last.x) * gap) / dist, y: s.last.y + ((p.y - s.last.y) * gap) / dist };
    s.obj.step({ mode: o.mode, at, size: o.size, strength: o.strength * s.pressure, moved: { x: at.x - s.last.x, y: at.y - s.last.y }, reverse: s.reverse });
    s.last = at;
  }
  ctx.syncActiveLayer(s.obj.flush());
}

/** Twirl, Pinch, Bloat and Restore work where the pointer is, also while it's held still. */
function holdStep(ctx: ToolContext, s: Stroke): void {
  const o = options(ctx);
  if (o.mode === 'push') return;
  s.obj.step({ mode: o.mode, at: s.last, size: o.size, strength: o.strength * s.pressure, reverse: s.reverse });
  ctx.syncActiveLayer(s.obj.flush());
}

function stop(): void {
  if (stroke?.timer != null) window.clearInterval(stroke.timer);
  if (stroke) stroke.timer = null;
}

/**
 * Liquify (Retouch → Liquify, Ctrl+Shift+W): picking it starts liquifying the active layer, and
 * strokes push, twirl, pinch, bloat or restore its pixels until Apply (Enter) or Cancel (Esc).
 */
export default registerTool({
  id: 'liquify',
  labelKey: 'tool.liquify',
  hintKey: 'tool.liquify.hint',
  icon: 'liquify',
  shortcut: 'Ctrl+Shift+W',
  group: 'retouch',
  order: 60,
  paints: true,
  // It works inside a selection, so picking it after selecting keeps the selection.
  keepsSelection: true,
  options: [
    {
      key: 'mode',
      type: 'segmented',
      labelKey: 'opt.liquifyMode',
      default: 'push',
      iconsOnly: true,
      choices: [
        { value: 'push', labelKey: 'opt.liquifyMode.push', icon: 'lq-push' },
        { value: 'twirl', labelKey: 'opt.liquifyMode.twirl', icon: 'lq-twirl' },
        { value: 'pinch', labelKey: 'opt.liquifyMode.pinch', icon: 'lq-pinch' },
        { value: 'bloat', labelKey: 'opt.liquifyMode.bloat', icon: 'lq-bloat' },
        { value: 'restore', labelKey: 'opt.liquifyMode.restore', icon: 'lq-restore' },
      ],
    },
    { key: 'size', type: 'slider', labelKey: 'opt.size', min: 4, max: 1000, step: 1, unit: 'px', default: 100, presets: [50, 100, 200, 400], log: true },
    { key: 'strength', type: 'slider', labelKey: 'opt.strength', min: 1, max: 100, step: 1, unit: '%', default: 50 },
    { key: 'pressure', advanced: true, type: 'toggle', labelKey: 'opt.pressureStrength', default: true },
  ],
  cursor: () => 'none',

  activate(ctx) {
    start(ctx);
  },

  deactivate() {
    stop();
    stroke = null;
  },

  pointerDown(ctx, e) {
    if (e.button !== 0) return;
    const obj = start(ctx);
    if (!obj) return;
    const o = options(ctx);
    obj.beginStroke();
    stroke = { obj, last: { x: e.x, y: e.y }, pressure: pressureOf(e, o.pressure), reverse: e.alt, timer: null };
    const s = stroke;
    holdStep(ctx, s);
    if (o.mode !== 'push') s.timer = window.setInterval(() => (stroke === s ? holdStep(ctx, s) : undefined), HOLD_MS);
  },

  pointerMove(ctx, e) {
    const s = stroke;
    if (!s) return;
    s.pressure = pressureOf(e, options(ctx).pressure);
    s.reverse = e.alt;
    stepTo(ctx, s, { x: e.x, y: e.y });
    ctx.invalidateOverlay();
  },

  pointerUp(ctx) {
    const s = stroke;
    stop();
    stroke = null;
    if (!s) return;
    s.obj.endStroke();
    ctx.syncActiveLayer(s.obj.flush());
    ctx.invalidateOverlay();
  },

  hover(ctx) {
    ctx.invalidateOverlay();
  },

  keyDown(ctx, e) {
    if (!liquifyOf(ctx)) return false;
    if (e.key === 'Enter') {
      ctx.commitLive();
      return true;
    }
    if (e.key === 'Escape') {
      ctx.cancelLive();
      return true;
    }
    return false;
  },

  drawOverlay(ctx, ov, hover) {
    if (!hover) return;
    ov.brushCursor(ov.toScreen(hover), (options(ctx).size / 2) * ctx.view.zoom);
  },
});
