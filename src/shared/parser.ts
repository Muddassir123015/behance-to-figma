import type {
  CaseStudyCanvas,
  CaseStudyModule,
  EmbedModule,
  GifModule,
  GridItemModule,
  GridModule,
  GridRow,
  ImageModule,
  ModuleAlignment,
  NormalizedCaseStudy,
  SpacerModule,
  TextBlock,
  TextBlockRole,
  TextModule,
  VideoModule,
} from './types.ts';

export interface ParsedBehanceUrl {
  projectId: string;
  slug: string;
  normalizedUrl: string;
}

export interface GridCellLayout {
  width: number;
  height: number;
}

export const DEFAULT_CANVAS: CaseStudyCanvas = {
  backgroundColor: '#FFFFFF',
  maxWidth: 1400,
  moduleSpacing: 0,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const n = Number(value.trim());
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function normalizeUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = decodeHtmlEntities(raw.trim());
  if (!trimmed) return undefined;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return undefined;
}

export function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function normalizeHexColor(raw: unknown, fallback = '#FFFFFF'): string {
  if (typeof raw !== 'string') return fallback;
  const value = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(value)) {
    const r = value[1];
    const g = value[2];
    const b = value[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const rgbMatch = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    const toHex = (n: string) =>
      Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
    return `#${toHex(rgbMatch[1])}${toHex(rgbMatch[2])}${toHex(rgbMatch[3])}`.toUpperCase();
  }
  return fallback;
}

export function parseBehanceUrl(input: string): ParsedBehanceUrl | null {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'behance.net' && host !== 'www.behance.net' && !host.endsWith('.behance.net')) {
    return null;
  }

  const galleryMatch = parsed.pathname.match(/^\/gallery\/(\d+)(?:\/([^/?#]+))?/i);
  if (galleryMatch) {
    const projectId = galleryMatch[1];
    const slug = galleryMatch[2] ?? '';
    return {
      projectId,
      slug,
      normalizedUrl: slug
        ? `https://www.behance.net/gallery/${projectId}/${slug}`
        : `https://www.behance.net/gallery/${projectId}`,
    };
  }

  const embedMatch = parsed.pathname.match(/^\/embed\/project\/(\d+)/i);
  if (embedMatch) {
    const projectId = embedMatch[1];
    return {
      projectId,
      slug: '',
      normalizedUrl: `https://www.behance.net/gallery/${projectId}`,
    };
  }

  return null;
}

export function detectBotChallenge(html: string, status?: number): boolean {
  if (status === 403) return true;
  if (!html) return false;
  const lower = html.toLowerCase();
  if (lower.includes('js_challenge_value')) return true;
  if (lower.includes('cf-challenge') || lower.includes('__cf_chl_')) return true;
  if (lower.includes('captcha') && lower.length < 15000) return true;
  if (
    lower.includes('content="noindex,nofollow"') &&
    lower.includes('window.location.reload()') &&
    lower.length < 4000
  ) {
    return true;
  }
  return false;
}

function isGifUrl(url: string): boolean {
  return /\.gif(?:[?#]|$)/i.test(url);
}

function isVideoUrl(url: string): boolean {
  return /\.(?:mp4|webm|mov|m4v)(?:[?#]|$)/i.test(url);
}

const BEHANCE_MODULE_URL_RE = /^(https?:\/\/[^/]+\/project_modules\/)([^/]+)(\/[^?#]+)([?#].*)?$/i;

export function scoreBehanceVariantUrl(url: string): number {
  const m = url.match(BEHANCE_MODULE_URL_RE);
  if (!m) return 0;
  const variant = m[2].toLowerCase();
  let score = 1000;
  if (variant === 'source') score = 5000;
  else if (variant === 'original') score = 4900;
  else if (variant.startsWith('max_3840') || variant.startsWith('3840')) score = 3840;
  else if (variant === 'fs' || variant.startsWith('fs_')) score = 3000;
  else if (variant.includes('2800')) score = 2800;
  else if (variant.includes('1920')) score = 1920;
  else if (variant.includes('1400')) score = 1400;
  else if (variant.includes('1200')) score = 1200;
  else if (variant.startsWith('disp')) score = 800;
  else if (variant.includes('808') || variant.includes('804') || variant.includes('800')) score = 808;
  else if (variant.includes('632')) score = 632;
  else if (variant.includes('600')) score = 600;
  else if (variant.includes('404')) score = 404;

  if (variant.includes('webp') || variant.includes('_opt')) {
    score -= 50;
  }
  return score;
}

export function expandHighResBehanceUrls(
  urls: string[],
  quality: 'max' | 'standard' = 'max'
): string[] {
  const cleaned = dedupeUrls(urls);
  if (cleaned.length === 0) return [];

  const nonGifTiers =
    quality === 'standard'
      ? ['1400', '1400_opt_1', 'max_1200']
      : ['source', 'max_3840', 'fs', '2800_opt_1', 'max_1920', '1400'];

  const gifTiers = ['source', 'original'];
  const upgraded: string[] = [];

  for (const url of cleaned) {
    const m = url.match(BEHANCE_MODULE_URL_RE);
    if (!m) continue;
    const [, prefix, , rest, query = ''] = m;
    const tiers = isGifUrl(url) ? gifTiers : nonGifTiers;
    for (const tier of tiers) {
      upgraded.push(`${prefix}${tier}${rest}${query}`);
    }
  }

  return dedupeUrls([...upgraded, ...cleaned]);
}

function dedupeUrls(urls: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of urls) {
    const u = normalizeUrl(raw);
    if (u && !seen.has(u)) {
      seen.add(u);
      out.push(u);
    }
  }
  return out;
}

function mapAlignment(raw: unknown, fullBleed?: boolean): ModuleAlignment {
  if (fullBleed) return 'full';
  const s = asString(raw)?.toLowerCase();
  if (s === 'left' || s === 'center' || s === 'right' || s === 'full') return s;
  return 'center';
}

function detectIsGif(moduleObj: Record<string, unknown>, urls: string[]): boolean {
  const mime = asString(moduleObj.mime_type) ?? asString(moduleObj.mimeType) ?? '';
  if (/image\/gif/i.test(mime)) return true;
  if (moduleObj.is_gif === true || moduleObj.isGif === true) return true;
  const type = asString(moduleObj.type)?.toLowerCase();
  if (type === 'gif') return true;
  const origUrl = normalizeUrl(
    asString(moduleObj.src) ??
      (isRecord(moduleObj.sizes) ? asString(moduleObj.sizes.original) : undefined)
  );
  if (origUrl && isGifUrl(origUrl)) return true;
  if (urls.some((u) => isGifUrl(u))) return true;
  return false;
}

export function selectBestImageUrl(moduleObj: Record<string, unknown>): {
  url: string;
  fallbackUrls: string[];
  isGif: boolean;
  width: number;
  height: number;
} | null {
  let effectiveObj = moduleObj;
  let sizesObj = isRecord(effectiveObj.sizes)
    ? effectiveObj.sizes
    : isRecord(effectiveObj.image) && isRecord(effectiveObj.image.sizes)
      ? effectiveObj.image.sizes
      : undefined;

  // Handle modern Behance image modules where the image payload sits inside components[0]
  if (
    !sizesObj &&
    !asString(effectiveObj.src) &&
    !asString(effectiveObj.original) &&
    Array.isArray(effectiveObj.components) &&
    effectiveObj.components.length === 1 &&
    isRecord(effectiveObj.components[0])
  ) {
    effectiveObj = effectiveObj.components[0];
    sizesObj = isRecord(effectiveObj.sizes)
      ? effectiveObj.sizes
      : isRecord(effectiveObj.image) && isRecord(effectiveObj.image.sizes)
        ? effectiveObj.image.sizes
        : undefined;
  }

  const sizeEntries: Array<{ key: string; url: string }> = [];
  if (sizesObj) {
    for (const [k, v] of Object.entries(sizesObj)) {
      const raw = asString(v) ?? (isRecord(v) ? asString(v.url) : undefined);
      const url = normalizeUrl(raw);
      if (url) sizeEntries.push({ key: k.toLowerCase(), url });
    }
  }

  const directCandidates = [
    asString(effectiveObj.src),
    asString(effectiveObj.original),
    asString(effectiveObj.url),
    asString(effectiveObj.source),
    isRecord(effectiveObj.image) ? asString(effectiveObj.image.src) : undefined,
    isRecord(effectiveObj.image) ? asString(effectiveObj.image.url) : undefined,
  ];

  // Parse srcset if present
  const srcset = asString(effectiveObj.srcset);
  if (srcset) {
    const parsedSrcset = srcset
      .split(',')
      .map((part) => part.trim().split(/\s+/))
      .map(([u, desc]) => ({
        url: normalizeUrl(u),
        score: desc?.endsWith('w')
          ? Number.parseInt(desc, 10)
          : desc?.endsWith('x')
            ? Number.parseFloat(desc) * 1000
            : 0,
      }))
      .filter((item): item is { url: string; score: number } => Boolean(item.url))
      .sort((a, b) => b.score - a.score);
    for (const item of parsedSrcset) {
      directCandidates.push(item.url);
    }
  }

  const allUrls = dedupeUrls([...sizeEntries.map((e) => e.url), ...directCandidates]);
  if (allUrls.length === 0) return null;

  const isGif = detectIsGif(effectiveObj, allUrls);

  const priorityKeys = [
    'original',
    'max_3840',
    'fs',
    'max_2800',
    'max_1920',
    'hd',
    'size_1400',
    'max_1400',
    '1400_opt',
    '1400_opt_1',
    '1400',
    'max_1400_opt',
    'max_1200_webp',
    'max_1200',
    '1200',
    'disp',
    'max_800',
    '804',
    'all_encompassing',
  ];

  const rankedSizes: string[] = [];
  if (isGif) {
    for (const u of allUrls) {
      if (isGifUrl(u)) rankedSizes.push(u);
    }
  }

  for (const key of priorityKeys) {
    const match = sizeEntries.find((e) => e.key === key);
    if (match) rankedSizes.push(match.url);
  }
  for (const entry of sizeEntries) {
    rankedSizes.push(entry.url);
  }

  const orderedBase = dedupeUrls([...rankedSizes, ...directCandidates]);
  if (orderedBase.length === 0) return null;
  const ordered = expandHighResBehanceUrls(orderedBase, 'max');

  const dimsObj = isRecord(effectiveObj.dimensions)
    ? effectiveObj.dimensions
    : isRecord(effectiveObj.original_dimensions)
      ? effectiveObj.original_dimensions
      : undefined;

  const origWidth =
    asNumber(dimsObj?.original && isRecord(dimsObj.original) ? dimsObj.original.width : undefined) ??
    asNumber(dimsObj?.width) ??
    asNumber(effectiveObj.original_width) ??
    asNumber(effectiveObj.width) ??
    asNumber(effectiveObj.flex_width) ??
    1400;

  const origHeight =
    asNumber(dimsObj?.original && isRecord(dimsObj.original) ? dimsObj.original.height : undefined) ??
    asNumber(dimsObj?.height) ??
    asNumber(effectiveObj.original_height) ??
    asNumber(effectiveObj.height) ??
    asNumber(effectiveObj.flex_height) ??
    Math.round(origWidth * 0.65);

  return {
    url: ordered[0],
    fallbackUrls: ordered.slice(1),
    isGif,
    width: Math.max(1, Math.round(origWidth)),
    height: Math.max(1, Math.round(origHeight)),
  };
}

function detectProviderFromUrl(url: string): string {
  const lower = url.toLowerCase();
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'YouTube';
  if (lower.includes('vimeo.com')) return 'Vimeo';
  if (lower.includes('figma.com')) return 'Figma';
  if (lower.includes('adobe.com') || lower.includes('behance.net')) return 'Behance';
  if (lower.includes('spotify.com')) return 'Spotify';
  if (lower.includes('soundcloud.com')) return 'SoundCloud';
  if (lower.includes('codepen.io')) return 'CodePen';
  if (lower.includes('sketchfab.com')) return 'Sketchfab';
  return 'Embed';
}

function extractIframeInfo(html: string): {
  src?: string;
  width?: number;
  height?: number;
} {
  const srcMatch = html.match(/<iframe[^>]*\bsrc=["']([^"']+)["']/i);
  const wMatch = html.match(/<iframe[^>]*\bwidth=["']?(\d+)/i);
  const hMatch = html.match(/<iframe[^>]*\bheight=["']?(\d+)/i);
  return {
    src: normalizeUrl(srcMatch?.[1]),
    width: wMatch ? Number(wMatch[1]) : undefined,
    height: hMatch ? Number(hMatch[1]) : undefined,
  };
}

function extractPosterUrl(obj: Record<string, unknown>): string | undefined {
  const candidates: Array<string | undefined> = [
    asString(obj.poster),
    asString(obj.posterUrl),
    asString(obj.poster_url),
    asString(obj.thumbnail),
    asString(obj.thumbnail_url),
  ];

  for (const field of ['backup_images', 'covers', 'images']) {
    const val = obj[field];
    if (isRecord(val)) {
      const vals = Object.entries(val)
        .filter(([, v]) => typeof v === 'string')
        .sort(([a], [b]) => {
          const numA = Number.parseInt(a.replace(/\D+/g, ''), 10) || 0;
          const numB = Number.parseInt(b.replace(/\D+/g, ''), 10) || 0;
          return numB - numA;
        });
      for (const [, v] of vals) {
        candidates.push(asString(v));
      }
    }
  }

  return dedupeUrls(candidates)[0];
}

export function extractVideoSource(moduleObj: Record<string, unknown>): {
  url?: string;
  fallbackUrls: string[];
  posterUrl?: string;
  embedUrl?: string;
  width: number;
  height: number;
  provider?: string;
  loop?: boolean;
  autoplay?: boolean;
} {
  const videoUrls: Array<string | undefined> = [];
  const embedCandidates: Array<string | undefined> = [
    asString(moduleObj.embedUrl),
    asString(moduleObj.embed_url),
    asString(moduleObj.player_url),
  ];

  const directSrc = asString(moduleObj.src) ?? asString(moduleObj.video_url) ?? asString(moduleObj.url);
  if (directSrc) {
    if (isVideoUrl(directSrc) || directSrc.includes('/vbe/') || directSrc.includes('video')) {
      videoUrls.push(directSrc);
    } else if (/youtube|vimeo|player/i.test(directSrc)) {
      embedCandidates.push(directSrc);
    } else {
      videoUrls.push(directSrc);
    }
  }

  if (Array.isArray(moduleObj.sources)) {
    const sorted = moduleObj.sources
      .filter(isRecord)
      .map((s) => ({
        url: asString(s.src) ?? asString(s.url),
        type: asString(s.type) ?? '',
        width: asNumber(s.width) ?? 0,
      }))
      .sort((a, b) => {
        const mp4A = a.type.includes('mp4') || (a.url ? /\.mp4/i.test(a.url) : false) ? 1 : 0;
        const mp4B = b.type.includes('mp4') || (b.url ? /\.mp4/i.test(b.url) : false) ? 1 : 0;
        if (mp4A !== mp4B) return mp4B - mp4A;
        return b.width - a.width;
      });
    for (const s of sorted) {
      if (s.url) videoUrls.push(s.url);
    }
  }

  const embedHtml = asString(moduleObj.embed) ?? asString(moduleObj.html) ?? asString(moduleObj.original_embed);
  let iframeWidth: number | undefined;
  let iframeHeight: number | undefined;
  if (embedHtml) {
    const videoTagMatch = embedHtml.match(/<source[^>]*\bsrc=["']([^"']+)["']/gi);
    if (videoTagMatch) {
      for (const tag of videoTagMatch) {
        const m = tag.match(/\bsrc=["']([^"']+)["']/i);
        if (m?.[1]) videoUrls.push(m[1]);
      }
    }
    const iframe = extractIframeInfo(embedHtml);
    if (iframe.src) embedCandidates.push(iframe.src);
    iframeWidth = iframe.width;
    iframeHeight = iframe.height;
  }

  const orderedVideoUrls = dedupeUrls(videoUrls);
  const embedUrl = dedupeUrls(embedCandidates)[0];
  const posterUrl = extractPosterUrl(moduleObj);

  const width = Math.max(
    1,
    Math.round(asNumber(moduleObj.width) ?? asNumber(moduleObj.flex_width) ?? iframeWidth ?? 1280)
  );
  const height = Math.max(
    1,
    Math.round(asNumber(moduleObj.height) ?? asNumber(moduleObj.flex_height) ?? iframeHeight ?? 720)
  );

  const provider =
    asString(moduleObj.provider) ??
    (embedUrl ? detectProviderFromUrl(embedUrl) : orderedVideoUrls.length > 0 ? 'Behance' : undefined);

  return {
    url: orderedVideoUrls[0],
    fallbackUrls: orderedVideoUrls.slice(1),
    posterUrl,
    embedUrl,
    width,
    height,
    provider,
    loop: Boolean(moduleObj.loop),
    autoplay: Boolean(moduleObj.autoplay),
  };
}

function parseStyleAlign(styleStr: string | undefined): 'LEFT' | 'CENTER' | 'RIGHT' | undefined {
  if (!styleStr) return undefined;
  const m = styleStr.match(/text-align\s*:\s*(left|center|right)/i);
  if (!m) return undefined;
  const v = m[1].toUpperCase();
  if (v === 'LEFT' || v === 'CENTER' || v === 'RIGHT') return v;
  return undefined;
}

function parseStyleColor(styleStr: string | undefined): string | undefined {
  if (!styleStr) return undefined;
  const m = styleStr.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
  if (!m) return undefined;
  return normalizeHexColor(m[1], '');
}

function parseStyleFontSize(styleStr: string | undefined): number | undefined {
  if (!styleStr) return undefined;
  const m = styleStr.match(/font-size\s*:\s*(\d+(?:\.\d+)?)\s*px/i);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 8 && n <= 160 ? Math.round(n) : undefined;
}

export function parseTextModule(moduleObj: Record<string, unknown>): TextBlock[] {
  const rawHtml = asString(moduleObj.text) ?? asString(moduleObj.html) ?? asString(moduleObj.text_plain) ?? '';
  if (!rawHtml) return [];

  const defaultAlign = parseStyleAlign(asString(moduleObj.alignment)) ??
    (asString(moduleObj.alignment)?.toUpperCase() === 'CENTER'
      ? 'CENTER'
      : asString(moduleObj.alignment)?.toUpperCase() === 'RIGHT'
        ? 'RIGHT'
        : 'LEFT');

  const blockRegex = /<(h[1-6]|p|div|li|blockquote)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  const blocks: TextBlock[] = [];
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(rawHtml)) !== null) {
    const tag = match[1].toLowerCase();
    const attrs = match[2] ?? '';
    const inner = match[3] ?? '';
    const text = stripTags(inner.replace(/<br\s*\/?>/gi, '\n'));
    if (!text) continue;

    const styleMatch = attrs.match(/\bstyle=["']([^"']+)["']/i);
    const styleStr = styleMatch?.[1];
    const alignClass = attrs.match(/\bclass=["'][^"']*(left|center|right)[^"']*["']/i)?.[1]?.toUpperCase();

    let role: TextBlockRole = 'body';
    if (tag === 'h1' || tag === 'h2') role = 'heading';
    else if (tag === 'h3' || tag === 'h4') role = 'subheading';
    else if (tag === 'h5' || tag === 'h6') role = 'caption';

    const align =
      parseStyleAlign(styleStr) ??
      (alignClass === 'CENTER' || alignClass === 'RIGHT' || alignClass === 'LEFT'
        ? (alignClass as 'LEFT' | 'CENTER' | 'RIGHT')
        : defaultAlign);

    const color = parseStyleColor(styleStr) || undefined;
    const fontSize = parseStyleFontSize(styleStr);
    const bold =
      role === 'heading' ||
      role === 'subheading' ||
      /<(?:strong|b)\b/i.test(inner) ||
      /font-weight\s*:\s*(?:bold|[6-9]00)/i.test(styleStr ?? '');

    blocks.push({
      text,
      role,
      align,
      ...(color ? { color } : {}),
      ...(fontSize ? { fontSize } : {}),
      ...(bold ? { bold } : {}),
    });
  }

  if (blocks.length === 0) {
    const plain = stripTags(rawHtml.replace(/<br\s*\/?>/gi, '\n'));
    if (plain) {
      blocks.push({
        text: plain,
        role: 'body',
        align: defaultAlign,
      });
    }
  }

  return blocks;
}

function normalizeGridComponent(comp: Record<string, unknown>, id: string, order: number): GridItemModule | null {
  const compType = asString(comp.type)?.toLowerCase() ?? 'image';
  if (compType === 'video') {
    const video = extractVideoSource(comp);
    if (!video.url && !video.posterUrl && !video.embedUrl) return null;
    return {
      type: 'video',
      id,
      order,
      url: video.url,
      fallbackUrls: video.fallbackUrls,
      posterUrl: video.posterUrl,
      embedUrl: video.embedUrl,
      width: video.width,
      height: video.height,
      provider: video.provider,
      caption: asString(comp.caption),
    };
  }

  const img = selectBestImageUrl(comp);
  if (!img) return null;
  if (img.isGif) {
    return {
      type: 'gif',
      id,
      order,
      url: img.url,
      fallbackUrls: img.fallbackUrls,
      width: img.width,
      height: img.height,
      alt: asString(comp.alt) ?? asString(comp.caption),
      caption: asString(comp.caption),
    };
  }
  return {
    type: 'image',
    id,
    order,
    url: img.url,
    fallbackUrls: img.fallbackUrls,
    width: img.width,
    height: img.height,
    alt: asString(comp.alt) ?? asString(comp.caption),
    caption: asString(comp.caption),
  };
}

export function normalizeMediaCollection(
  moduleObj: Record<string, unknown>,
  moduleId: string,
  order: number,
  containerWidth = 1400
): GridModule | null {
  const rawComponents = Array.isArray(moduleObj.components)
    ? moduleObj.components
    : Array.isArray(moduleObj.images)
      ? moduleObj.images
      : [];

  if (rawComponents.length === 0) return null;

  const gutter =
    asNumber(moduleObj.gutter) ??
    (isRecord(moduleObj.styles) && isRecord(moduleObj.styles.spacing)
      ? asNumber(moduleObj.styles.spacing.gutter)
      : undefined) ??
    10;

  const items: Array<{ item: GridItemModule; rowIndex?: number; flexWidth?: number }> = [];
  for (let i = 0; i < rawComponents.length; i++) {
    const raw = rawComponents[i];
    if (!isRecord(raw)) continue;
    const item = normalizeGridComponent(raw, `${moduleId}-c${i + 1}`, i);
    if (!item) continue;
    const rowIndex = asNumber(raw.row) ?? asNumber(raw.row_index) ?? asNumber(raw.rowIndex);
    const flexWidth = asNumber(raw.flex_width) ?? asNumber(raw.flexWidth);
    items.push({ item, rowIndex, flexWidth });
  }

  if (items.length === 0) return null;

  const rows: GridRow[] = [];

  if (items.every((entry) => entry.rowIndex !== undefined)) {
    const byRow = new Map<number, GridItemModule[]>();
    for (const entry of items) {
      const r = entry.rowIndex as number;
      const list = byRow.get(r) ?? [];
      list.push(entry.item);
      byRow.set(r, list);
    }
    const keys = [...byRow.keys()].sort((a, b) => a - b);
    for (const k of keys) {
      rows.push({ items: byRow.get(k) ?? [] });
    }
  } else if (items.some((entry) => entry.flexWidth !== undefined && entry.flexWidth > 0)) {
    let currentRow: GridItemModule[] = [];
    let currentWidth = 0;
    const threshold = containerWidth * 1.05;
    for (const entry of items) {
      const fw = entry.flexWidth ?? entry.item.width;
      if (currentRow.length > 0 && currentWidth + fw > threshold) {
        rows.push({ items: currentRow });
        currentRow = [];
        currentWidth = 0;
      }
      currentRow.push(entry.item);
      currentWidth += fw + gutter;
    }
    if (currentRow.length > 0) rows.push({ items: currentRow });
  } else if (items.length <= 3) {
    rows.push({ items: items.map((e) => e.item) });
  } else {
    // Balanced 2-up rows (with trailing 3-up if odd)
    let idx = 0;
    while (idx < items.length) {
      const remaining = items.length - idx;
      const take = remaining === 3 ? 3 : Math.min(2, remaining);
      rows.push({ items: items.slice(idx, idx + take).map((e) => e.item) });
      idx += take;
    }
  }

  return {
    type: 'grid',
    id: moduleId,
    order,
    gutter: Math.max(0, Math.round(gutter)),
    rows,
    caption: asString(moduleObj.caption),
    fullBleed: Boolean(moduleObj.full_bleed ?? moduleObj.fullBleed),
    alignment: mapAlignment(moduleObj.alignment, Boolean(moduleObj.full_bleed ?? moduleObj.fullBleed)),
  };
}

/**
 * Pure justified row layout math.
 * H = (W - (k - 1) * gutter) / sum(w_i / h_i)
 * Last item absorbs any rounding difference so the row fills containerWidth exactly.
 */
export function computeGridRowLayout(
  items: Array<{ width: number; height: number }>,
  containerWidth: number,
  gutter: number
): GridCellLayout[] {
  if (items.length === 0) return [];
  const safeGutter = Math.max(0, gutter);
  const availableWidth = Math.max(1, containerWidth - (items.length - 1) * safeGutter);

  const ratios = items.map((it) => {
    const w = Number.isFinite(it.width) && it.width > 0 ? it.width : 1;
    const h = Number.isFinite(it.height) && it.height > 0 ? it.height : 1;
    return w / h;
  });

  const ratioSum = ratios.reduce((acc, r) => acc + r, 0);
  const rowHeight = Math.max(1, Math.round(availableWidth / (ratioSum || 1)));

  let usedWidth = 0;
  return ratios.map((ratio, idx) => {
    if (idx === ratios.length - 1) {
      const remaining = Math.max(1, Math.round(availableWidth - usedWidth));
      return { width: remaining, height: rowHeight };
    }
    const w = Math.max(1, Math.round(rowHeight * ratio));
    usedWidth += w;
    return { width: w, height: rowHeight };
  });
}

function normalizeRawModule(
  raw: Record<string, unknown>,
  index: number,
  containerWidth: number
): CaseStudyModule | null {
  const id = asString(raw.id !== undefined ? String(raw.id) : undefined) ?? `mod-${index + 1}`;
  const rawType = asString(raw.type)?.toLowerCase() ?? '';
  const fullBleed = Boolean(raw.full_bleed ?? raw.fullBleed);
  const alignment = mapAlignment(raw.alignment, fullBleed);
  const caption = asString(raw.caption);

  if (rawType === 'image' || rawType === 'gif') {
    const img = selectBestImageUrl(raw);
    if (!img) return null;
    if (img.isGif || rawType === 'gif') {
      const mod: GifModule = {
        type: 'gif',
        id,
        order: index,
        url: img.url,
        fallbackUrls: img.fallbackUrls,
        width: img.width,
        height: img.height,
        alt: asString(raw.alt) ?? caption,
        caption,
        fullBleed,
        alignment,
      };
      return mod;
    }
    const mod: ImageModule = {
      type: 'image',
      id,
      order: index,
      url: img.url,
      fallbackUrls: img.fallbackUrls,
      width: img.width,
      height: img.height,
      alt: asString(raw.alt) ?? caption,
      caption,
      fullBleed,
      alignment,
    };
    return mod;
  }

  if (rawType === 'media_collection' || rawType === 'grid' || rawType === 'photo_grid') {
    return normalizeMediaCollection(raw, id, index, containerWidth);
  }

  if (rawType === 'video') {
    const video = extractVideoSource(raw);
    if (!video.url && !video.posterUrl && !video.embedUrl) return null;
    const mod: VideoModule = {
      type: 'video',
      id,
      order: index,
      url: video.url,
      fallbackUrls: video.fallbackUrls,
      posterUrl: video.posterUrl,
      embedUrl: video.embedUrl,
      width: video.width,
      height: video.height,
      loop: video.loop,
      autoplay: video.autoplay,
      provider: video.provider,
      caption,
      fullBleed,
      alignment,
    };
    return mod;
  }

  if (rawType === 'text') {
    const blocks = parseTextModule(raw);
    if (blocks.length === 0) return null;
    const mod: TextModule = {
      type: 'text',
      id,
      order: index,
      blocks,
      caption,
      fullBleed,
      alignment,
    };
    return mod;
  }

  if (rawType === 'embed') {
    const html = asString(raw.embed) ?? asString(raw.html) ?? asString(raw.original_embed);
    const iframe = html ? extractIframeInfo(html) : {};
    const embedUrl =
      normalizeUrl(asString(raw.embedUrl) ?? asString(raw.embed_url) ?? asString(raw.url)) ??
      iframe.src;
    if (!embedUrl) return null;

    // If the embed is actually a direct mp4/webm video tag, treat as video
    if (html && /<video\b/i.test(html)) {
      const video = extractVideoSource(raw);
      if (video.url) {
        return {
          type: 'video',
          id,
          order: index,
          url: video.url,
          fallbackUrls: video.fallbackUrls,
          posterUrl: video.posterUrl,
          embedUrl,
          width: video.width,
          height: video.height,
          provider: video.provider,
          caption,
          fullBleed,
          alignment,
        };
      }
    }

    const mod: EmbedModule = {
      type: 'embed',
      id,
      order: index,
      embedUrl,
      provider: asString(raw.provider) ?? detectProviderFromUrl(embedUrl),
      posterUrl: extractPosterUrl(raw),
      width: Math.max(1, Math.round(asNumber(raw.width) ?? iframe.width ?? 1280)),
      height: Math.max(1, Math.round(asNumber(raw.height) ?? iframe.height ?? 720)),
      html,
      caption,
      fullBleed,
      alignment,
    };
    return mod;
  }

  if (rawType === 'spacer' || rawType === 'divider') {
    const mod: SpacerModule = {
      type: 'spacer',
      id,
      order: index,
      height: Math.max(1, Math.round(asNumber(raw.height) ?? (rawType === 'divider' ? 1 : 40))),
      showDivider: rawType === 'divider' || Boolean(raw.showDivider ?? raw.show_divider),
      dividerColor: asString(raw.dividerColor ?? raw.divider_color),
    };
    return mod;
  }

  // Unknown module with image sizes or video src fallback
  const fallbackImg = selectBestImageUrl(raw);
  if (fallbackImg) {
    return fallbackImg.isGif
      ? {
          type: 'gif',
          id,
          order: index,
          url: fallbackImg.url,
          fallbackUrls: fallbackImg.fallbackUrls,
          width: fallbackImg.width,
          height: fallbackImg.height,
          caption,
          fullBleed,
          alignment,
        }
      : {
          type: 'image',
          id,
          order: index,
          url: fallbackImg.url,
          fallbackUrls: fallbackImg.fallbackUrls,
          width: fallbackImg.width,
          height: fallbackImg.height,
          caption,
          fullBleed,
          alignment,
        };
  }

  return null;
}

function derefApollo(
  value: unknown,
  root: Record<string, unknown>,
  depth = 0
): unknown {
  if (depth > 8 || !value) return value;
  if (isRecord(value) && typeof value.__ref === 'string') {
    const target = root[value.__ref];
    if (target) return derefApollo(target, root, depth + 1);
  }
  return value;
}

function findProjectObject(json: unknown, targetProjectId?: string): { project: Record<string, unknown>; root: Record<string, unknown> } | null {
  if (!isRecord(json)) return null;

  // Fast paths for common Behance state shapes
  if (isRecord(json.project) && isRecord(json.project.project) && Array.isArray(json.project.project.modules)) {
    return { project: json.project.project, root: json };
  }
  if (isRecord(json.project) && Array.isArray(json.project.modules)) {
    return { project: json.project, root: json };
  }
  if (
    isRecord(json.props) &&
    isRecord(json.props.pageProps) &&
    isRecord(json.props.pageProps.project) &&
    Array.isArray(json.props.pageProps.project.modules)
  ) {
    return { project: json.props.pageProps.project, root: json };
  }
  if (isRecord(json.data) && isRecord(json.data.project) && Array.isArray(json.data.project.modules)) {
    return { project: json.data.project, root: json };
  }
  if (Array.isArray(json.modules)) {
    return { project: json, root: json };
  }

  // Bounded BFS for deeply nested Redux / Apollo / GraphQL state trees
  const queue: Record<string, unknown>[] = [json];
  const visited = new WeakSet<object>();
  let best: Record<string, unknown> | null = null;
  let bestScore = -1;
  let steps = 0;

  while (queue.length > 0 && steps < 12000) {
    const cur = queue.shift() as Record<string, unknown>;
    steps++;
    if (visited.has(cur)) continue;
    visited.add(cur);

    if (Array.isArray(cur.modules) && cur.modules.length > 0) {
      const sample = derefApollo(cur.modules[0], json);
      const looksLikeMod =
        isRecord(sample) &&
        (typeof sample.type === 'string' ||
          typeof sample.__typename === 'string' ||
          sample.sizes !== undefined ||
          sample.components !== undefined ||
          sample.src !== undefined ||
          sample.text !== undefined);
      if (looksLikeMod) {
        let score = cur.modules.length;
        if (targetProjectId && String(cur.id ?? '') === targetProjectId) score += 10000;
        if (typeof cur.name === 'string' || typeof cur.title === 'string') score += 50;
        if (isRecord(cur.styles)) score += 25;
        if (isRecord(cur.owner) || Array.isArray(cur.owners)) score += 25;
        if (score > bestScore) {
          bestScore = score;
          best = cur;
        }
      }
    }

    for (const val of Object.values(cur)) {
      if (isRecord(val) && !visited.has(val)) {
        queue.push(val);
      } else if (Array.isArray(val) && val.length > 0 && val.length <= 200) {
        for (const item of val) {
          if (isRecord(item) && !visited.has(item)) queue.push(item);
        }
      }
    }
  }

  return best ? { project: best, root: json } : null;
}

function extractOwnerName(project: Record<string, unknown>): string {
  if (isRecord(project.owner)) {
    const name =
      asString(project.owner.display_name) ??
      asString(project.owner.username) ??
      asString(project.owner.first_name);
    if (name) return name;
  }
  if (Array.isArray(project.owners) && project.owners.length > 0 && isRecord(project.owners[0])) {
    const first = project.owners[0];
    const name = asString(first.display_name) ?? asString(first.username);
    if (name) return name;
  }
  return asString(project.author) ?? 'Behance Creator';
}

function extractCanvasStyles(project: Record<string, unknown>): CaseStudyCanvas {
  const styles = isRecord(project.styles) ? project.styles : {};
  const bgObj = isRecord(styles.background) ? styles.background : {};
  const bgColor = normalizeHexColor(
    bgObj.color ?? styles.backgroundColor ?? styles.background_color,
    '#FFFFFF'
  );

  const spacingObj = isRecord(styles.spacing) ? styles.spacing : {};
  const modulesSpacing = isRecord(spacingObj.modules) ? spacingObj.modules : {};
  const top = asNumber(modulesSpacing.top) ?? asNumber(spacingObj.top) ?? 0;
  const bottom = asNumber(modulesSpacing.bottom) ?? asNumber(spacingObj.bottom) ?? 0;
  const combined = Math.max(0, Math.round(top + bottom > 0 ? Math.max(top, bottom) : asNumber(styles.moduleSpacing) ?? 0));

  const dividers = isRecord(styles.dividers) ? styles.dividers : {};
  const dividerColorRaw = asString(dividers.color);
  const dividerColor = dividerColorRaw ? normalizeHexColor(dividerColorRaw, '') : undefined;

  return {
    backgroundColor: bgColor,
    maxWidth: Math.max(320, Math.round(asNumber(styles.maxWidth) ?? asNumber(project.maxWidth) ?? 1400)),
    moduleSpacing: combined,
    ...(dividerColor ? { dividerColor } : {}),
  };
}

function normalizeExistingCaseStudy(json: Record<string, unknown>, sourceUrl?: string): NormalizedCaseStudy {
  const rawCanvas = isRecord(json.canvas) ? json.canvas : {};
  const canvas: CaseStudyCanvas = {
    backgroundColor: normalizeHexColor(rawCanvas.backgroundColor, '#FFFFFF'),
    maxWidth: Math.max(320, Math.round(asNumber(rawCanvas.maxWidth) ?? 1400)),
    moduleSpacing: Math.max(0, Math.round(asNumber(rawCanvas.moduleSpacing) ?? 0)),
    ...(asString(rawCanvas.dividerColor)
      ? { dividerColor: normalizeHexColor(rawCanvas.dividerColor, '#E5E5E5') }
      : {}),
  };

  const rawModules = Array.isArray(json.modules) ? json.modules : [];
  const modules: CaseStudyModule[] = [];
  for (let i = 0; i < rawModules.length; i++) {
    const m = rawModules[i];
    if (!isRecord(m)) continue;
    if (m.type === 'grid' && Array.isArray(m.rows)) {
      const rows: GridRow[] = [];
      for (const r of m.rows) {
        if (!isRecord(r) || !Array.isArray(r.items)) continue;
        const rowItems: GridItemModule[] = [];
        for (let j = 0; j < r.items.length; j++) {
          const item = r.items[j];
          if (!isRecord(item)) continue;
          const normalized = normalizeGridComponent(item, asString(item.id) ?? `grid-${i}-${j}`, j);
          if (normalized) rowItems.push(normalized);
        }
        if (rowItems.length > 0) rows.push({ items: rowItems });
      }
      if (rows.length > 0) {
        modules.push({
          type: 'grid',
          id: asString(m.id) ?? `mod-${i + 1}`,
          order: i,
          gutter: Math.max(0, Math.round(asNumber(m.gutter) ?? 10)),
          rows,
          caption: asString(m.caption),
          fullBleed: Boolean(m.fullBleed),
          alignment: mapAlignment(m.alignment, Boolean(m.fullBleed)),
        });
      }
      continue;
    }
    if (m.type === 'text' && Array.isArray(m.blocks)) {
      const blocks: TextBlock[] = m.blocks
        .filter(isRecord)
        .map((b) => {
          const alignRaw = asString(b.align)?.toUpperCase();
          const align: 'LEFT' | 'CENTER' | 'RIGHT' =
            alignRaw === 'CENTER' || alignRaw === 'RIGHT' ? alignRaw : 'LEFT';
          const roleRaw = asString(b.role);
          const role: TextBlockRole =
            roleRaw === 'heading' || roleRaw === 'subheading' || roleRaw === 'caption' ? roleRaw : 'body';
          return {
            text: asString(b.text) ?? '',
            role,
            align,
            ...(asString(b.color) ? { color: normalizeHexColor(b.color, '#111111') } : {}),
            ...(asNumber(b.fontSize) ? { fontSize: Math.round(asNumber(b.fontSize) as number) } : {}),
            ...(typeof b.bold === 'boolean' ? { bold: b.bold } : {}),
          };
        })
        .filter((b) => b.text.length > 0);
      if (blocks.length > 0) {
        modules.push({
          type: 'text',
          id: asString(m.id) ?? `mod-${i + 1}`,
          order: i,
          blocks,
          caption: asString(m.caption),
          fullBleed: Boolean(m.fullBleed),
          alignment: mapAlignment(m.alignment, Boolean(m.fullBleed)),
        });
      }
      continue;
    }
    const normalized = normalizeRawModule(m, i, canvas.maxWidth);
    if (normalized) modules.push(normalized);
  }

  return {
    version: 'behance-to-figma-v1',
    id: asString(json.id) ?? parseBehanceUrl(asString(json.url) ?? sourceUrl ?? '')?.projectId ?? 'unknown',
    url: asString(json.url) ?? sourceUrl ?? '',
    title: asString(json.title) ?? 'Behance Case Study',
    author: asString(json.author) ?? 'Behance Creator',
    canvas,
    modules: modules.map((m, idx) => ({ ...m, order: idx })),
    ...(asString(json.capturedAt) ? { capturedAt: asString(json.capturedAt) } : {}),
  };
}

function parseProjectJson(json: unknown, sourceUrl?: string): NormalizedCaseStudy | null {
  if (isRecord(json) && json.version === 'behance-to-figma-v1') {
    return normalizeExistingCaseStudy(json, sourceUrl);
  }

  const targetId = sourceUrl ? parseBehanceUrl(sourceUrl)?.projectId : undefined;
  const found = findProjectObject(json, targetId);
  if (!found) return null;

  const { project, root } = found;
  const canvas = extractCanvasStyles(project);
  const rawModules = Array.isArray(project.modules) ? project.modules : [];
  const modules: CaseStudyModule[] = [];

  for (let i = 0; i < rawModules.length; i++) {
    const raw = derefApollo(rawModules[i], root);
    if (!isRecord(raw)) continue;
    const mod = normalizeRawModule(raw, i, canvas.maxWidth);
    if (mod) modules.push(mod);
  }

  const url = asString(project.url) ?? sourceUrl ?? '';
  const id =
    asString(project.id !== undefined ? String(project.id) : undefined) ??
    parseBehanceUrl(url)?.projectId ??
    'unknown';

  return {
    version: 'behance-to-figma-v1',
    id,
    url,
    title: asString(project.name) ?? asString(project.title) ?? 'Behance Case Study',
    author: extractOwnerName(project),
    canvas,
    modules: modules.map((m, idx) => ({ ...m, order: idx })),
  };
}

function parseSemanticHtmlFallback(html: string, sourceUrl?: string): NormalizedCaseStudy {
  const titleMatch =
    html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i) ??
    html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const title = titleMatch
    ? decodeHtmlEntities(titleMatch[1]).replace(/\s+on\s+Behance\s*$/i, '').trim()
    : 'Behance Case Study';

  const bgMatch = html.match(/background-color\s*:\s*(#[0-9a-fA-F]{3,6}|rgb\([^)]+\))/i);
  const backgroundColor = bgMatch ? normalizeHexColor(bgMatch[1], '#FFFFFF') : '#FFFFFF';

  const modules: CaseStudyModule[] = [];
  const seenUrls = new Set<string>();
  let order = 0;

  // Match videos, iframes, images, and headings/paragraphs in document order
  const tokenRegex =
    /<video\b([^>]*)>([\s\S]*?)<\/video>|<iframe\b([^>]*)>|<img\b([^>]*)>|<(h[1-3]|p)\b[^>]*class=["'][^"']*(?:Project-text|main-text|caption)[^"']*["'][^>]*>([\s\S]*?)<\/\5>/gi;

  let m: RegExpExecArray | null;
  while ((m = tokenRegex.exec(html)) !== null) {
    if (m[1] !== undefined || m[2] !== undefined) {
      const attrs = m[1] ?? '';
      const inner = m[2] ?? '';
      const srcAttr = attrs.match(/\bsrc=["']([^"']+)["']/i)?.[1];
      const sourceTag = inner.match(/<source[^>]*\bsrc=["']([^"']+)["']/i)?.[1];
      const posterAttr = attrs.match(/\bposter=["']([^"']+)["']/i)?.[1];
      const url = normalizeUrl(srcAttr ?? sourceTag);
      if (url && !seenUrls.has(url)) {
        seenUrls.add(url);
        modules.push({
          type: 'video',
          id: `html-vid-${order + 1}`,
          order: order++,
          url,
          posterUrl: normalizeUrl(posterAttr),
          width: Number(attrs.match(/\bwidth=["']?(\d+)/i)?.[1] ?? 1280),
          height: Number(attrs.match(/\bheight=["']?(\d+)/i)?.[1] ?? 720),
          provider: 'Behance',
        });
      }
      continue;
    }

    if (m[3] !== undefined) {
      const attrs = m[3];
      const src = normalizeUrl(attrs.match(/\bsrc=["']([^"']+)["']/i)?.[1]);
      if (src && !seenUrls.has(src) && !/recaptcha|googletagmanager|doubleclick/i.test(src)) {
        seenUrls.add(src);
        modules.push({
          type: 'embed',
          id: `html-emb-${order + 1}`,
          order: order++,
          embedUrl: src,
          provider: detectProviderFromUrl(src),
          width: Number(attrs.match(/\bwidth=["']?(\d+)/i)?.[1] ?? 1280),
          height: Number(attrs.match(/\bheight=["']?(\d+)/i)?.[1] ?? 720),
        });
      }
      continue;
    }

    if (m[4] !== undefined) {
      const attrs = m[4];
      const srcsetAttr = attrs.match(/\bsrcset=["']([^"']+)["']/i)?.[1];
      let bestFromSrcset: string | undefined;
      if (srcsetAttr) {
        const parsedSet = srcsetAttr
          .split(',')
          .map((part) => part.trim().split(/\s+/))
          .map(([u, desc]) => ({
            url: normalizeUrl(u),
            score: desc?.endsWith('w')
              ? Number.parseInt(desc, 10)
              : desc?.endsWith('x')
                ? Number.parseFloat(desc) * 1400
                : 0,
          }))
          .filter((item): item is { url: string; score: number } => Boolean(item.url))
          .sort((a, b) => b.score - a.score);
        bestFromSrcset = parsedSet[0]?.url;
      }
      const src = normalizeUrl(
        bestFromSrcset ??
          attrs.match(/\bdata-src=["']([^"']+)["']/i)?.[1] ??
          attrs.match(/\bsrc=["']([^"']+)["']/i)?.[1]
      );
      if (!src || seenUrls.has(src)) continue;
      if (/\/avatars?\/|\/profile_images\/|icon|logo|badge|blank\.gif|1x1\./i.test(src)) continue;
      if (!/behance\.net|adobe\.com|mir-s3-cdn|\/project_modules\//i.test(src) && !/\.(?:png|jpe?g|gif|webp)(?:[?#]|$)/i.test(src)) {
        continue;
      }
      seenUrls.add(src);
      const width = Number(attrs.match(/\bwidth=["']?(\d+)/i)?.[1] ?? 1400);
      const height = Number(attrs.match(/\bheight=["']?(\d+)/i)?.[1] ?? 900);
      const alt = attrs.match(/\balt=["']([^"']*)["']/i)?.[1];
      const expanded = expandHighResBehanceUrls([src], 'max');
      const primaryUrl = expanded[0] ?? src;
      const fallbackUrls = expanded.slice(1);
      if (isGifUrl(src)) {
        modules.push({
          type: 'gif',
          id: `html-gif-${order + 1}`,
          order: order++,
          url: primaryUrl,
          fallbackUrls,
          width: Math.max(1, width),
          height: Math.max(1, height),
          alt: alt ? decodeHtmlEntities(alt) : undefined,
        });
      } else {
        modules.push({
          type: 'image',
          id: `html-img-${order + 1}`,
          order: order++,
          url: primaryUrl,
          fallbackUrls,
          width: Math.max(1, width),
          height: Math.max(1, height),
          alt: alt ? decodeHtmlEntities(alt) : undefined,
        });
      }
      continue;
    }

    if (m[5] && m[6]) {
      const text = stripTags(m[6]);
      if (text) {
        const tag = m[5].toLowerCase();
        modules.push({
          type: 'text',
          id: `html-txt-${order + 1}`,
          order: order++,
          blocks: [
            {
              text,
              role: tag === 'h1' || tag === 'h2' ? 'heading' : tag === 'h3' ? 'subheading' : 'body',
              align: 'LEFT',
            },
          ],
        });
      }
    }
  }

  const parsedUrl = sourceUrl ? parseBehanceUrl(sourceUrl) : null;
  return {
    version: 'behance-to-figma-v1',
    id: parsedUrl?.projectId ?? 'unknown',
    url: parsedUrl?.normalizedUrl ?? sourceUrl ?? '',
    title,
    author: 'Behance Creator',
    canvas: {
      backgroundColor,
      maxWidth: 1400,
      moduleSpacing: 0,
    },
    modules,
  };
}

export function parseBehanceInput(raw: string, sourceUrl?: string): NormalizedCaseStudy {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Input is empty. Paste a Behance JSON capture or page HTML.');
  }

  // 1. Try direct JSON parse
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      throw new Error(`Invalid JSON payload: ${err instanceof Error ? err.message : String(err)}`);
    }
    const result = parseProjectJson(parsed, sourceUrl);
    if (!result) {
      throw new Error('JSON does not contain a recognizable Behance case study or project modules.');
    }
    return result;
  }

  // 2. Check for embedded state JSON in HTML
  const statePatterns = [
    /<script[^>]*\bid=["']beconfig-store_state["'][^>]*>([\s\S]*?)<\/script>/i,
    /<script[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i,
  ];
  for (const pattern of statePatterns) {
    const match = trimmed.match(pattern);
    if (match?.[1]) {
      try {
        const json = JSON.parse(match[1].trim());
        const result = parseProjectJson(json, sourceUrl);
        if (result && result.modules.length > 0) {
          return result;
        }
      } catch {
        // Fall through to next pattern / semantic HTML parser
      }
    }
  }

  // 3. Semantic HTML fallback
  return parseSemanticHtmlFallback(trimmed, sourceUrl);
}

export function summarizeCaseStudy(study: NormalizedCaseStudy): {
  images: number;
  gifs: number;
  videos: number;
  grids: number;
  text: number;
  embeds: number;
  spacers: number;
  totalAssets: number;
} {
  let images = 0;
  let gifs = 0;
  let videos = 0;
  let grids = 0;
  let text = 0;
  let embeds = 0;
  let spacers = 0;

  for (const m of study.modules) {
    if (m.type === 'image') images++;
    else if (m.type === 'gif') gifs++;
    else if (m.type === 'video') videos++;
    else if (m.type === 'grid') {
      grids++;
      for (const row of m.rows) {
        for (const item of row.items) {
          if (item.type === 'image') images++;
          else if (item.type === 'gif') gifs++;
          else if (item.type === 'video') videos++;
        }
      }
    } else if (m.type === 'text') text++;
    else if (m.type === 'embed') embeds++;
    else if (m.type === 'spacer') spacers++;
  }

  return {
    images,
    gifs,
    videos,
    grids,
    text,
    embeds,
    spacers,
    totalAssets: images + gifs + videos + embeds,
  };
}
