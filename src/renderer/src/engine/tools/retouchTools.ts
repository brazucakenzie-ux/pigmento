import type { I18nKey } from '../../i18n';
import type { DabOp } from '../brush/retouch';
import { FilterStroke, type RetouchFilter } from '../brush/retouchStroke';
import { brushOf, BRUSH_OPTION, createBrushTool, drawBrushCursor, SMOOTHING_OPTION, type BrushToolConfig, type DirectPaint } from './brushTool';
import type { OptionSpec, Tool, ToolContext } from './Tool';

/** A strength slider (0–100 %) for retouching tools. */
export const STRENGTH = (def: number, labelKey: I18nKey = 'opt.strength'): OptionSpec => ({ key: 'strength', type: 'slider', labelKey, min: 1, max: 100, step: 1, unit: '%', default: def });

/** Read the picture as seen and write to the active layer (so retouching can go on a layer of its own). */
export const SAMPLE_ALL: OptionSpec = { key: 'sampleAll', type: 'toggle', labelKey: 'opt.sampleAll', default: false };

const SIZE: OptionSpec = { key: 'size', type: 'slider', labelKey: 'opt.size', min: 1, max: 400, step: 1, unit: 'px', default: 30, presets: [10, 30, 60, 120], log: true };
// Pressure works through the brush's own dynamics (the soft brush: how fast the effect builds up).
const PRESSURE: OptionSpec = { key: 'pressure', advanced: true, type: 'toggle', labelKey: 'opt.usePressure', default: true };

interface RetouchConfig {
  id: string;
  labelKey: I18nKey;
  hintKey: I18nKey;
  icon: string;
  shortcut: string;
  order: number;
  historyLabel: I18nKey;
  defaultBrush?: string;
  /** Options between the size and the stabiliser. */
  options: OptionSpec[];
  /** The pixel operation for one stroke copy, from the tool's options. */
  op?: (ctx: ToolContext, o: Record<string, unknown>, s: Parameters<DirectPaint['begin']>[1]) => DabOp | null;
  /**
   * Or the changed copy the tool paints towards, from its options and the brush's size: the
   * stroke builds up like paint, as far as the strength option says (see FilterStroke).
   */
  filter?: (o: Record<string, unknown>, size: number) => RetouchFilter;
  altClick?: BrushToolConfig['altClick'];
  overlay?: BrushToolConfig['overlay'];
}

/**
 * A stroke towards a changed copy, shared by every symmetry copy of the stroke (so where copies
 * overlap they don't add up). Sample all layers reads the picture as seen, except on a piece.
 */
function filterOp(filter: NonNullable<RetouchConfig['filter']>): RetouchConfig['op'] {
  let stroke: FilterStroke | null = null;
  return (ctx, o, s) => {
    if (s.copy === 0 || !stroke) {
      stroke = new FilterStroke({
        surface: s.layer.surface,
        filter: filter(o, s.size),
        shape: s.shape,
        clip: s.clip,
        strength: Math.min(1, Math.max(0, Number(o.strength ?? 50) / 100)),
        spacing: s.spacing,
        seen: o.sampleAll === true && !s.piece ? (r) => ctx.sampleArea(r) : null,
      });
    }
    return stroke.op;
  };
}

/**
 * Smudge, Blur, Sharpen, Clone Stamp, Dodge/Burn and Sponge: brush tools (any brush, its
 * dynamics, symmetry and stabiliser) whose dabs change the layer's pixels directly.
 */
export function createRetouchTool(cfg: RetouchConfig): Tool {
  const fallback = cfg.defaultBrush ?? 'round-soft';
  const op = cfg.filter ? filterOp(cfg.filter) : cfg.op;
  if (!op) throw new Error(`Retouch tool ${cfg.id} needs an op or a filter`);
  return createBrushTool({
    id: cfg.id,
    labelKey: cfg.labelKey,
    hintKey: cfg.hintKey,
    icon: cfg.icon,
    shortcut: cfg.shortcut,
    group: 'retouch',
    order: cfg.order,
    historyLabel: cfg.historyLabel,
    op: 'over',
    options: [BRUSH_OPTION(fallback), SIZE, ...cfg.options, SMOOTHING_OPTION, PRESSURE],
    cursor: () => 'none',
    brush: (ctx) => {
      const o = ctx.options(cfg.id);
      return { settings: brushOf(o, fallback).settings, size: Number(o.size ?? 30), opacity: 1, pressure: o.pressure !== false, smoothing: Number(o.smoothing ?? 0) / 100 };
    },
    direct: { begin: (ctx, s) => op(ctx, ctx.options(cfg.id), s) },
    altClick: cfg.altClick,
    overlay: (ctx, ov, hover) => {
      const o = ctx.options(cfg.id);
      const size = Number(o.size ?? 30);
      // On a piece the circle follows its transform; on a layer it's the plain circle.
      if (ctx.anim.paintTarget) drawBrushCursor(ctx, ov, hover, { ...brushOf(o, fallback).settings, roundness: 1, angle: 0 }, size);
      else ov.brushCursor(ov.toScreen(hover), (size / 2) * ctx.view.zoom);
      cfg.overlay?.(ctx, ov, hover);
    },
  });
}
