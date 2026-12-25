import {
  generateBookmarkletHref,
  generateBrowserExtractorScript,
} from '../shared/bookmarklet.ts';
import {
  DEFAULT_WORKER_URL,
  PRIVACY_PATH,
  normalizeSyncCode,
} from '../shared/config.ts';
import {
  parseBehanceInput,
  parseBehanceUrl,
  summarizeCaseStudy,
} from '../shared/parser.ts';
import type {
  CaseStudyModule,
  GridItemModule,
  ImportOptions,
  ImportStats,
  NormalizedCaseStudy,
  PluginToUiMessage,
  PreparedGridItem,
  PreparedModule,
  StoredSettings,
  UiToPluginMessage,
} from '../shared/types.ts';
import {
  fetchMediaBytes,
  normalizeProxyUrl,
  prepareImageForFigma,
  prepareVideoForFigma,
  sniffMediaFormat,
} from './media.ts';

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element: #${id}`);
  return el as T;
}

const serverStatusBtn = $<HTMLButtonElement>('serverStatusBtn');
const serverStatusText = $<HTMLSpanElement>('serverStatusText');
const tabLink = $<HTMLButtonElement>('tabLink');
const tabCapture = $<HTMLButtonElement>('tabCapture');
const panelLink = $<HTMLElement>('panelLink');
const panelCapture = $<HTMLElement>('panelCapture');
const syncCodeInput = $<HTMLInputElement>('syncCodeInput');
const loadCodeBtn = $<HTMLButtonElement>('loadCodeBtn');
const behanceUrlInput = $<HTMLInputElement>('behanceUrlInput');
const fetchUrlBtn = $<HTMLButtonElement>('fetchUrlBtn');
const copyScriptBtn = $<HTMLButtonElement>('copyScriptBtn');
const bookmarkletLink = $<HTMLAnchorElement>('bookmarkletLink');
const pasteInput = $<HTMLTextAreaElement>('pasteInput');
const parsePasteBtn = $<HTMLButtonElement>('parsePasteBtn');
const statusBanner = $<HTMLDivElement>('statusBanner');
const statusBannerText = $<HTMLSpanElement>('statusBannerText');
const bannerActionBtn = $<HTMLButtonElement>('bannerActionBtn');
const previewCard = $<HTMLElement>('previewCard');
const studyTitle = $<HTMLDivElement>('studyTitle');
const studyAuthor = $<HTMLDivElement>('studyAuthor');
const swatchBox = $<HTMLSpanElement>('swatchBox');
const swatchText = $<HTMLSpanElement>('swatchText');
const studyBadges = $<HTMLDivElement>('studyBadges');
const optionsToggleBtn = $<HTMLButtonElement>('optionsToggleBtn');
const optionsChevron = $<HTMLSpanElement>('optionsChevron');
const optionsBody = $<HTMLDivElement>('optionsBody');
const optWidth = $<HTMLInputElement>('optWidth');
const optSpacing = $<HTMLInputElement>('optSpacing');
const optImages = $<HTMLInputElement>('optImages');
const optGifs = $<HTMLInputElement>('optGifs');
const optVideos = $<HTMLInputElement>('optVideos');
const optText = $<HTMLInputElement>('optText');
const optEmbeds = $<HTMLInputElement>('optEmbeds');
const optSlice = $<HTMLInputElement>('optSlice');
const optProxyUrl = $<HTMLInputElement>('optProxyUrl');
const importBtn = $<HTMLButtonElement>('importBtn');
const progressCard = $<HTMLElement>('progressCard');
const progressLabel = $<HTMLSpanElement>('progressLabel');
const progressPct = $<HTMLSpanElement>('progressPct');
const progressFill = $<HTMLDivElement>('progressFill');
const cancelImportBtn = $<HTMLButtonElement>('cancelImportBtn');
const reportCard = $<HTMLElement>('reportCard');
const reportTitle = $<HTMLElement>('reportTitle');
const reportSummary = $<HTMLSpanElement>('reportSummary');
const reportWarnings = $<HTMLUListElement>('reportWarnings');
const privacyLink = $<HTMLAnchorElement>('privacyLink');

let currentStudy: NormalizedCaseStudy | null = null;
let isImporting = false;
let cancelRequested = false;
let pendingReadyResolver: (() => void) | null = null;
let pendingReadyRejecter: ((err: Error) => void) | null = null;
let pendingModuleResolver: ((res: { counts: Partial<ImportStats>; warnings: string[] }) => void) | null = null;
let pendingModuleRejecter: ((err: Error) => void) | null = null;
let serverOnline = false;

function postToPlugin(msg: UiToPluginMessage): void {
  parent.postMessage({ pluginMessage: msg }, '*');
}

function showBanner(
  kind: 'warning' | 'error' | 'success',
  message: string,
  actionLabel?: string,
  onAction?: () => void
): void {
  statusBanner.className = `banner ${kind}`;
  statusBannerText.textContent = message;
  if (actionLabel && onAction) {
    bannerActionBtn.textContent = actionLabel;
    bannerActionBtn.classList.remove('hidden');
    bannerActionBtn.onclick = onAction;
  } else {
    bannerActionBtn.classList.add('hidden');
    bannerActionBtn.onclick = null;
  }
}

function hideBanner(): void {
  statusBanner.classList.add('hidden');
}

function switchTab(mode: 'link' | 'capture'): void {
  const isLink = mode === 'link';
  tabLink.classList.toggle('active', isLink);
  tabLink.setAttribute('aria-selected', String(isLink));
  tabCapture.classList.toggle('active', !isLink);
  tabCapture.setAttribute('aria-selected', String(!isLink));
  panelLink.classList.toggle('hidden', !isLink);
  panelCapture.classList.toggle('hidden', isLink);
}

function updateRelayLinks(): void {
  const proxyUrl = normalizeProxyUrl(optProxyUrl.value || DEFAULT_WORKER_URL);
  bookmarkletLink.href = generateBookmarkletHref(proxyUrl);
  bookmarkletLink.title = 'Drag this link to your browser bookmarks bar';
  privacyLink.href = `${proxyUrl}${PRIVACY_PATH}`;
}

function readOptions(): ImportOptions {
  const widthVal = Number(optWidth.value);
  const spacingRaw = optSpacing.value.trim();
  const spacingVal = spacingRaw === '' ? null : Math.max(0, Number(spacingRaw));

  return {
    targetWidth: Number.isFinite(widthVal) && widthVal >= 320 ? Math.round(widthVal) : 1400,
    moduleSpacingOverride: spacingVal !== null && Number.isFinite(spacingVal) ? Math.round(spacingVal) : null,
    sliceTallImages: optSlice.checked,
    includeImages: optImages.checked,
    includeGifs: optGifs.checked,
    includeVideos: optVideos.checked,
    includeText: optText.checked,
    includeEmbeds: optEmbeds.checked,
    proxyUrl: normalizeProxyUrl(optProxyUrl.value || DEFAULT_WORKER_URL),
  };
}

function saveSettings(): void {
  const opts = readOptions();
  const settings: StoredSettings = {
    targetWidth: opts.targetWidth,
    moduleSpacingOverride: opts.moduleSpacingOverride,
    sliceTallImages: opts.sliceTallImages,
    includeImages: opts.includeImages,
    includeGifs: opts.includeGifs,
    includeVideos: opts.includeVideos,
    includeText: opts.includeText,
    includeEmbeds: opts.includeEmbeds,
    proxyUrl: opts.proxyUrl,
  };
  postToPlugin({ type: 'SAVE_SETTINGS', settings });
}

function applySettings(s: StoredSettings): void {
  if (typeof s.targetWidth === 'number') optWidth.value = String(s.targetWidth);
  if (s.moduleSpacingOverride !== undefined && s.moduleSpacingOverride !== null) {
    optSpacing.value = String(s.moduleSpacingOverride);
  }
  if (typeof s.sliceTallImages === 'boolean') optSlice.checked = s.sliceTallImages;
  if (typeof s.includeImages === 'boolean') optImages.checked = s.includeImages;
  if (typeof s.includeGifs === 'boolean') optGifs.checked = s.includeGifs;
  if (typeof s.includeVideos === 'boolean') optVideos.checked = s.includeVideos;
  if (typeof s.includeText === 'boolean') optText.checked = s.includeText;
  if (typeof s.includeEmbeds === 'boolean') optEmbeds.checked = s.includeEmbeds;
  if (typeof s.proxyUrl === 'string' && s.proxyUrl.trim()) {
    optProxyUrl.value = s.proxyUrl;
  } else {
    optProxyUrl.value = DEFAULT_WORKER_URL;
  }
  updateRelayLinks();
}

async function checkServerHealth(): Promise<boolean> {
  const base = normalizeProxyUrl(optProxyUrl.value || DEFAULT_WORKER_URL);
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${base}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error('bad status');
    const data = (await res.json()) as { ok?: boolean };
    serverOnline = Boolean(data.ok);
  } catch {
    serverOnline = false;
  }

  serverStatusBtn.classList.toggle('online', serverOnline);
  serverStatusText.textContent = serverOnline ? 'Relay Online' : 'Relay Offline';
  return serverOnline;
}

function renderPreview(study: NormalizedCaseStudy): void {
  currentStudy = study;
  const stats = summarizeCaseStudy(study);

  studyTitle.textContent = study.title;
  studyAuthor.textContent = `${study.author} · ${study.modules.length} module${study.modules.length === 1 ? '' : 's'} · ${study.canvas.moduleSpacing}px gap`;
  swatchBox.style.backgroundColor = study.canvas.backgroundColor;
  swatchText.textContent = study.canvas.backgroundColor;

  studyBadges.innerHTML = '';
  const items: Array<{ label: string; highlight?: boolean }> = [];
  if (stats.images > 0) items.push({ label: `${stats.images} Image${stats.images === 1 ? '' : 's'}`, highlight: true });
  if (stats.gifs > 0) items.push({ label: `${stats.gifs} GIF${stats.gifs === 1 ? '' : 's'}`, highlight: true });
  if (stats.videos > 0) items.push({ label: `${stats.videos} Video${stats.videos === 1 ? '' : 's'}`, highlight: true });
  if (stats.grids > 0) items.push({ label: `${stats.grids} Grid${stats.grids === 1 ? '' : 's'}` });
  if (stats.text > 0) items.push({ label: `${stats.text} Text` });
  if (stats.embeds > 0) items.push({ label: `${stats.embeds} Embed${stats.embeds === 1 ? '' : 's'}` });
  if (items.length === 0) items.push({ label: 'No media modules found' });

  for (const item of items) {
    const badge = document.createElement('span');
    badge.className = `badge${item.highlight ? ' highlight' : ''}`;
    badge.textContent = item.label;
    studyBadges.appendChild(badge);
  }

  previewCard.classList.remove('hidden');
  reportCard.classList.add('hidden');
  importBtn.disabled = study.modules.length === 0;
}

async function handleLoadSyncCode(): Promise<void> {
  hideBanner();
  const code = normalizeSyncCode(syncCodeInput.value);
  if (!code) {
    showBanner('error', 'Enter a valid 6-character Sync Code (for example K7X-4M9).');
    return;
  }

  loadCodeBtn.disabled = true;
  loadCodeBtn.textContent = 'Loading…';

  try {
    const opts = readOptions();
    const res = await fetch(`${opts.proxyUrl}/api/capture/${encodeURIComponent(code)}`);
    const data = (await res.json()) as {
      ok: boolean;
      message?: string;
      caseStudy?: NormalizedCaseStudy;
    };

    if (!res.ok || !data.ok || !data.caseStudy) {
      showBanner('warning', data.message ?? 'Sync Code not found or expired (codes expire after 10 minutes).');
      return;
    }

    renderPreview(data.caseStudy);
    showBanner('success', `Loaded "${data.caseStudy.title}" (${data.caseStudy.modules.length} modules). Ready to import!`);
  } catch (err) {
    showBanner(
      'error',
      `Could not reach relay (${err instanceof Error ? err.message : String(err)}). You can paste JSON directly in the Extension & Paste tab.`
    );
  } finally {
    loadCodeBtn.disabled = false;
    loadCodeBtn.textContent = 'Load Code';
  }
}

async function handleFetchUrl(): Promise<void> {
  hideBanner();
  const rawUrl = behanceUrlInput.value.trim();
  const parsed = parseBehanceUrl(rawUrl);
  if (!parsed) {
    showBanner('error', 'Please paste a valid Behance gallery URL (e.g. https://www.behance.net/gallery/123456/Case-Study).');
    return;
  }

  fetchUrlBtn.disabled = true;
  fetchUrlBtn.textContent = 'Fetching…';

  try {
    const opts = readOptions();
    const online = await checkServerHealth();
    if (!online) {
      showBanner(
        'warning',
        'Relay server is offline. Use the 1-click Companion Chrome Extension or paste JSON in the Extension & Paste tab.',
        'Open Extension & Paste',
        () => switchTab('capture')
      );
      return;
    }

    const res = await fetch(`${opts.proxyUrl}/api/fetch-project`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: parsed.normalizedUrl }),
    });

    const data = (await res.json()) as {
      ok: boolean;
      code?: string;
      message?: string;
      caseStudy?: NormalizedCaseStudy;
    };

    if (!data.ok || !data.caseStudy) {
      if (data.code === 'CHALLENGE_REQUIRED') {
        showBanner(
          'warning',
          data.message ?? 'Behance requested browser verification for direct fetch. Use the Companion Chrome Extension or Bookmarklet instead.',
          'Open Extension & Paste',
          () => switchTab('capture')
        );
      } else {
        showBanner('error', data.message ?? 'Could not fetch this Behance case study.');
      }
      return;
    }

    if (data.caseStudy.modules.length === 0) {
      showBanner(
        'warning',
        'Page fetched, but no media modules were found. Try capturing from your rendered Chrome tab instead.',
        'Open Extension & Paste',
        () => switchTab('capture')
      );
    }
    renderPreview(data.caseStudy);
  } catch (err) {
    showBanner('error', `Fetch failed: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    fetchUrlBtn.disabled = false;
    fetchUrlBtn.textContent = 'Fetch URL';
  }
}

async function copyExtractorScript(): Promise<void> {
  const opts = readOptions();
  const script = generateBrowserExtractorScript(opts.proxyUrl);
  try {
    await navigator.clipboard.writeText(script);
    copyScriptBtn.textContent = 'Copied!';
    setTimeout(() => {
      copyScriptBtn.textContent = 'Copy Console Script';
    }, 1800);
    showBanner('success', 'Copied! Open the Behance case study in Chrome, open DevTools Console, paste, and press Enter.');
  } catch {
    const tmp = document.createElement('textarea');
    tmp.value = script;
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand('copy');
    tmp.remove();
    copyScriptBtn.textContent = 'Copied!';
    setTimeout(() => {
      copyScriptBtn.textContent = 'Copy Console Script';
    }, 1800);
    showBanner('success', 'Copied extractor script to clipboard.');
  }
}

function handleParsePaste(): void {
  hideBanner();
  const raw = pasteInput.value.trim();
  if (!raw) {
    showBanner('error', 'Paste extracted JSON or Behance page HTML first.');
    return;
  }
  try {
    const study = parseBehanceInput(raw, behanceUrlInput.value.trim() || undefined);
    renderPreview(study);
    showBanner('success', `Parsed "${study.title}" with ${study.modules.length} modules.`);
  } catch (err) {
    showBanner('error', err instanceof Error ? err.message : 'Failed to parse pasted content.');
  }
}

function setProgress(current: number, total: number, label: string): void {
  const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
  progressLabel.textContent = label;
  progressPct.textContent = `${pct}%`;
  progressFill.style.width = `${pct}%`;
}

async function prepareGridItem(item: GridItemModule, opts: ImportOptions): Promise<PreparedGridItem | null> {
  if (item.type === 'video') {
    if (!opts.includeVideos) return null;
    const urls = [item.url, ...(item.fallbackUrls ?? [])].filter((u): u is string => Boolean(u));
    const asset = await prepareVideoForFigma(
      urls,
      item.posterUrl,
      opts.proxyUrl,
      item.width,
      item.height,
      item.embedUrl,
      item.provider
    );
    return {
      id: item.id,
      type: 'video',
      width: asset.width,
      height: asset.height,
      caption: item.caption,
      asset,
    };
  }

  if (item.type === 'gif' && !opts.includeGifs) return null;
  if (item.type === 'image' && !opts.includeImages) return null;

  try {
    const fetched = await fetchMediaBytes(
      [item.url, ...(item.fallbackUrls ?? [])],
      opts.proxyUrl,
      true
    );
    const format = sniffMediaFormat(fetched.bytes, fetched.contentType, fetched.sourceUrl);
    const asset = await prepareImageForFigma(
      fetched.bytes,
      format,
      fetched.sourceUrl,
      false,
      item.width,
      item.height
    );
    return {
      id: item.id,
      type: format === 'gif' ? 'gif' : 'image',
      width: asset.kind === 'sliced-image' ? asset.totalWidth : asset.width,
      height: asset.kind === 'sliced-image' ? asset.totalHeight : asset.height,
      caption: item.caption,
      alt: item.alt,
      asset,
    };
  } catch (err) {
    return {
      id: item.id,
      type: item.type,
      width: item.width,
      height: item.height,
      caption: item.caption,
      alt: item.alt,
      errorNote: err instanceof Error ? err.message : String(err),
    };
  }
}

async function prepareModule(mod: CaseStudyModule, opts: ImportOptions): Promise<PreparedModule | null> {
  if (mod.type === 'image' || mod.type === 'gif') {
    if (mod.type === 'image' && !opts.includeImages) return null;
    if (mod.type === 'gif' && !opts.includeGifs) return null;
    try {
      const fetched = await fetchMediaBytes(
        [mod.url, ...(mod.fallbackUrls ?? [])],
        opts.proxyUrl,
        true
      );
      const format = sniffMediaFormat(fetched.bytes, fetched.contentType, fetched.sourceUrl);
      const asset = await prepareImageForFigma(
        fetched.bytes,
        format,
        fetched.sourceUrl,
        opts.sliceTallImages,
        mod.width,
        mod.height
      );
      return {
        type: format === 'gif' ? 'gif' : 'image',
        id: mod.id,
        order: mod.order,
        caption: mod.caption,
        fullBleed: mod.fullBleed,
        alignment: mod.alignment,
        asset,
        fallbackWidth: mod.width,
        fallbackHeight: mod.height,
      };
    } catch (err) {
      return {
        type: mod.type,
        id: mod.id,
        order: mod.order,
        caption: mod.caption,
        fullBleed: mod.fullBleed,
        alignment: mod.alignment,
        fallbackWidth: mod.width,
        fallbackHeight: mod.height,
        errorNote: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (mod.type === 'video') {
    if (!opts.includeVideos) return null;
    const urls = [mod.url, ...(mod.fallbackUrls ?? [])].filter((u): u is string => Boolean(u));
    const asset = await prepareVideoForFigma(
      urls,
      mod.posterUrl,
      opts.proxyUrl,
      mod.width,
      mod.height,
      mod.embedUrl,
      mod.provider
    );
    return {
      type: 'video',
      id: mod.id,
      order: mod.order,
      caption: mod.caption,
      fullBleed: mod.fullBleed,
      alignment: mod.alignment,
      asset,
    };
  }

  if (mod.type === 'grid') {
    const rows: Array<{ items: PreparedGridItem[] }> = [];
    for (const row of mod.rows) {
      const preparedItems: PreparedGridItem[] = [];
      for (const item of row.items) {
        if (cancelRequested) break;
        const prepared = await prepareGridItem(item, opts);
        if (prepared) preparedItems.push(prepared);
      }
      if (preparedItems.length > 0) rows.push({ items: preparedItems });
    }
    if (rows.length === 0) return null;
    return {
      type: 'grid',
      id: mod.id,
      order: mod.order,
      gutter: mod.gutter,
      rows,
      caption: mod.caption,
      fullBleed: mod.fullBleed,
      alignment: mod.alignment,
    };
  }

  if (mod.type === 'text') {
    if (!opts.includeText) return null;
    return {
      type: 'text',
      id: mod.id,
      order: mod.order,
      blocks: mod.blocks,
      caption: mod.caption,
      fullBleed: mod.fullBleed,
      alignment: mod.alignment,
    };
  }

  if (mod.type === 'embed') {
    if (!opts.includeEmbeds) return null;
    let posterBytes: Uint8Array | undefined;
    if (mod.posterUrl) {
      try {
        const fetched = await fetchMediaBytes([mod.posterUrl], opts.proxyUrl, true);
        const fmt = sniffMediaFormat(fetched.bytes, fetched.contentType, fetched.sourceUrl);
        const img = await prepareImageForFigma(
          fetched.bytes,
          fmt,
          fetched.sourceUrl,
          false,
          mod.width,
          mod.height
        );
        if (img.kind === 'image' || img.kind === 'gif') posterBytes = img.bytes;
      } catch {
        // Optional poster
      }
    }
    return {
      type: 'embed',
      id: mod.id,
      order: mod.order,
      embedUrl: mod.embedUrl,
      provider: mod.provider,
      width: mod.width,
      height: mod.height,
      posterBytes,
      caption: mod.caption,
      fullBleed: mod.fullBleed,
      alignment: mod.alignment,
    };
  }

  if (mod.type === 'spacer') {
    return {
      type: 'spacer',
      id: mod.id,
      order: mod.order,
      height: mod.height,
      showDivider: mod.showDivider,
      dividerColor: mod.dividerColor,
    };
  }

  return null;
}

function waitForImportReady(): Promise<void> {
  return new Promise((resolve, reject) => {
    pendingReadyResolver = resolve;
    pendingReadyRejecter = reject;
  });
}

function waitForModuleDone(): Promise<{ counts: Partial<ImportStats>; warnings: string[] }> {
  return new Promise((resolve, reject) => {
    pendingModuleResolver = resolve;
    pendingModuleRejecter = reject;
  });
}

async function runImport(): Promise<void> {
  if (!currentStudy || isImporting) return;
  hideBanner();
  saveSettings();

  const opts = readOptions();
  isImporting = true;
  cancelRequested = false;
  importBtn.disabled = true;
  fetchUrlBtn.disabled = true;
  loadCodeBtn.disabled = true;
  cancelImportBtn.disabled = false;
  progressCard.classList.remove('hidden');
  reportCard.classList.add('hidden');
  setProgress(0, currentStudy.modules.length, 'Creating case study frame…');

  try {
    const readyPromise = waitForImportReady();
    postToPlugin({
      type: 'INIT_IMPORT',
      meta: {
        id: currentStudy.id,
        url: currentStudy.url,
        title: currentStudy.title,
        author: currentStudy.author,
        canvas: currentStudy.canvas,
        totalModules: currentStudy.modules.length,
      },
      options: opts,
    });
    await readyPromise;

    const total = currentStudy.modules.length;
    for (let i = 0; i < total; i++) {
      if (cancelRequested) {
        postToPlugin({ type: 'CANCEL_IMPORT' });
        return;
      }
      const mod = currentStudy.modules[i];
      setProgress(i, total, `Importing ${i + 1}/${total}: ${mod.type.toUpperCase()}…`);
      const prepared = await prepareModule(mod, opts);
      if (!prepared) {
        setProgress(i + 1, total, `Skipped ${mod.type}`);
        continue;
      }
      const donePromise = waitForModuleDone();
      postToPlugin({ type: 'IMPORT_MODULE', index: i, module: prepared });
      await donePromise;
      setProgress(i + 1, total, `Imported ${i + 1}/${total}: ${prepared.type.toUpperCase()}`);
    }

    if (cancelRequested) {
      postToPlugin({ type: 'CANCEL_IMPORT' });
      return;
    }

    postToPlugin({ type: 'FINISH_IMPORT' });
  } catch (err) {
    isImporting = false;
    importBtn.disabled = false;
    fetchUrlBtn.disabled = false;
    loadCodeBtn.disabled = false;
    progressCard.classList.add('hidden');
    showBanner('error', `Import failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function renderReport(
  frameName: string,
  stats: ImportStats,
  warnings: string[]
): void {
  reportTitle.textContent = `Imported "${frameName}"`;
  const parts: string[] = [];
  if (stats.images) parts.push(`${stats.images} image${stats.images === 1 ? '' : 's'}`);
  if (stats.gifs) parts.push(`${stats.gifs} GIF${stats.gifs === 1 ? '' : 's'}`);
  if (stats.videos) parts.push(`${stats.videos} video${stats.videos === 1 ? '' : 's'}`);
  if (stats.videoFallbacks) parts.push(`${stats.videoFallbacks} video poster fallback${stats.videoFallbacks === 1 ? '' : 's'}`);
  if (stats.grids) parts.push(`${stats.grids} grid${stats.grids === 1 ? '' : 's'}`);
  if (stats.textBlocks) parts.push(`${stats.textBlocks} text block${stats.textBlocks === 1 ? '' : 's'}`);
  if (stats.embeds) parts.push(`${stats.embeds} embed${stats.embeds === 1 ? '' : 's'}`);
  reportSummary.textContent = parts.length > 0 ? parts.join(' · ') : 'Case study frame created.';

  reportWarnings.innerHTML = '';
  if (warnings.length > 0) {
    reportCard.className = 'banner warning';
    for (const w of warnings) {
      const li = document.createElement('li');
      li.textContent = w;
      reportWarnings.appendChild(li);
    }
    reportWarnings.classList.remove('hidden');
  } else {
    reportCard.className = 'banner success';
    reportWarnings.classList.add('hidden');
  }
  reportCard.classList.remove('hidden');
}

// Listen for messages from Figma sandbox
window.addEventListener('message', (event: MessageEvent) => {
  const msg = event.data?.pluginMessage as PluginToUiMessage | undefined;
  if (!msg) return;

  if (msg.type === 'SETTINGS_LOADED') {
    applySettings(msg.settings);
    void checkServerHealth();
    return;
  }

  if (msg.type === 'IMPORT_READY') {
    pendingReadyResolver?.();
    pendingReadyResolver = null;
    pendingReadyRejecter = null;
    return;
  }

  if (msg.type === 'MODULE_DONE') {
    pendingModuleResolver?.({ counts: msg.counts, warnings: msg.warnings });
    pendingModuleResolver = null;
    pendingModuleRejecter = null;
    return;
  }

  if (msg.type === 'IMPORT_COMPLETE') {
    isImporting = false;
    importBtn.disabled = false;
    fetchUrlBtn.disabled = false;
    loadCodeBtn.disabled = false;
    progressCard.classList.add('hidden');
    renderReport(msg.frameName, msg.stats, msg.warnings);
    return;
  }

  if (msg.type === 'IMPORT_CANCELLED') {
    isImporting = false;
    importBtn.disabled = false;
    fetchUrlBtn.disabled = false;
    loadCodeBtn.disabled = false;
    progressCard.classList.add('hidden');
    pendingReadyRejecter?.(new Error('Cancelled'));
    pendingModuleRejecter?.(new Error('Cancelled'));
    pendingReadyResolver = null;
    pendingReadyRejecter = null;
    pendingModuleResolver = null;
    pendingModuleRejecter = null;
    showBanner('warning', 'Import cancelled.');
    return;
  }

  if (msg.type === 'IMPORT_ERROR') {
    isImporting = false;
    importBtn.disabled = false;
    fetchUrlBtn.disabled = false;
    loadCodeBtn.disabled = false;
    progressCard.classList.add('hidden');
    pendingReadyRejecter?.(new Error(msg.message));
    pendingModuleRejecter?.(new Error(msg.message));
    pendingReadyResolver = null;
    pendingReadyRejecter = null;
    pendingModuleResolver = null;
    pendingModuleRejecter = null;
    showBanner('error', msg.message);
  }
});

// Wire UI events
tabLink.addEventListener('click', () => switchTab('link'));
tabCapture.addEventListener('click', () => switchTab('capture'));
serverStatusBtn.addEventListener('click', () => {
  void checkServerHealth();
});
loadCodeBtn.addEventListener('click', () => {
  void handleLoadSyncCode();
});
syncCodeInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void handleLoadSyncCode();
});
fetchUrlBtn.addEventListener('click', () => {
  void handleFetchUrl();
});
behanceUrlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void handleFetchUrl();
});
copyScriptBtn.addEventListener('click', () => {
  void copyExtractorScript();
});
parsePasteBtn.addEventListener('click', handleParsePaste);
optionsToggleBtn.addEventListener('click', () => {
  const hidden = optionsBody.classList.toggle('hidden');
  optionsChevron.textContent = hidden ? '▸' : '▾';
});
optProxyUrl.addEventListener('input', updateRelayLinks);
importBtn.addEventListener('click', () => {
  void runImport();
});
cancelImportBtn.addEventListener('click', () => {
  cancelRequested = true;
  cancelImportBtn.disabled = true;
  progressLabel.textContent = 'Cancelling…';
});

for (const input of [optWidth, optSpacing, optImages, optGifs, optVideos, optText, optEmbeds, optSlice, optProxyUrl]) {
  input.addEventListener('change', saveSettings);
}

// Initialize
updateRelayLinks();
postToPlugin({ type: 'LOAD_SETTINGS' });
void checkServerHealth();
