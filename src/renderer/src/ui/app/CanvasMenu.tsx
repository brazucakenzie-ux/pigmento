import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { Menu, MenuSeparator, SubMenu } from '../components/Menu';
import { engine } from '../state/engine';
import { ActionMenuItem } from './ActionMenuItem';

/**
 * The picture's right-click menu, as in Paint: what can be done with a selection, opened at the
 * pointer by a right-click with a selection tool (or at the selection by the menu key or
 * Shift+F10). Commands that need a selection are greyed out without one.
 */
export function CanvasMenu() {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  /** Where focus was when the menu opened (the picture), to go back to when it closes. */
  const back = useRef<HTMLElement | null>(null);

  useEffect(
    () =>
      engine.on('contextMenu', (p) => {
        back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setAt({ x: p.x, y: p.y });
      }),
    [],
  );

  const close = useCallback(() => {
    setAt(null);
    // Back to the picture, unless the command moved focus on (a dialog it opened).
    requestAnimationFrame(() => {
      const focus = document.activeElement;
      if (focus === null || focus === document.body) back.current?.focus({ preventScroll: true });
    });
  }, []);

  if (!at) return null;
  return (
    <Menu at={at} open onClose={close} label={t('menu.picture')}>
      <ActionMenuItem id="cut" close={close} />
      <ActionMenuItem id="copy" close={close} />
      <ActionMenuItem id="paste" close={close} />
      <MenuSeparator />
      <ActionMenuItem id="copyImage" close={close} />
      <ActionMenuItem id="crop" close={close} />
      <ActionMenuItem id="selectAll" close={close} />
      <ActionMenuItem id="invertSelection" close={close} />
      <ActionMenuItem id="deselect" close={close} />
      <ActionMenuItem id="delete" close={close} />
      <MenuSeparator />
      <SubMenu label={t('action.rotate')} icon="rotate-cw">
        {(closeAll) => (
          <>
            <ActionMenuItem id="rotateCw" close={closeAll} />
            <ActionMenuItem id="rotateCcw" close={closeAll} />
            <ActionMenuItem id="rotate180" close={closeAll} />
            <ActionMenuItem id="rotateFree" close={closeAll} />
            <ActionMenuItem id="freeTransform" close={closeAll} />
          </>
        )}
      </SubMenu>
      <SubMenu label={t('action.flip')} icon="flip-h">
        {(closeAll) => (
          <>
            <ActionMenuItem id="flipH" close={closeAll} />
            <ActionMenuItem id="flipV" close={closeAll} />
          </>
        )}
      </SubMenu>
      <ActionMenuItem id="resize" close={close} label={t('action.resize')} />
      <ActionMenuItem id="invertColors" close={close} />
    </Menu>
  );
}
