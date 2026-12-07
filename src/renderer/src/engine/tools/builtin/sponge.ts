import { spongeFilter } from '../../brush/retouchFilters';
import { createRetouchTool, SAMPLE_ALL, STRENGTH } from '../retouchTools';
import { registerTool } from '../ToolRegistry';

/** Sponge: richer or greyer colours where you paint, keeping hue and lightness. */
export default registerTool(
  createRetouchTool({
    id: 'sponge',
    labelKey: 'tool.sponge',
    hintKey: 'tool.sponge.hint',
    icon: 'sponge',
    shortcut: 'H',
    order: 55,
    historyLabel: 'history.sponge',
    options: [
      {
        key: 'mode',
        type: 'segmented',
        labelKey: 'opt.spongeMode',
        default: 'saturate',
        choices: [
          { value: 'saturate', labelKey: 'opt.spongeMode.saturate' },
          { value: 'desaturate', labelKey: 'opt.spongeMode.desaturate' },
        ],
      },
      STRENGTH(50),
      SAMPLE_ALL,
    ],
    filter: (o) => spongeFilter(o.mode === 'desaturate' ? 'desaturate' : 'saturate'),
  }),
);
