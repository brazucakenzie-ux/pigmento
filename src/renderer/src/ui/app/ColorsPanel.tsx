import { useCallback, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { parseHex, toCss } from '@engine/core/color';
import { t } from '../../i18n';
import { Icon } from '../icons/Icon';
import { Menu, MenuItem, MenuSeparator } from '../components/Menu';
import { engine } from '../state/engine';
import { openDialog, updateSettings, useUi } from '../state/store';
import { activePalette, addCustomColor, changeColors, exportPaletteFile, importPaletteFile, paletteName, resetPalette, useForTopRows } from '../services/palette';
import { activeIndex, inUse, moveColor, removeColor, setActivePalette } from '../services/paletteOps';

/** Swatch sizes in the Colours panel (px). */
const SWATCH_PX = { small: 20, medium: 28, large: 36 } as const;

/** A swatch of the top rows or recent colours: click for colour 1, right-click (or Shift+Enter) for colour 2, as in the ribbon. */
export function PlainSwatch({ hex }: { hex: string }) {
  const c = parseHex(hex);
  if (!c) return null;
  const label = t('colors.swatch', { hex: hex.slice(0, 7).toUpperCase() });
  return (
    <button
      type="button"
      className="swatch"
      style={{ background: toCss(c) }}
      aria-label={label}
      data-tip={label}
      onClick={() => engine.setPrimary(c)}
      onContextMenu={(e) => {
        e.preventDefault();
        engine.setSecondary(c);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.shiftKey) {
          e.preventDefault();
          engine.setSecondary(c);
        }
      }}
    />
  );
}

/** The columns a grid of swatches has as laid out (for moving a swatch up or down a row). */
function columnsOf(grid: HTMLElement | null): number {
  if (!grid) return 1;
  return Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length);
}

/**
 * The colours of the palette in use (or the first `limit` of them): click for colour 1; a
 * right-click (or the menu key, Shift+F10) opens a menu with Use as colour 2, Remove and Move to
 * start; drag one to put it elsewhere. A focused swatch: Enter, Shift+Enter, Delete, and
 * Ctrl+arrow keys to move it.
 */
export function CustomColorGrid({ limit, className = 'swatch-grid', label }: { limit?: number; className?: string; label: string }) {
  const colors = useUi((s) => inUse(s.settings.colors).colors);
  const shown = limit === undefined ? colors : colors.slice(0, limit);
  const gridRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ index: number; at: { x: number; y: number } } | null>(null);
  const [drag, setDrag] = useState<{ from: number; over: number | null } | null>(null);
  /** A drag just ended: the click that follows it doesn't pick the colour. */
  const dragged = useRef(false);

  const focusAt = (index: number) =>
    requestAnimationFrame(() => {
      const items = gridRef.current?.querySelectorAll<HTMLElement>('[data-index]');
      if (!items || items.length === 0) return;
      items[Math.min(index, items.length - 1)].focus();
    });

  const change = (next: ReturnType<typeof moveColor>, focus?: number) => {
    if (changeColors(next) && focus !== undefined) focusAt(focus);
  };

  const onKey = (e: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const c = parseHex(shown[index]);
    if (!c) return;
    const s = useUi.getState().settings.colors;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) engine.setSecondary(c);
      else engine.setPrimary(c);
      return;
    }
    if (e.key === 'Delete') {
      e.preventDefault();
      change(removeColor(s, index), index);
      return;
    }
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      setMenu({ index, at: { x: r.left, y: r.bottom } });
      return;
    }
    if (e.ctrlKey) {
      const cols = columnsOf(gridRef.current);
      const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -cols : e.key === 'ArrowDown' ? cols : 0;
      if (!step) return;
      e.preventDefault();
      const to = Math.min(colors.length - 1, Math.max(0, index + step));
      change(moveColor(s, index, to), to);
    }
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>, index: number) => {
    if (e.button !== 0) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let moving = false;
    let over: number | null = null;
    const move = (ev: PointerEvent) => {
      if (!moving && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      moving = true;
      const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-index]');
      over = hit && gridRef.current?.contains(hit) ? Number(hit.dataset.index) : null;
      setDrag({ from: index, over });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrag(null);
      if (!moving) return;
      dragged.current = true;
      setTimeout(() => (dragged.current = false), 0);
      if (over !== null && over !== index) change(moveColor(useUi.getState().settings.colors, index, over), over);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const close = useCallback(() => setMenu(null), []);
  const menuColor = menu ? parseHex(shown[menu.index]) : null;

  return (
    <>
      <div ref={gridRef} className={`${className}${drag ? ' dragging' : ''}`} role="group" aria-label={label}>
        {shown.map((hex, i) => {
          const c = parseHex(hex);
          if (!c) return null;
          const tip = t('colors.customSwatch', { hex: hex.slice(0, 7).toUpperCase() });
          const target = drag && drag.over === i && drag.from !== i ? (drag.from < i ? ' drop-after' : ' drop-before') : '';
          return (
            <button
              key={hex}
              type="button"
              className={`swatch${drag?.from === i ? ' lifted' : ''}${target}`}
              style={{ background: toCss(c) }}
              data-index={i}
              aria-label={tip}
              data-tip={tip}
              onClick={() => {
                if (!dragged.current) engine.setPrimary(c);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ index: i, at: { x: e.clientX, y: e.clientY } });
              }}
              onKeyDown={(e) => onKey(e, i)}
              onPointerDown={(e) => onPointerDown(e, i)}
            />
          );
        })}
      </div>
      {menu && menuColor ? (
        <Menu at={menu.at} open onClose={close} label={t('colors.customMenu', { hex: shown[menu.index].slice(0, 7).toUpperCase() })}>
          <MenuItem label={t('colors.useSecondary')} close={close} onSelect={() => engine.setSecondary(menuColor)} />
          <MenuItem label={t('colors.moveToStart')} close={close} disabled={menu.index === 0} onSelect={() => change(moveColor(useUi.getState().settings.colors, menu.index, 0), 0)} />
          <MenuSeparator />
          <MenuItem label={t('colors.remove')} close={close} onSelect={() => change(removeColor(useUi.getState().settings.colors, menu.index), menu.index)} />
        </Menu>
      ) : null}
    </>
  );
}

/** Which palette of custom colours is in use. */
export function PaletteChooser() {
  const palettes = useUi((s) => s.settings.colors.palettes);
  const active = useUi((s) => activeIndex(s.settings.colors));
  return (
    <select className="select" aria-label={t('palette.inUse')} data-tip={t('palette.inUse')} value={active} onChange={(e) => changeColors(setActivePalette(useUi.getState().settings.colors, Number(e.target.value)))}>
      {palettes.map((p, i) => (
        <option key={i} value={i}>
          {paletteName(p, i)} ({p.colors.length})
        </option>
      ))}
    </select>
  );
}

/** + : colour 1 into the palette in use. */
export function AddColorButton() {
  const primary = useUi((s) => s.colors.primary);
  return (
    <button type="button" className="icon-btn" aria-label={t('palette.add')} data-tip={t('palette.add')} onClick={() => addCustomColor(primary)}>
      <Icon name="plus" size={16} />
    </button>
  );
}

/** … : the palette's commands, the top rows, and the panel's swatch size. */
export function PaletteMenuButton({ sizes = false }: { sizes?: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const colors = useUi((s) => s.settings.colors);
  const index = activeIndex(colors);
  const p = inUse(colors);
  const size = colors.swatchSize;
  return (
    <>
      <button ref={ref} type="button" className="icon-btn" aria-haspopup="menu" aria-expanded={open} aria-label={t('palette.menu')} data-tip={t('palette.menu')} onClick={() => setOpen((o) => !o)}>
        <Icon name="more" size={16} />
      </button>
      <Menu anchor={ref} open={open} onClose={close} label={t('palette.menu')}>
        <MenuItem label={t('palette.new')} close={close} onSelect={() => openDialog({ kind: 'paletteName', mode: 'new', index })} />
        <MenuItem label={t('palette.rename')} close={close} onSelect={() => openDialog({ kind: 'paletteName', mode: 'rename', index })} />
        <MenuItem label={t('palette.duplicate')} close={close} onSelect={() => openDialog({ kind: 'paletteName', mode: 'duplicate', index })} />
        <MenuItem label={t('palette.delete')} close={close} disabled={colors.palettes.length <= 1} onSelect={() => openDialog({ kind: 'deletePalette', index })} />
        <MenuSeparator />
        <MenuItem label={t('palette.import')} close={close} onSelect={() => void importPaletteFile()} />
        <MenuItem label={t('palette.export')} close={close} disabled={p.colors.length === 0} onSelect={() => void exportPaletteFile()} />
        <MenuSeparator />
        <MenuItem label={t('palette.useTopRows')} close={close} disabled={p.colors.length === 0} onSelect={() => useForTopRows(index)} />
        <MenuItem label={t('palette.reset')} close={close} disabled={!colors.palette} onSelect={resetPalette} />
        {sizes ? (
          <>
            <MenuSeparator />
            {(['small', 'medium', 'large'] as const).map((k) => (
              <MenuItem key={k} label={t(`palette.size.${k}`)} checked={size === k} close={close} onSelect={() => updateSettings({ colors: { ...useUi.getState().settings.colors, swatchSize: k } })} />
            ))}
          </>
        ) : null}
      </Menu>
    </>
  );
}

/** The Colours panel: the top rows, the palette in use (with its chooser, + and …) and recent colours, at the chosen size. */
export function ColorsPanel() {
  const size = useUi((s) => s.settings.colors.swatchSize);
  const recent = useUi((s) => s.settings.colors.recent);
  const custom = useUi((s) => inUse(s.settings.colors).colors);
  useUi((s) => s.settings.colors.palette);
  const top = activePalette();
  return (
    <div className="colors-panel" style={{ ['--swatch-size' as string]: `${SWATCH_PX[size]}px` }}>
      <div className="colors-panel-label">{t('palette.topRows')}</div>
      <div className="swatch-grid" role="group" aria-label={t('palette.topRows')}>
        {top.map((hex) => (
          <PlainSwatch key={hex} hex={hex} />
        ))}
      </div>
      <div className="colors-panel-label">{t('colors.custom')}</div>
      <div className="palette-bar">
        <PaletteChooser />
        <AddColorButton />
        <PaletteMenuButton sizes />
      </div>
      {custom.length === 0 ? <p className="colors-panel-empty">{t('palette.empty')}</p> : <CustomColorGrid label={t('colors.custom')} />}
      {recent.length > 0 ? (
        <>
          <div className="colors-panel-label">{t('colors.recent')}</div>
          <div className="swatch-grid" role="group" aria-label={t('colors.recent')}>
            {recent.map((hex) => (
              <PlainSwatch key={hex} hex={hex} />
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
