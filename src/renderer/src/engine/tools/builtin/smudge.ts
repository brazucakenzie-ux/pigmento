import { smudgeOp } from '../../brush/retouch';
import { createRetouchTool, SAMPLE_ALL, STRENGTH } from '../retouchTools';
import { registerTool } from '../ToolRegistry';

/** Smudge: drags colours along like a finger in wet paint; Strength is how far. */
export default registerTool(
  createRetouchTool({
    id: 'smudge',
    labelKey: 'tool.smudge',
    hintKey: 'tool.smudge.hint',
    icon: 'smudge',
    shortcut: 'K',
    order: 10,
    historyLabel: 'history.smudge',
    options: [
      STRENGTH(60),
      // Finger painting: each stroke starts with colour 1 on the brush, then smears it.
      { key: 'finger', type: 'toggle', labelKey: 'opt.fingerPainting', default: false },
      SAMPLE_ALL,
    ],
    op: (ctx, o, s) =>
      smudgeOp(s.layer.surface, s.shape, s.clip, Number(o.strength ?? 60) / 100, {
        finger: o.finger === true ? ctx.primary : null,
        seen: o.sampleAll === true && !s.piece ? (r) => ctx.sampleArea(r) : null,
      }),
  }),
);
