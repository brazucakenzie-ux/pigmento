import { sharpenFilter } from '../../brush/retouchFilters';
import { createRetouchTool, SAMPLE_ALL, STRENGTH } from '../retouchTools';
import { registerTool } from '../ToolRegistry';

export default registerTool(
  createRetouchTool({
    id: 'sharpen',
    labelKey: 'tool.sharpen',
    hintKey: 'tool.sharpen.hint',
    icon: 'sharpen',
    shortcut: 'K',
    order: 30,
    historyLabel: 'history.sharpenBrush',
    options: [
      STRENGTH(50),
      // Lightness differences smaller than this (in levels of 255) are left alone: smooth areas and noise.
      { key: 'threshold', type: 'slider', labelKey: 'opt.threshold', min: 0, max: 50, step: 1, default: 4 },
      SAMPLE_ALL,
    ],
    filter: (o, size) => sharpenFilter(size, Number(o.threshold ?? 4)),
  }),
);
