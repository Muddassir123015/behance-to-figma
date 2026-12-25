export type ModuleAlignment = 'left' | 'center' | 'right' | 'full';

export interface CaseStudyCanvas {
  backgroundColor: string;
  maxWidth: number;
  moduleSpacing: number;
  dividerColor?: string;
}

export interface ImageModule {
  type: 'image';
  id: string;
  order: number;
  url: string;
  fallbackUrls?: string[];
  width: number;
  height: number;
  alt?: string;
  caption?: string;
  fullBleed?: boolean;
  alignment?: ModuleAlignment;
}

export interface GifModule {
  type: 'gif';
  id: string;
  order: number;
  url: string;
  fallbackUrls?: string[];
  width: number;
  height: number;
  alt?: string;
  caption?: string;
  fullBleed?: boolean;
  alignment?: ModuleAlignment;
}

export interface VideoModule {
  type: 'video';
  id: string;
  order: number;
  url?: string;
  fallbackUrls?: string[];
  posterUrl?: string;
  embedUrl?: string;
  width: number;
  height: number;
  loop?: boolean;
  autoplay?: boolean;
  provider?: string;
  caption?: string;
  fullBleed?: boolean;
  alignment?: ModuleAlignment;
}

export type GridItemModule = ImageModule | GifModule | VideoModule;

export interface GridRow {
  items: GridItemModule[];
}

export interface GridModule {
  type: 'grid';
  id: string;
  order: number;
  gutter: number;
  rows: GridRow[];
  caption?: string;
  fullBleed?: boolean;
  alignment?: ModuleAlignment;
}

export type TextBlockRole = 'heading' | 'subheading' | 'body' | 'caption';

export interface TextBlock {
  text: string;
  role: TextBlockRole;
  align: 'LEFT' | 'CENTER' | 'RIGHT';
  color?: string;
  fontSize?: number;
  bold?: boolean;
}

export interface TextModule {
  type: 'text';
  id: string;
  order: number;
  blocks: TextBlock[];
  caption?: string;
  fullBleed?: boolean;
  alignment?: ModuleAlignment;
}

export interface EmbedModule {
  type: 'embed';
  id: string;
  order: number;
  embedUrl: string;
  provider: string;
  posterUrl?: string;
  width: number;
  height: number;
  html?: string;
  caption?: string;
  fullBleed?: boolean;
  alignment?: ModuleAlignment;
}

export interface SpacerModule {
  type: 'spacer';
  id: string;
  order: number;
  height: number;
  showDivider?: boolean;
  dividerColor?: string;
  caption?: string;
  fullBleed?: boolean;
  alignment?: ModuleAlignment;
}

export type CaseStudyModule =
  | ImageModule
  | GifModule
  | VideoModule
  | GridModule
  | TextModule
  | EmbedModule
  | SpacerModule;

export interface NormalizedCaseStudy {
  version: 'behance-to-figma-v1';
  id: string;
  url: string;
  title: string;
  author: string;
  canvas: CaseStudyCanvas;
  modules: CaseStudyModule[];
  capturedAt?: string;
}

export type ImageQuality = 'max' | 'standard';

export interface ImportOptions {
  targetWidth: number;
  moduleSpacingOverride: number | null;
  sliceTallImages: boolean;
  imageQuality?: ImageQuality;
  includeImages: boolean;
  includeGifs: boolean;
  includeVideos: boolean;
  includeText: boolean;
  includeEmbeds: boolean;
  proxyUrl: string;
}

export interface ImageSlice {
  bytes: Uint8Array;
  width: number;
  height: number;
}

export type PreparedImagePayload =
  | {
      kind: 'image';
      bytes: Uint8Array;
      width: number;
      height: number;
      sourceUrl: string;
    }
  | {
      kind: 'sliced-image';
      slices: ImageSlice[];
      totalWidth: number;
      totalHeight: number;
      sourceUrl: string;
    }
  | {
      kind: 'gif';
      bytes: Uint8Array;
      width: number;
      height: number;
      sourceUrl: string;
    };

export interface PreparedVideoPayload {
  kind: 'video';
  videoBytes?: Uint8Array;
  posterBytes?: Uint8Array;
  posterWidth?: number;
  posterHeight?: number;
  width: number;
  height: number;
  sourceUrl?: string;
  embedUrl?: string;
  provider?: string;
  errorNote?: string;
}

export type PreparedGridItem =
  | {
      id: string;
      type: 'image' | 'gif';
      width: number;
      height: number;
      caption?: string;
      alt?: string;
      asset?: PreparedImagePayload;
      errorNote?: string;
    }
  | {
      id: string;
      type: 'video';
      width: number;
      height: number;
      caption?: string;
      asset: PreparedVideoPayload;
    };

export type PreparedModule =
  | {
      type: 'image';
      id: string;
      order: number;
      caption?: string;
      fullBleed?: boolean;
      alignment?: ModuleAlignment;
      asset?: PreparedImagePayload;
      fallbackWidth: number;
      fallbackHeight: number;
      errorNote?: string;
    }
  | {
      type: 'gif';
      id: string;
      order: number;
      caption?: string;
      fullBleed?: boolean;
      alignment?: ModuleAlignment;
      asset?: PreparedImagePayload;
      fallbackWidth: number;
      fallbackHeight: number;
      errorNote?: string;
    }
  | {
      type: 'video';
      id: string;
      order: number;
      caption?: string;
      fullBleed?: boolean;
      alignment?: ModuleAlignment;
      asset: PreparedVideoPayload;
    }
  | {
      type: 'grid';
      id: string;
      order: number;
      gutter: number;
      rows: Array<{ items: PreparedGridItem[] }>;
      caption?: string;
      fullBleed?: boolean;
      alignment?: ModuleAlignment;
    }
  | {
      type: 'text';
      id: string;
      order: number;
      blocks: TextBlock[];
      caption?: string;
      fullBleed?: boolean;
      alignment?: ModuleAlignment;
    }
  | {
      type: 'embed';
      id: string;
      order: number;
      embedUrl: string;
      provider: string;
      width: number;
      height: number;
      posterBytes?: Uint8Array;
      caption?: string;
      fullBleed?: boolean;
      alignment?: ModuleAlignment;
    }
  | {
      type: 'spacer';
      id: string;
      order: number;
      height: number;
      showDivider?: boolean;
      dividerColor?: string;
    };

export interface ImportStats {
  images: number;
  gifs: number;
  videos: number;
  videoFallbacks: number;
  grids: number;
  textBlocks: number;
  embeds: number;
  spacers: number;
  skipped: number;
}

export interface ImportMeta {
  id: string;
  url: string;
  title: string;
  author: string;
  canvas: CaseStudyCanvas;
  totalModules: number;
}

export interface StoredSettings {
  targetWidth?: number;
  moduleSpacingOverride?: number | null;
  sliceTallImages?: boolean;
  imageQuality?: ImageQuality;
  includeImages?: boolean;
  includeGifs?: boolean;
  includeVideos?: boolean;
  includeText?: boolean;
  includeEmbeds?: boolean;
  proxyUrl?: string;
}

export type UiToPluginMessage =
  | { type: 'LOAD_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; settings: StoredSettings }
  | { type: 'INIT_IMPORT'; meta: ImportMeta; options: ImportOptions }
  | { type: 'IMPORT_MODULE'; index: number; module: PreparedModule }
  | { type: 'FINISH_IMPORT' }
  | { type: 'CANCEL_IMPORT' }
  | { type: 'RESIZE_UI'; width: number; height: number };

export type PluginToUiMessage =
  | { type: 'SETTINGS_LOADED'; settings: StoredSettings }
  | { type: 'IMPORT_READY'; frameId: string }
  | {
      type: 'MODULE_DONE';
      index: number;
      counts: Partial<ImportStats>;
      warnings: string[];
    }
  | {
      type: 'IMPORT_COMPLETE';
      frameId: string;
      frameName: string;
      stats: ImportStats;
      warnings: string[];
    }
  | { type: 'IMPORT_CANCELLED' }
  | { type: 'IMPORT_ERROR'; message: string };
