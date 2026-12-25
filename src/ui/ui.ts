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
  expandHighResBehanceUrls,
  parseBehanceInput,
  parseBehanceUrl,
  summarizeCaseStudy,
} from '../shared/parser.ts';
import type {
  CaseStudyModule,
  GridItemModule,
  ImageQuality,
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
const primaryView = $<HTMLElement>('primaryView');
const manualView = $<HTMLElement>('manualView');
const smartInput = $<HTMLInputElement>('smartInput');
const modePill = $<HTMLSpanElement>('modePill');
const loadBtn = $<HTMLButtonElement>('loadBtn');
const openManualBtn = $<HTMLButtonElement>('openManualBtn');
const backManualBtn = $<HTMLButtonElement>('backManualBtn');
const copyScriptBtn = $<HTMLButtonElement>('copyScriptBtn');
const bookmarkletLink = $<HTMLAnchorElement>('bookmarkletLink');
const pasteInput = $<HTMLTextAreaElement>('pasteInput');
const parsePasteBtn = $<HTMLButtonElement>('parsePasteBtn');
const statusBanner = $<HTMLDivElement>('statusBanner');
const statusBannerText = $<HTMLSpanElement>('statusBannerText');
const bannerActionBtn = $<HTMLButtonElement>('bannerActionBtn');
const previewCard = $<HTMLElement>('previewCard');
const studyTitle = $<HTMLDivElement>('studyTitle');
const studyMeta = $<HTMLDivElement>('studyMeta');
const swatchBox = $<HTMLSpanElement>('swatchBox');
const optionsToggleBtn = $<HTMLButtonElement>('optionsToggleBtn');
const optionsChevron = $<HTMLSpanElement>('optionsChevron');
const optionsBody = $<HTMLDivElement>('optionsBody');
const optWidth = $<HTMLInputElement>('optWidth');
const optSpacing = $<HTMLInputElement>('optSpacing');
const optQuality = $<HTMLSelectElement>('optQuality');
const optImages = $<HTMLInputElement>('optImages');
const optGifs = $<HTMLInputElement>('optGifs');
const optVideos = $<HTMLInputElement>('optVideos');
const optText = $<HTMLInputElement>('optText');
const optEmbeds = $<HTMLInputElement>('optEmbeds');
const optSlice = $<HTMLInputElement>('optSlice');
const importBtn = $<HTMLButtonElement>('importBtn');
const progressCard = $<HTMLElement>('progressCard');
const progressLabel = $<HTMLSpanElement>('progressLabel');
const progressPct = $<HTMLSpanElement>('progressPct');
const progressFill = $<HTMLDivElement>('progressFill');
const cancelImportBtn = $<HTMLButtonElement>('cancelImportBtn');
const reportCard = $<HTMLElement>('reportCard');
const reportTitle = $<HTMLDivElement>('reportTitle');
const reportSummary = $<HTMLDivElement>('reportSummary');
const reportWarnWrap = $<HTMLDetailsElement>('reportWarnWrap');
const reportWarnCount = $<HTMLElement>('reportWarnCount');
const reportWarnings = $<HTMLUListElement>('reportWarnings');
const resetBtn = $<HTMLButtonElement>('resetBtn');
const privacyLink = $<HTMLAnchorElement>('privacyLink');

let currentStudy: NormalizedCaseStudy | null = null;
let isImporting = false;
let cancelRequested = false;
let pendingReadyResolver: (() => void) | null = null;
let pendingReadyRejecter: ((err: Error) => void) | null = null;
let pendingModuleResolver: ((res: { counts: Partial<ImportStats>; warnings: string[] }) => void) | null = null;
let pendingModuleRejecter: ((err: Error) => void) | null = null;
let serverOnline = false;

type SmartInputMode = 'code' | 'url' | 'raw' | null;

function postToPlugin(msg: UiToPluginMessage): void {
  parent.postMessage({ pluginMessage: msg }, '*');
}

function detectInputMode(raw: string): SmartInputMode {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[' ) || trimmed.startsWith('<')) return 'raw';
  if (parseBehanceUrl(trimmed)) return 'url';
  if (normalizeSyncCode(trimmed)) return 'code';
  return null;
}

function updateInputModeIndicator(): SmartInputMode {
  const mode = detectInputMode(smartInput.value);
  smartInput.classList.toggle('is-code', mode === 'code');
  if (!mode) {
    modePill.classList.add('hidden');
    loadBtn.textContent = 'Load Case Study';
  } else if (mode === 'code') {
    modePill.textContent = 'Sync Code';
    modePill.classList.remove('hidden');
    loadBtn.textContent = 'Load from Sync Code';
  } else if (mode === 'url') {
    modePill.textContent = 'Behance URL';
    modePill.classList.remove('hidden');
    loadBtn.textContent = 'Fetch from URL';
  } else {
    modePill.textContent = 'Capture Data';
    modePill.classList.remove('hidden');
    loadBtn.textContent = 'Parse & Preview';
  }
  return mode;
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

function setManualMode(open: boolean): void {
  primaryView.classList.toggle('hidden', open);
  manualView.classList.toggle('hidden', !open);
  hideBanner();
}

function updateRelayLinks(): void {
  const proxyUrl = normalizeProxyUrl(DEFAULT_WORKER_URL);
  bookmarkletLink.href = generateBookmarkletHref(proxyUrl);
  bookmarkletLink.title = 'Drag to your bookmarks bar';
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
    imageQuality: (optQuality.value === 'standard' ? 'standard' : 'max') as ImageQuality,
    includeImages: optImages.checked,
    includeGifs: optGifs.checked,
    includeVideos: optVideos.checked,
    includeText: optText.checked,
    includeEmbeds: optEmbeds.checked,
    proxyUrl: normalizeProxyUrl(DEFAULT_WORKER_URL),
  };
}

function saveSettings(): void {
  const opts = readOptions();
  const settings: StoredSettings = {
    targetWidth: opts.targetWidth,
    moduleSpacingOverride: opts.moduleSpacingOverride,
    sliceTallImages: opts.sliceTallImages,
    imageQuality: opts.imageQuality,
    includeImages: opts.includeImages,
    includeGifs: opts.includeGifs,
    includeVideos: opts.includeVideos,
    includeText: opts.includeText,
    includeEmbeds: opts.includeEmbeds,
  };
  postToPlugin({ type: 'SAVE_SETTINGS', settings });
}

function applySettings(s: StoredSettings): void {
  if (typeof s.targetWidth === 'number') optWidth.value = String(s.targetWidth);
  if (s.moduleSpacingOverride !== undefined && s.moduleSpacingOverride !== null) {
    optSpacing.value = String(s.moduleSpacingOverride);
  }
  if (typeof s.sliceTallImages === 'boolean') optSlice.checked = s.sliceTallImages;
  if (s.imageQuality === 'max' || s.imageQuality === 'standard') optQuality.value = s.imageQuality;
  if (typeof s.includeImages === 'boolean') optImages.checked = s.includeImages;
  if (typeof s.includeGifs === 'boolean') optGifs.checked = s.includeGifs;
  if (typeof s.includeVideos === 'boolean') optVideos.checked = s.includeVideos;
  if (typeof s.includeText === 'boolean') optText.checked = s.includeText;
  if (typeof s.includeEmbeds === 'boolean') optEmbeds.checked = s.includeEmbeds;
  updateRelayLinks();
}

async function checkServerHealth(): Promise<boolean> {
  const base = normalizeProxyUrl(DEFAULT_WORKER_URL);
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
  serverStatusText.textContent = serverOnline ? 'Online' : 'Offline';
  serverStatusBtn.title = serverOnline
    ? 'Relay online — click to refresh'
    : 'Relay offline — click to retry';
  return serverOnline;
}

function formatStatsLine(study: NormalizedCaseStudy): string {
  const s = summarizeCaseStudy(study);
  const parts: string[] = [];
  if (s.images) parts.push(`${s.images} img`);
  if (s.gifs) parts.push(`${s.gifs} GIF`);
  if (s.videos) parts.push(`${s.videos} video`);
  if (s.grids) parts.push(`${s.grids} grid`);
  if (s.text) parts.push(`${s.text} text`);
  if (s.embeds) parts.push(`${s.embeds} embed`);
  return parts.length ? parts.join(' · ') : `${study.modules.length} modules`;
}

function renderPreview(study: NormalizedCaseStudy): void {
  currentStudy = study;
  studyTitle.textContent = study.title;
  studyMeta.textContent = `${study.author} · ${formatStatsLine(study)}`;
  swatchBox.style.backgroundColor = study.canvas.backgroundColor;

  previewCard.classList.remove('hidden');
  reportCard.classList.add('hidden');
  progressCard.classList.add('hidden');
  importBtn.disabled = study.modules.length === 0;
}

async function loadFromSyncCode(rawCode: string): Promise<void> {
  const code = normalizeSyncCode(rawCode);
  if (!code) {
    showBanner('error', 'Enter a valid 6-character Sync Code (e.g. K7X-4M9).');
    return;
  }

  loadBtn.disabled = true;
  loadBtn.textContent = 'Loading…';

  try {
    const opts = readOptions();
    const res = await fetch(`${opts.proxyUrl}/api/capture/${encodeURIComponent(code)}`);
    const data = (await res.json()) as {
      ok: boolean;
      message?: string;
      caseStudy?: NormalizedCaseStudy;
    };

    if (!res.ok || !data.ok || !data.caseStudy) {
      showBanner('warning', data.message ?? 'Sync Code not found or expired (codes last 10 min).');
      return;
    }

    setManualMode(false);
    renderPreview(data.caseStudy);
  } catch (err) {
    showBanner(
      'error',
      `Could not reach relay (${err instanceof Error ? err.message : String(err)}).`,
      'Paste JSON instead',
      () => setManualMode(true)
    );
  } finally {
    loadBtn.disabled = false;
    updateInputModeIndicator();
  }
}

async function loadFromBehanceUrl(rawUrl: string): Promise<void> {
  const parsed = parseBehanceUrl(rawUrl);
  if (!parsed) {
    showBanner('error', 'Paste a valid Behance gallery URL or 6-character Sync Code.');
    return;
  }

  loadBtn.disabled = true;
  loadBtn.textContent = 'Fetching…';

  try {
    const opts = readOptions();
    const online = await checkServerHealth();
    if (!online) {
      showBanner(
        'warning',
        'Relay is offline. Capture with the Chrome Extension or Bookmarklet instead.',
        'Open Manual Capture',
        () => setManualMode(true)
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
          'Behance asked for browser verification. Use the Chrome Extension or Bookmarklet for a 1-click Sync Code.',
          'Bookmarklet / Paste',
          () => setManualMode(true)
        );
      } else {
        showBanner('error', data.message ?? 'Could not fetch this case study.');
      }
      return;
    }

    if (data.caseStudy.modules.length === 0) {
      showBanner(
        'warning',
        'No modules found on direct fetch. Capture from your open browser tab instead.',
        'Bookmarklet / Paste',
        () => setManualMode(true)
      );
    }
    renderPreview(data.caseStudy);
  } catch (err) {
    showBanner('error', `Fetch failed: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    loadBtn.disabled = false;
    updateInputModeIndicator();
  }
}

async function handleSmartSubmit(): Promise<void> {
  hideBanner();
  const raw = smartInput.value.trim();
  const mode = detectInputMode(raw);
  if (!mode) {
    showBanner('error', 'Paste a 6-character Sync Code (e.g. K7X-4M9) or a Behance gallery URL.');
    return;
  }
  if (mode === 'code') {
    await loadFromSyncCode(raw);
    return;
  }
  if (mode === 'url') {
    await loadFromBehanceUrl(raw);
    return;
  }
  try {
    const study = parseBehanceInput(raw);
    renderPreview(study);
  } catch (err) {
    showBanner('error', err instanceof Error ? err.message : 'Could not parse pasted content.');
  }
}

async function copyExtractorScript(): Promise<void> {
  const opts = readOptions();
  const script = generateBrowserExtractorScript(opts.proxyUrl);
  try {
    await navigator.clipboard.writeText(script);
  } catch {
    const tmp = document.createElement('textarea');
    tmp.value = script;
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand('copy');
    tmp.remove();
  }
  copyScriptBtn.textContent = 'Copied ✓';
  setTimeout(() => {
    copyScriptBtn.textContent = 'Copy Script';
  }, 1800);
  showBanner('success', 'Script copied — paste in DevTools Console on your Behance tab.');
}

function handleParsePaste(): void {
  hideBanner();
  const raw = pasteInput.value.trim();
  if (!raw) {
    showBanner('error', 'Paste extracted JSON or Behance HTML first.');
    return;
  }
  try {
    const study = parseBehanceInput(raw, smartInput.value.trim() || undefined);
    setManualMode(false);
    renderPreview(study);
  } catch (err) {
    showBanner('error', err instanceof Error ? err.message : 'Failed to parse content.');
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
    const candidateUrls = expandHighResBehanceUrls(
      [item.url, ...(item.fallbackUrls ?? [])],
      opts.imageQuality ?? 'max'
    );
    const fetched = await fetchMediaBytes(candidateUrls, opts.proxyUrl, true);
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
      const candidateUrls = expandHighResBehanceUrls(
        [mod.url, ...(mod.fallbackUrls ?? [])],
        opts.imageQuality ?? 'max'
      );
      const fetched = await fetchMediaBytes(candidateUrls, opts.proxyUrl, true);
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
  loadBtn.disabled = true;
  cancelImportBtn.disabled = false;
  previewCard.classList.add('hidden');
  progressCard.classList.remove('hidden');
  reportCard.classList.add('hidden');
  setProgress(0, currentStudy.modules.length, 'Creating frame…');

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
      setProgress(i, total, `Importing ${i + 1} of ${total} · ${mod.type}`);
      const prepared = await prepareModule(mod, opts);
      if (!prepared) {
        setProgress(i + 1, total, `Skipped ${mod.type}`);
        continue;
      }
      const donePromise = waitForModuleDone();
      postToPlugin({ type: 'IMPORT_MODULE', index: i, module: prepared });
      await donePromise;
      setProgress(i + 1, total, `Imported ${i + 1} of ${total}`);
    }

    if (cancelRequested) {
      postToPlugin({ type: 'CANCEL_IMPORT' });
      return;
    }

    postToPlugin({ type: 'FINISH_IMPORT' });
  } catch (err) {
    isImporting = false;
    importBtn.disabled = false;
    loadBtn.disabled = false;
    progressCard.classList.add('hidden');
    previewCard.classList.remove('hidden');
    showBanner('error', `Import failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function renderReport(
  frameName: string,
  stats: ImportStats,
  warnings: string[]
): void {
  reportTitle.textContent = frameName.replace(/^Behance\s*—\s*/i, '');
  const parts: string[] = [];
  if (stats.images) parts.push(`${stats.images} img`);
  if (stats.gifs) parts.push(`${stats.gifs} GIF`);
  if (stats.videos) parts.push(`${stats.videos} video`);
  if (stats.videoFallbacks) parts.push(`${stats.videoFallbacks} poster`);
  if (stats.grids) parts.push(`${stats.grids} grid`);
  if (stats.textBlocks) parts.push(`${stats.textBlocks} text`);
  if (stats.embeds) parts.push(`${stats.embeds} embed`);
  reportSummary.textContent = parts.length ? parts.join(' · ') : 'Imported to canvas';

  reportWarnings.innerHTML = '';
  if (warnings.length > 0) {
    reportWarnCount.textContent = `${warnings.length} note${warnings.length === 1 ? '' : 's'}`;
    for (const w of warnings) {
      const li = document.createElement('li');
      li.textContent = w;
      reportWarnings.appendChild(li);
    }
    reportWarnWrap.classList.remove('hidden');
  } else {
    reportWarnWrap.classList.add('hidden');
  }
  reportCard.classList.remove('hidden');
}

function resetFlow(): void {
  currentStudy = null;
  smartInput.value = '';
  pasteInput.value = '';
  updateInputModeIndicator();
  hideBanner();
  previewCard.classList.add('hidden');
  progressCard.classList.add('hidden');
  reportCard.classList.add('hidden');
  setManualMode(false);
  smartInput.focus();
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
    loadBtn.disabled = false;
    progressCard.classList.add('hidden');
    renderReport(msg.frameName, msg.stats, msg.warnings);
    return;
  }

  if (msg.type === 'IMPORT_CANCELLED') {
    isImporting = false;
    importBtn.disabled = false;
    loadBtn.disabled = false;
    progressCard.classList.add('hidden');
    if (currentStudy) previewCard.classList.remove('hidden');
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
    loadBtn.disabled = false;
    progressCard.classList.add('hidden');
    if (currentStudy) previewCard.classList.remove('hidden');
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
serverStatusBtn.addEventListener('click', () => {
  void checkServerHealth();
});
smartInput.addEventListener('input', () => {
  updateInputModeIndicator();
});
smartInput.addEventListener('paste', () => {
  setTimeout(() => {
    const mode = updateInputModeIndicator();
    if (mode === 'code' && !isImporting) {
      void loadFromSyncCode(smartInput.value);
    }
  }, 20);
});
smartInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void handleSmartSubmit();
});
loadBtn.addEventListener('click', () => {
  void handleSmartSubmit();
});
openManualBtn.addEventListener('click', () => setManualMode(true));
backManualBtn.addEventListener('click', () => setManualMode(false));
copyScriptBtn.addEventListener('click', () => {
  void copyExtractorScript();
});
parsePasteBtn.addEventListener('click', handleParsePaste);
optionsToggleBtn.addEventListener('click', () => {
  const hidden = optionsBody.classList.toggle('hidden');
  optionsChevron.textContent = hidden ? '▸' : '▾';
  optionsToggleBtn.setAttribute('aria-expanded', String(!hidden));
});
importBtn.addEventListener('click', () => {
  void runImport();
});
cancelImportBtn.addEventListener('click', () => {
  cancelRequested = true;
  cancelImportBtn.disabled = true;
  progressLabel.textContent = 'Cancelling…';
});
resetBtn.addEventListener('click', resetFlow);

for (const input of [optWidth, optSpacing, optImages, optGifs, optVideos, optText, optEmbeds, optSlice, optQuality]) {
  input.addEventListener('change', saveSettings);
}

// Initialize
updateRelayLinks();
updateInputModeIndicator();
postToPlugin({ type: 'LOAD_SETTINGS' });
void checkServerHealth();
