import { computeGridRowLayout } from '../shared/parser.ts';
import type {
  ImportMeta,
  ImportOptions,
  ImportStats,
  PreparedGridItem,
  PreparedImagePayload,
  PreparedModule,
  PreparedVideoPayload,
  TextBlock,
} from '../shared/types.ts';

export interface RGBColor {
  r: number;
  g: number;
  b: number;
}

export interface NodeBase {
  id?: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  resize(width: number, height: number): void;
}

export interface FrameLike extends NodeBase {
  type: 'FRAME';
  layoutMode: 'NONE' | 'HORIZONTAL' | 'VERTICAL';
  primaryAxisSizingMode: 'FIXED' | 'AUTO';
  counterAxisSizingMode: 'FIXED' | 'AUTO';
  primaryAxisAlignItems: 'MIN' | 'CENTER' | 'MAX' | 'SPACE_BETWEEN';
  counterAxisAlignItems: 'MIN' | 'CENTER' | 'MAX' | 'BASELINE';
  itemSpacing: number;
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  fills: ReadonlyArray<Paint>;
  cornerRadius: number;
  clipsContent: boolean;
  children: ReadonlyArray<SceneNodeLike>;
  appendChild(child: SceneNodeLike): void;
}

export interface RectangleLike extends NodeBase {
  type: 'RECTANGLE';
  fills: ReadonlyArray<Paint>;
  cornerRadius: number;
}

export interface TextLike extends NodeBase {
  type: 'TEXT';
  fontName: FontName;
  fontSize: number;
  characters: string;
  textAlignHorizontal: 'LEFT' | 'CENTER' | 'RIGHT' | 'JUSTIFIED';
  textAutoResize: 'NONE' | 'WIDTH_AND_HEIGHT' | 'HEIGHT' | 'TRUNCATE';
  fills: ReadonlyArray<Paint>;
  setRangeHyperlink?: (start: number, end: number, value: HyperlinkTarget | null) => void;
}

export type SceneNodeLike = FrameLike | RectangleLike | TextLike;

export interface FigmaBuilderAPI {
  currentPage: {
    children: ReadonlyArray<SceneNodeLike>;
    selection: ReadonlyArray<SceneNodeLike>;
    appendChild(node: SceneNodeLike): void;
  };
  createFrame(): FrameLike;
  createRectangle(): RectangleLike;
  createText(): TextLike;
  createImage(data: Uint8Array): { hash: string };
  createVideoAsync(data: Uint8Array): Promise<{ hash: string }>;
  loadFontAsync(fontName: FontName): Promise<void>;
}

export interface ModuleBuildResult {
  counts: Partial<ImportStats>;
  warnings: string[];
}

export function hexToRgb(hex: string, fallback: RGBColor = { r: 1, g: 1, b: 1 }): RGBColor {
  if (!hex || typeof hex !== 'string') return fallback;
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return {
      r: Number.parseInt(clean[0] + clean[0], 16) / 255,
      g: Number.parseInt(clean[1] + clean[1], 16) / 255,
      b: Number.parseInt(clean[2] + clean[2], 16) / 255,
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: Number.parseInt(clean.slice(0, 2), 16) / 255,
      g: Number.parseInt(clean.slice(2, 4), 16) / 255,
      b: Number.parseInt(clean.slice(4, 6), 16) / 255,
    };
  }
  return fallback;
}

function isDarkColor(rgb: RGBColor): boolean {
  const luminance = 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
  return luminance < 0.45;
}

function formatIndex(order: number): string {
  return String(order + 1).padStart(2, '0');
}

function createSolidPaint(rgb: RGBColor, opacity = 1): SolidPaint {
  return { type: 'SOLID', color: rgb, opacity };
}

function computeDisplaySize(
  origW: number,
  origH: number,
  targetWidth: number,
  fullBleed?: boolean
): { width: number; height: number } {
  const safeW = Math.max(1, origW);
  const safeH = Math.max(1, origH);
  const ratio = safeH / safeW;
  const displayW = fullBleed || safeW > targetWidth ? targetWidth : Math.min(targetWidth, safeW);
  return {
    width: Math.max(1, Math.round(displayW)),
    height: Math.max(1, Math.round(displayW * ratio)),
  };
}

let cachedFontFamily: string | null = null;

async function ensureFont(figmaApi: FigmaBuilderAPI, bold: boolean): Promise<FontName> {
  const candidates: Array<{ family: string; style: string }> = bold
    ? [
        { family: 'Inter', style: 'Bold' },
        { family: 'Roboto', style: 'Bold' },
        { family: 'Inter', style: 'Regular' },
      ]
    : [
        { family: 'Inter', style: 'Regular' },
        { family: 'Roboto', style: 'Regular' },
      ];

  for (const font of candidates) {
    if (cachedFontFamily && font.family !== cachedFontFamily && !bold) continue;
    try {
      await figmaApi.loadFontAsync(font);
      cachedFontFamily = font.family;
      return font;
    } catch {
      // Try next fallback font
    }
  }
  const fallback: FontName = { family: 'Inter', style: 'Regular' };
  await figmaApi.loadFontAsync(fallback);
  return fallback;
}

export function createCaseStudyRootFrame(
  figmaApi: FigmaBuilderAPI,
  meta: ImportMeta,
  options: ImportOptions
): FrameLike {
  const root = figmaApi.createFrame();
  const targetWidth = Math.max(320, Math.round(options.targetWidth || meta.canvas.maxWidth || 1400));
  const spacing =
    options.moduleSpacingOverride !== null && options.moduleSpacingOverride !== undefined
      ? Math.max(0, Math.round(options.moduleSpacingOverride))
      : Math.max(0, Math.round(meta.canvas.moduleSpacing || 0));

  root.name = `Behance — ${meta.title}`;
  root.layoutMode = 'VERTICAL';
  root.primaryAxisSizingMode = 'AUTO';
  root.counterAxisSizingMode = 'FIXED';
  root.primaryAxisAlignItems = 'MIN';
  root.counterAxisAlignItems = 'CENTER';
  root.itemSpacing = spacing;
  root.paddingTop = spacing;
  root.paddingBottom = spacing;
  root.paddingLeft = 0;
  root.paddingRight = 0;
  root.clipsContent = true;
  root.fills = [createSolidPaint(hexToRgb(meta.canvas.backgroundColor))];
  root.resize(targetWidth, 100);

  let maxRight = 0;
  let hasNodes = false;
  for (const child of figmaApi.currentPage.children) {
    hasNodes = true;
    const right = child.x + child.width;
    if (right > maxRight) maxRight = right;
  }
  root.x = hasNodes ? Math.round(maxRight + 120) : 0;
  root.y = 0;

  figmaApi.currentPage.appendChild(root);
  return root;
}

async function createCaptionNode(
  figmaApi: FigmaBuilderAPI,
  text: string,
  width: number,
  darkBg: boolean
): Promise<TextLike> {
  const font = await ensureFont(figmaApi, false);
  const node = figmaApi.createText();
  node.name = 'Caption';
  node.fontName = font;
  node.fontSize = 13;
  node.characters = text;
  node.textAlignHorizontal = 'CENTER';
  node.textAutoResize = 'HEIGHT';
  node.fills = [createSolidPaint(darkBg ? { r: 0.72, g: 0.72, b: 0.76 } : { r: 0.38, g: 0.38, b: 0.42 })];
  node.resize(Math.max(120, Math.min(width, 960)), 20);
  return node;
}

function buildImageNode(
  figmaApi: FigmaBuilderAPI,
  name: string,
  asset: PreparedImagePayload,
  displayW: number,
  displayH: number
): SceneNodeLike {
  if (asset.kind === 'sliced-image') {
    const wrapper = figmaApi.createFrame();
    wrapper.name = `${name} (Sliced ×${asset.slices.length})`;
    wrapper.layoutMode = 'VERTICAL';
    wrapper.primaryAxisSizingMode = 'AUTO';
    wrapper.counterAxisSizingMode = 'FIXED';
    wrapper.itemSpacing = 0;
    wrapper.paddingTop = 0;
    wrapper.paddingRight = 0;
    wrapper.paddingBottom = 0;
    wrapper.paddingLeft = 0;
    wrapper.fills = [];
    wrapper.resize(displayW, displayH);

    const scaleY = displayH / Math.max(1, asset.totalHeight);
    for (let i = 0; i < asset.slices.length; i++) {
      const slice = asset.slices[i];
      const img = figmaApi.createImage(slice.bytes);
      const rect = figmaApi.createRectangle();
      rect.name = `${name} · Slice ${i + 1}`;
      rect.resize(displayW, Math.max(1, Math.round(slice.height * scaleY)));
      rect.fills = [{ type: 'IMAGE', imageHash: img.hash, scaleMode: 'FILL' }];
      wrapper.appendChild(rect);
    }
    return wrapper;
  }

  // Both 'image' and 'gif' use raw bytes via createImage so GIF animation is preserved!
  const img = figmaApi.createImage(asset.bytes);
  const rect = figmaApi.createRectangle();
  rect.name = name;
  rect.resize(displayW, displayH);
  rect.fills = [{ type: 'IMAGE', imageHash: img.hash, scaleMode: 'FILL' }];
  return rect;
}

async function buildPlaceholderBox(
  figmaApi: FigmaBuilderAPI,
  name: string,
  width: number,
  height: number,
  badgeText: string,
  subText: string,
  linkUrl?: string,
  posterBytes?: Uint8Array
): Promise<FrameLike> {
  const frame = figmaApi.createFrame();
  frame.name = name;
  frame.layoutMode = 'VERTICAL';
  frame.primaryAxisSizingMode = 'FIXED';
  frame.counterAxisSizingMode = 'FIXED';
  frame.primaryAxisAlignItems = 'CENTER';
  frame.counterAxisAlignItems = 'CENTER';
  frame.itemSpacing = 12;
  frame.paddingTop = 24;
  frame.paddingBottom = 24;
  frame.paddingLeft = 24;
  frame.paddingRight = 24;
  frame.clipsContent = true;
  frame.cornerRadius = 8;
  frame.resize(width, height);

  if (posterBytes && posterBytes.byteLength > 0) {
    const img = figmaApi.createImage(posterBytes);
    frame.fills = [
      { type: 'IMAGE', imageHash: img.hash, scaleMode: 'FILL' },
      createSolidPaint({ r: 0.05, g: 0.05, b: 0.07 }, 0.42),
    ];
  } else {
    frame.fills = [createSolidPaint({ r: 0.08, g: 0.08, b: 0.1 })];
  }

  const boldFont = await ensureFont(figmaApi, true);
  const regularFont = await ensureFont(figmaApi, false);

  const badge = figmaApi.createText();
  badge.name = 'Play Badge';
  badge.fontName = boldFont;
  badge.fontSize = Math.max(14, Math.min(28, Math.round(width / 32)));
  badge.characters = badgeText;
  badge.textAlignHorizontal = 'CENTER';
  badge.textAutoResize = 'WIDTH_AND_HEIGHT';
  badge.fills = [createSolidPaint({ r: 1, g: 1, b: 1 })];
  frame.appendChild(badge);

  const sub = figmaApi.createText();
  sub.name = 'Metadata Link';
  sub.fontName = regularFont;
  sub.fontSize = Math.max(12, Math.min(16, Math.round(width / 64)));
  sub.characters = subText;
  sub.textAlignHorizontal = 'CENTER';
  sub.textAutoResize = 'HEIGHT';
  sub.fills = [createSolidPaint({ r: 0.88, g: 0.9, b: 0.96 })];
  sub.resize(Math.max(120, Math.min(width - 48, 720)), 22);
  if (linkUrl && typeof sub.setRangeHyperlink === 'function') {
    try {
      sub.setRangeHyperlink(0, sub.characters.length, { type: 'URL', value: linkUrl });
    } catch {
      // Ignore if hyperlink API unsupported in mock/version
    }
  }
  frame.appendChild(sub);

  return frame;
}

async function buildVideoNode(
  figmaApi: FigmaBuilderAPI,
  name: string,
  asset: PreparedVideoPayload,
  displayW: number,
  displayH: number
): Promise<{ node: SceneNodeLike; nativeVideo: boolean; warning?: string }> {
  if (asset.videoBytes && asset.videoBytes.byteLength > 0) {
    try {
      const video = await figmaApi.createVideoAsync(asset.videoBytes);
      const rect = figmaApi.createRectangle();
      rect.name = name;
      rect.resize(displayW, displayH);
      rect.fills = [{ type: 'VIDEO', videoHash: video.hash, scaleMode: 'FILL' }];
      return { node: rect, nativeVideo: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const linkUrl = asset.embedUrl ?? asset.sourceUrl;
      const fallback = await buildPlaceholderBox(
        figmaApi,
        `${name} (Poster Fallback)`,
        displayW,
        displayH,
        `▶  ${asset.provider ?? 'Video'}`,
        linkUrl ? `Open video · ${linkUrl}` : 'Native video upload blocked (paid Figma team required)',
        linkUrl,
        asset.posterBytes
      );
      return {
        node: fallback,
        nativeVideo: false,
        warning: `${name}: could not upload native video (${msg}). Placed poster frame fallback.`,
      };
    }
  }

  const linkUrl = asset.embedUrl ?? asset.sourceUrl;
  const fallback = await buildPlaceholderBox(
    figmaApi,
    `${name} (Poster)`,
    displayW,
    displayH,
    `▶  ${asset.provider ?? 'Video'}`,
    linkUrl ? `Open video · ${linkUrl}` : (asset.errorNote ?? 'Video stream unavailable'),
    linkUrl,
    asset.posterBytes
  );
  return {
    node: fallback,
    nativeVideo: false,
    warning: `${name}: ${asset.errorNote ?? 'placed poster placeholder'}.`,
  };
}

async function buildTextFrame(
  figmaApi: FigmaBuilderAPI,
  name: string,
  blocks: TextBlock[],
  maxWidth: number,
  darkBg: boolean
): Promise<FrameLike> {
  const frame = figmaApi.createFrame();
  frame.name = name;
  frame.layoutMode = 'VERTICAL';
  frame.primaryAxisSizingMode = 'AUTO';
  frame.counterAxisSizingMode = 'FIXED';
  frame.itemSpacing = 14;
  frame.paddingTop = 28;
  frame.paddingBottom = 28;
  frame.paddingLeft = 40;
  frame.paddingRight = 40;
  frame.fills = [];
  const innerWidth = Math.min(maxWidth, 1080);
  frame.resize(innerWidth, 40);

  for (const block of blocks) {
    const isBold = Boolean(block.bold || block.role === 'heading' || block.role === 'subheading');
    const font = await ensureFont(figmaApi, isBold);
    const node = figmaApi.createText();
    node.name = block.role === 'heading' ? 'Heading' : block.role === 'subheading' ? 'Subheading' : 'Body';
    node.fontName = font;
    node.fontSize =
      block.fontSize ??
      (block.role === 'heading'
        ? 36
        : block.role === 'subheading'
          ? 24
          : block.role === 'caption'
            ? 13
            : 16);
    node.characters = block.text;
    node.textAlignHorizontal = block.align;
    node.textAutoResize = 'HEIGHT';

    const defaultRgb = darkBg ? { r: 0.94, g: 0.94, b: 0.96 } : { r: 0.1, g: 0.1, b: 0.12 };
    const colorRgb = block.color ? hexToRgb(block.color, defaultRgb) : defaultRgb;
    node.fills = [createSolidPaint(colorRgb)];
    node.resize(Math.max(120, innerWidth - 80), 24);
    frame.appendChild(node);
  }

  return frame;
}

async function appendGridItem(
  figmaApi: FigmaBuilderAPI,
  rowFrame: FrameLike,
  item: PreparedGridItem,
  cellW: number,
  cellH: number,
  label: string,
  counts: Partial<ImportStats>,
  warnings: string[]
): Promise<void> {
  if (item.type === 'video') {
    const res = await buildVideoNode(figmaApi, label, item.asset, cellW, cellH);
    rowFrame.appendChild(res.node);
    if (res.nativeVideo) counts.videos = (counts.videos ?? 0) + 1;
    else counts.videoFallbacks = (counts.videoFallbacks ?? 0) + 1;
    if (res.warning) warnings.push(res.warning);
    return;
  }

  if (item.asset) {
    const node = buildImageNode(figmaApi, label, item.asset, cellW, cellH);
    rowFrame.appendChild(node);
    if (item.type === 'gif') counts.gifs = (counts.gifs ?? 0) + 1;
    else counts.images = (counts.images ?? 0) + 1;
  } else {
    const placeholder = await buildPlaceholderBox(
      figmaApi,
      `${label} (Missing)`,
      cellW,
      cellH,
      'Image unavailable',
      item.errorNote ?? 'Could not fetch asset'
    );
    rowFrame.appendChild(placeholder);
    counts.skipped = (counts.skipped ?? 0) + 1;
    if (item.errorNote) warnings.push(`${label}: ${item.errorNote}`);
  }
}

export async function appendPreparedModule(
  figmaApi: FigmaBuilderAPI,
  rootFrame: FrameLike,
  mod: PreparedModule,
  options: ImportOptions,
  canvasBgHex = '#FFFFFF'
): Promise<ModuleBuildResult> {
  const counts: Partial<ImportStats> = {};
  const warnings: string[] = [];
  const targetWidth = Math.max(320, Math.round(options.targetWidth || rootFrame.width || 1400));
  const darkBg = isDarkColor(hexToRgb(canvasBgHex));
  const prefix = formatIndex(mod.order);

  if (mod.type === 'image' || mod.type === 'gif') {
    const isGif = mod.type === 'gif';
    const label = `${prefix} · ${isGif ? 'GIF' : 'Image'}`;
    if (mod.asset) {
      const origW = mod.asset.kind === 'sliced-image' ? mod.asset.totalWidth : mod.asset.width;
      const origH = mod.asset.kind === 'sliced-image' ? mod.asset.totalHeight : mod.asset.height;
      const { width, height } = computeDisplaySize(origW, origH, targetWidth, mod.fullBleed);
      const node = buildImageNode(figmaApi, label, mod.asset, width, height);
      rootFrame.appendChild(node);
      if (isGif) counts.gifs = 1;
      else counts.images = 1;
      if (mod.caption) {
        rootFrame.appendChild(await createCaptionNode(figmaApi, mod.caption, width, darkBg));
      }
    } else {
      const { width, height } = computeDisplaySize(
        mod.fallbackWidth,
        mod.fallbackHeight,
        targetWidth,
        mod.fullBleed
      );
      const placeholder = await buildPlaceholderBox(
        figmaApi,
        `${label} (Missing)`,
        width,
        height,
        isGif ? 'GIF unavailable' : 'Image unavailable',
        mod.errorNote ?? 'Failed to fetch asset'
      );
      rootFrame.appendChild(placeholder);
      counts.skipped = 1;
      if (mod.errorNote) warnings.push(`${label}: ${mod.errorNote}`);
    }
    return { counts, warnings };
  }

  if (mod.type === 'video') {
    const label = `${prefix} · Video`;
    const { width, height } = computeDisplaySize(
      mod.asset.width,
      mod.asset.height,
      targetWidth,
      mod.fullBleed
    );
    const res = await buildVideoNode(figmaApi, label, mod.asset, width, height);
    rootFrame.appendChild(res.node);
    if (res.nativeVideo) counts.videos = 1;
    else counts.videoFallbacks = 1;
    if (res.warning) warnings.push(res.warning);
    if (mod.caption) {
      rootFrame.appendChild(await createCaptionNode(figmaApi, mod.caption, width, darkBg));
    }
    return { counts, warnings };
  }

  if (mod.type === 'grid') {
    const gridFrame = figmaApi.createFrame();
    gridFrame.name = `${prefix} · Photo Grid`;
    gridFrame.layoutMode = 'VERTICAL';
    gridFrame.primaryAxisSizingMode = 'AUTO';
    gridFrame.counterAxisSizingMode = 'FIXED';
    gridFrame.itemSpacing = mod.gutter;
    gridFrame.paddingTop = 0;
    gridFrame.paddingRight = 0;
    gridFrame.paddingBottom = 0;
    gridFrame.paddingLeft = 0;
    gridFrame.fills = [];
    gridFrame.resize(targetWidth, 100);

    for (let r = 0; r < mod.rows.length; r++) {
      const row = mod.rows[r];
      const layouts = computeGridRowLayout(
        row.items.map((it) => ({ width: it.width, height: it.height })),
        targetWidth,
        mod.gutter
      );

      const rowFrame = figmaApi.createFrame();
      rowFrame.name = `Row ${r + 1}`;
      rowFrame.layoutMode = 'HORIZONTAL';
      rowFrame.primaryAxisSizingMode = 'FIXED';
      rowFrame.counterAxisSizingMode = 'AUTO';
      rowFrame.itemSpacing = mod.gutter;
      rowFrame.paddingTop = 0;
      rowFrame.paddingRight = 0;
      rowFrame.paddingBottom = 0;
      rowFrame.paddingLeft = 0;
      rowFrame.fills = [];
      rowFrame.resize(targetWidth, layouts[0]?.height ?? 100);

      for (let c = 0; c < row.items.length; c++) {
        const item = row.items[c];
        const cell = layouts[c];
        const itemLabel = `R${r + 1}C${c + 1} · ${item.type === 'gif' ? 'GIF' : item.type === 'video' ? 'Video' : 'Image'}`;
        await appendGridItem(figmaApi, rowFrame, item, cell.width, cell.height, itemLabel, counts, warnings);
      }

      gridFrame.appendChild(rowFrame);
    }

    rootFrame.appendChild(gridFrame);
    counts.grids = 1;
    if (mod.caption) {
      rootFrame.appendChild(await createCaptionNode(figmaApi, mod.caption, targetWidth, darkBg));
    }
    return { counts, warnings };
  }

  if (mod.type === 'text') {
    const textFrame = await buildTextFrame(figmaApi, `${prefix} · Text`, mod.blocks, targetWidth, darkBg);
    rootFrame.appendChild(textFrame);
    counts.textBlocks = mod.blocks.length;
    return { counts, warnings };
  }

  if (mod.type === 'embed') {
    const { width, height } = computeDisplaySize(mod.width, mod.height, targetWidth, mod.fullBleed);
    const embedNode = await buildPlaceholderBox(
      figmaApi,
      `${prefix} · Embed (${mod.provider})`,
      width,
      height,
      `↗  ${mod.provider} Embed`,
      mod.embedUrl,
      mod.embedUrl,
      mod.posterBytes
    );
    rootFrame.appendChild(embedNode);
    counts.embeds = 1;
    return { counts, warnings };
  }

  if (mod.type === 'spacer') {
    if (mod.showDivider) {
      const divider = figmaApi.createRectangle();
      divider.name = `${prefix} · Divider`;
      divider.resize(Math.round(targetWidth * 0.85), Math.max(1, mod.height));
      const defaultDiv = darkBg ? { r: 0.25, g: 0.25, b: 0.28 } : { r: 0.88, g: 0.88, b: 0.9 };
      divider.fills = [createSolidPaint(mod.dividerColor ? hexToRgb(mod.dividerColor, defaultDiv) : defaultDiv)];
      rootFrame.appendChild(divider);
    } else {
      const spacer = figmaApi.createFrame();
      spacer.name = `${prefix} · Spacer`;
      spacer.fills = [];
      spacer.resize(targetWidth, Math.max(1, mod.height));
      rootFrame.appendChild(spacer);
    }
    counts.spacers = 1;
    return { counts, warnings };
  }

  return { counts, warnings };
}
