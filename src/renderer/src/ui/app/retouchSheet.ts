import { defaultOptions, type ToolPointerEvent } from '@engine/tools/Tool';
import { toolRegistry } from '@engine/tools/ToolRegistry';
import { engine } from '../state/engine';

/** The retouch tools on the sheet: a row each, the tool and the options it differs from its defaults by. */
export const RETOUCH_ROWS: { id: string; tool: string; options: Record<string, unknown> }[] = [
  { id: 'smudge', tool: 'smudge', options: {} },
  { id: 'blur', tool: 'blur', options: {} },
  { id: 'sharpen', tool: 'sharpen', options: {} },
  { id: 'dodge', tool: 'dodgeBurn', options: { mode: 'dodge' } },
  { id: 'burn', tool: 'dodgeBurn', options: { mode: 'burn' } },
  { id: 'saturate', tool: 'sponge', options: { mode: 'saturate' } },
  { id: 'desaturate', tool: 'sponge', options: { mode: 'desaturate' } },
  { id: 'liquify-push', tool: 'liquify', options: { mode: 'push' } },
  { id: 'liquify-twirl', tool: 'liquify', options: { mode: 'twirl' } },
];

/** Brush sizes, a column each. */
export const RETOUCH_SIZES = [12, 40, 120];

const STRIPES: [number, number, number][] = [
  [220, 40, 40],
  [240, 200, 40],
  [40, 170, 70],
  [40, 190, 220],
  [40, 70, 210],
  [200, 50, 190],
  [250, 250, 250],
  [20, 20, 20],
];

/**
 * A cell's picture: colour stripes over the top half, a grey ramp (black to white) over the
 * bottom half, and a thin dark line across each half. The stroke runs along the middle, so it
 * crosses stripes, the ramp and the edge between them.
 */
function cellPattern(w: number, h: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  const sw = w / STRIPES.length;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let c: [number, number, number];
      if (y === Math.round(h / 4) || y === Math.round(h / 4) + 1 || y === Math.round((3 * h) / 4) || y === Math.round((3 * h) / 4) + 1) c = [15, 15, 25];
      else if (y < h / 2) c = STRIPES[Math.min(STRIPES.length - 1, Math.floor(x / sw))];
      else {
        const v = Math.round((x / (w - 1)) * 255);
        c = [v, v, v];
      }
      data[i] = c[0];
      data[i + 1] = c[1];
      data[i + 2] = c[2];
      data[i + 3] = 255;
    }
  }
  return data;
}

/**
 * Every retouch tool's stroke across the same picture at each size (golden-image tests). The
 * strokes go through the tools themselves, as a mouse would drag them, on a new picture.
 */
export async function retouchSheet(cellW: number, cellH: number): Promise<{ ids: string[]; w: number; h: number; png: number[] }> {
  const cols = RETOUCH_SIZES.length;
  const w = cols * cellW;
  const h = RETOUCH_ROWS.length * cellH;
  engine.newDocument(w, h, { r: 255, g: 255, b: 255, a: 255 });
  const layer = engine.doc.activeRaster!;
  const pattern = cellPattern(cellW, cellH);
  const ids: string[] = [];
  let t = 1000;
  RETOUCH_ROWS.forEach((row, r) => {
    const tool = toolRegistry.get(row.tool)!;
    engine.setTool(row.tool);
    RETOUCH_SIZES.forEach((size, c) => {
      const ox = c * cellW;
      const oy = r * cellH;
      // Liquify works on the layer as it was when it started: a session for each cell, started by the stroke.
      engine.cancelLive();
      layer.surface.writeRect({ x: ox, y: oy, w: cellW, h: cellH }, { data: pattern, stride: cellW, ox, oy });
      engine.setToolOptions(row.tool, { ...defaultOptions(tool), size, ...row.options });
      const ev = (x: number, y: number): ToolPointerEvent => {
        t += 8;
        return { x, y, sx: x, sy: y, pressure: 1, tiltX: 0, tiltY: 0, pointerType: 'mouse', button: 0, shift: false, alt: false, ctrl: false, eraser: false, detail: 1, timeStamp: t };
      };
      const x0 = ox + 14;
      const x1 = ox + cellW - 14;
      const yAt = (x: number) => oy + cellH / 2 + Math.sin(((x - x0) / (x1 - x0)) * Math.PI * 2) * cellH * 0.1;
      tool.pointerDown(engine, ev(x0, yAt(x0)));
      for (let x = x0 + 3; x <= x1; x += 3) tool.pointerMove(engine, ev(x, yAt(x)));
      tool.pointerUp(engine, ev(x1, yAt(x1)));
      // Liquify's stroke shows until it's applied.
      engine.commitLive();
      ids.push(`${row.id}-${size}`);
    });
  });
  engine.layerChanged(layer, null);
  const data = layer.surface.readRect({ x: 0, y: 0, w, h });
  const png = await engine.codecs.encode('png', w, h, data, 100, 96);
  return { ids, w, h, png: Array.from(png) };
}
