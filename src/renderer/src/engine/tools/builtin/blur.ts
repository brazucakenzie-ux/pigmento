import { blurFilter } from '../../brush/retouchFilters';
import { createRetouchTool, SAMPLE_ALL, STRENGTH } from '../retouchTools';
import { registerTool } from '../ToolRegistry';

export default registerTool(
  createRetouchTool({
    id: 'blur',
    labelKey: 'tool.blur',
    hintKey: 'tool.blur.hint',
    icon: 'blur',
    shortcut: 'K',
    order: 20,
    historyLabel: 'history.blurBrush',
    options: [STRENGTH(50), SAMPLE_ALL],
    filter: (_o, size) => blurFilter(size),
  }),
);
