/**
 * Files that aren't documents: SVG drawings, shape packs, palettes and brush images. The main process opens and
 * saves them through its own dialogs (with these filters and size limits); the renderer only
 * ever sees the bytes of the file the user picked.
 */
export const ASSET_KINDS = {
  svg: { open: ['svg'], save: 'svg', maxBytes: 20 * 1024 * 1024, filterKey: 'filter.svg' },
  shapePack: { open: ['pigmshapes', 'json'], save: 'pigmshapes', maxBytes: 20 * 1024 * 1024, filterKey: 'filter.shapePack' },
  palette: { open: ['json', 'gpl', 'ase'], save: 'json', maxBytes: 4 * 1024 * 1024, filterKey: 'filter.palette' },
  /** A picture to draw from (decoded and size-checked in the codec worker; never saved). */
  referenceImage: { open: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'], save: 'png', maxBytes: 100 * 1024 * 1024, filterKey: 'filter.referenceImage' },
  brushPack: { open: ['pigmbrush'], save: 'pigmbrush', maxBytes: 50 * 1024 * 1024, filterKey: 'filter.brushPack' },
  /** A PNG for a brush tip or grain texture (decoded and size-checked in the codec worker). */
  brushImage: { open: ['png'], save: 'png', maxBytes: 8 * 1024 * 1024, filterKey: 'filter.brushImage' },
  /** Exported animations (only ever saved). */
  animationGif: { open: ['gif'], save: 'gif', maxBytes: 1024 * 1024 * 1024, filterKey: 'filter.animationGif' },
  animationMp4: { open: ['mp4'], save: 'mp4', maxBytes: 1024 * 1024 * 1024, filterKey: 'filter.animationMp4' },
} as const;

export type AssetKind = keyof typeof ASSET_KINDS;

export function isAssetKind(k: unknown): k is AssetKind {
  return typeof k === 'string' && Object.prototype.hasOwnProperty.call(ASSET_KINDS, k);
}

export interface OpenedAsset {
  name: string;
  bytes: Uint8Array;
}

/** A 3D model file and the files it names beside it (buffers, materials, pictures), by the names it gives them. */
export interface OpenedModel extends OpenedAsset {
  files: Record<string, Uint8Array>;
}
