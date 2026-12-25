import {
  appendPreparedModule,
  createCaseStudyRootFrame,
  type FigmaBuilderAPI,
  type FrameLike,
} from './builder.ts';
import type {
  ImportOptions,
  ImportStats,
  PluginToUiMessage,
  StoredSettings,
  UiToPluginMessage,
} from '../shared/types.ts';

const SETTINGS_KEY = 'behance_to_figma_settings_v1';

figma.showUI(__html__, {
  width: 420,
  height: 640,
  themeColors: true,
});

let activeRootFrame: FrameLike | null = null;
let activeOptions: ImportOptions | null = null;
let activeCanvasBg = '#FFFFFF';
let activeStats: ImportStats = emptyStats();
let activeWarnings: string[] = [];

function emptyStats(): ImportStats {
  return {
    images: 0,
    gifs: 0,
    videos: 0,
    videoFallbacks: 0,
    grids: 0,
    textBlocks: 0,
    embeds: 0,
    spacers: 0,
    skipped: 0,
  };
}

function send(msg: PluginToUiMessage): void {
  figma.ui.postMessage(msg);
}

function mergeStats(target: ImportStats, delta: Partial<ImportStats>): void {
  target.images += delta.images ?? 0;
  target.gifs += delta.gifs ?? 0;
  target.videos += delta.videos ?? 0;
  target.videoFallbacks += delta.videoFallbacks ?? 0;
  target.grids += delta.grids ?? 0;
  target.textBlocks += delta.textBlocks ?? 0;
  target.embeds += delta.embeds ?? 0;
  target.spacers += delta.spacers ?? 0;
  target.skipped += delta.skipped ?? 0;
}

figma.ui.onmessage = async (msg: UiToPluginMessage) => {
  try {
    if (msg.type === 'LOAD_SETTINGS') {
      const stored = (await figma.clientStorage.getAsync(SETTINGS_KEY)) as StoredSettings | undefined;
      send({ type: 'SETTINGS_LOADED', settings: stored ?? {} });
      return;
    }

    if (msg.type === 'SAVE_SETTINGS') {
      await figma.clientStorage.setAsync(SETTINGS_KEY, msg.settings);
      return;
    }

    if (msg.type === 'RESIZE_UI') {
      figma.ui.resize(
        Math.max(320, Math.min(800, Math.round(msg.width))),
        Math.max(400, Math.min(900, Math.round(msg.height)))
      );
      return;
    }

    if (msg.type === 'INIT_IMPORT') {
      activeStats = emptyStats();
      activeWarnings = [];
      activeOptions = msg.options;
      activeCanvasBg = msg.meta.canvas.backgroundColor || '#FFFFFF';
      activeRootFrame = createCaseStudyRootFrame(
        figma as unknown as FigmaBuilderAPI,
        msg.meta,
        msg.options
      );
      send({ type: 'IMPORT_READY', frameId: activeRootFrame.id ?? '' });
      return;
    }

    if (msg.type === 'IMPORT_MODULE') {
      if (!activeRootFrame || !activeOptions) {
        send({ type: 'IMPORT_ERROR', message: 'Import session not initialized.' });
        return;
      }
      const result = await appendPreparedModule(
        figma as unknown as FigmaBuilderAPI,
        activeRootFrame,
        msg.module,
        activeOptions,
        activeCanvasBg
      );
      mergeStats(activeStats, result.counts);
      activeWarnings.push(...result.warnings);
      send({
        type: 'MODULE_DONE',
        index: msg.index,
        counts: result.counts,
        warnings: result.warnings,
      });
      return;
    }

    if (msg.type === 'FINISH_IMPORT') {
      if (!activeRootFrame) {
        send({ type: 'IMPORT_ERROR', message: 'No active import frame to finalize.' });
        return;
      }
      const finalized = activeRootFrame;
      figma.currentPage.selection = [finalized as unknown as SceneNode];
      figma.viewport.scrollAndZoomIntoView([finalized as unknown as SceneNode]);
      const summary = `${activeStats.images} imgs, ${activeStats.gifs} GIFs, ${activeStats.videos} videos`;
      figma.notify(`Imported "${finalized.name}" (${summary})`);
      send({
        type: 'IMPORT_COMPLETE',
        frameId: finalized.id ?? '',
        frameName: finalized.name,
        stats: activeStats,
        warnings: activeWarnings,
      });
      activeRootFrame = null;
      activeOptions = null;
      return;
    }

    if (msg.type === 'CANCEL_IMPORT') {
      activeRootFrame = null;
      activeOptions = null;
      send({ type: 'IMPORT_CANCELLED' });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    send({ type: 'IMPORT_ERROR', message });
    figma.notify(`Behance import error: ${message}`, { error: true });
  }
};
