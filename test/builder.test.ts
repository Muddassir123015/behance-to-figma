import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  appendPreparedModule,
  createCaseStudyRootFrame,
  hexToRgb,
  type FigmaBuilderAPI,
  type FrameLike,
  type RectangleLike,
  type SceneNodeLike,
  type TextLike,
} from '../src/plugin/builder.ts';
import type { ImportOptions } from '../src/shared/types.ts';

function createMockFigma(videoShouldFail = false): {
  api: FigmaBuilderAPI;
  createdImages: Uint8Array[];
  createdVideos: Uint8Array[];
} {
  let idSeq = 1;
  const createdImages: Uint8Array[] = [];
  const createdVideos: Uint8Array[] = [];
  const pageChildren: SceneNodeLike[] = [];

  const makeBase = (name: string) => ({
    id: `node-${idSeq++}`,
    name,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    resize(w: number, h: number) {
      this.width = w;
      this.height = h;
    },
  });

  const api: FigmaBuilderAPI = {
    currentPage: {
      children: pageChildren,
      selection: [],
      appendChild(node: SceneNodeLike) {
        pageChildren.push(node);
      },
    },
    createFrame(): FrameLike {
      const children: SceneNodeLike[] = [];
      return {
        ...makeBase('Frame'),
        type: 'FRAME',
        layoutMode: 'NONE',
        primaryAxisSizingMode: 'AUTO',
        counterAxisSizingMode: 'AUTO',
        primaryAxisAlignItems: 'MIN',
        counterAxisAlignItems: 'MIN',
        itemSpacing: 0,
        paddingTop: 0,
        paddingRight: 0,
        paddingBottom: 0,
        paddingLeft: 0,
        fills: [],
        cornerRadius: 0,
        clipsContent: false,
        children,
        appendChild(child: SceneNodeLike) {
          children.push(child);
        },
      };
    },
    createRectangle(): RectangleLike {
      return {
        ...makeBase('Rectangle'),
        type: 'RECTANGLE',
        fills: [],
        cornerRadius: 0,
      };
    },
    createText(): TextLike {
      return {
        ...makeBase('Text'),
        type: 'TEXT',
        fontName: { family: 'Inter', style: 'Regular' },
        fontSize: 16,
        characters: '',
        textAlignHorizontal: 'LEFT',
        textAutoResize: 'HEIGHT',
        fills: [],
        setRangeHyperlink() {},
      };
    },
    createImage(data: Uint8Array) {
      createdImages.push(data);
      return { hash: `img-hash-${createdImages.length}` };
    },
    async createVideoAsync(data: Uint8Array) {
      if (videoShouldFail) {
        throw new Error('Video upload is only available on paid teams.');
      }
      createdVideos.push(data);
      return { hash: `vid-hash-${createdVideos.length}` };
    },
    async loadFontAsync() {},
  };

  return { api, createdImages, createdVideos };
}

const DEFAULT_OPTIONS: ImportOptions = {
  targetWidth: 1400,
  moduleSpacingOverride: null,
  sliceTallImages: true,
  includeImages: true,
  includeGifs: true,
  includeVideos: true,
  includeText: true,
  includeEmbeds: true,
  proxyUrl: 'http://localhost:4317',
};

describe('Figma builder', () => {
  it('converts hex colors accurately', () => {
    const rgb = hexToRgb('#1769FF');
    assert.ok(Math.abs(rgb.r - 0x17 / 255) < 0.01);
    assert.ok(Math.abs(rgb.g - 0x69 / 255) < 0.01);
    assert.ok(Math.abs(rgb.b - 1) < 0.01);
  });

  it('builds root frame, preserves raw GIF bytes, slices tall images, creates native videos, grids, and text in order', async () => {
    const { api, createdImages, createdVideos } = createMockFigma(false);
    const root = createCaseStudyRootFrame(
      api,
      {
        id: '101',
        url: 'https://www.behance.net/gallery/101/Test',
        title: 'Test Case Study',
        author: 'Tester',
        canvas: { backgroundColor: '#101014', maxWidth: 1400, moduleSpacing: 24 },
        totalModules: 5,
      },
      DEFAULT_OPTIONS
    );

    assert.equal(root.name, 'Behance — Test Case Study');
    assert.equal(root.layoutMode, 'VERTICAL');
    assert.equal(root.itemSpacing, 24);
    assert.equal(root.width, 1400);

    // 1. Sliced tall image
    const sliceRes = await appendPreparedModule(
      api,
      root,
      {
        type: 'image',
        id: 'img-1',
        order: 0,
        fallbackWidth: 1400,
        fallbackHeight: 6200,
        asset: {
          kind: 'sliced-image',
          slices: [
            { bytes: new Uint8Array([1, 2, 3]), width: 1400, height: 4000 },
            { bytes: new Uint8Array([4, 5, 6]), width: 1400, height: 2200 },
          ],
          totalWidth: 1400,
          totalHeight: 6200,
          sourceUrl: 'https://mir-s3-cdn-cf.behance.net/tall.png',
        },
      },
      DEFAULT_OPTIONS,
      '#101014'
    );
    assert.equal(sliceRes.counts.images, 1);
    const sliceWrapper = root.children[0] as FrameLike;
    assert.equal(sliceWrapper.type, 'FRAME');
    assert.equal(sliceWrapper.children.length, 2);

    // 2. Animated GIF (raw bytes preserved verbatim)
    const rawGif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x20, 0x03, 0x58, 0x02]);
    const gifRes = await appendPreparedModule(
      api,
      root,
      {
        type: 'gif',
        id: 'gif-1',
        order: 1,
        fallbackWidth: 800,
        fallbackHeight: 600,
        asset: {
          kind: 'gif',
          bytes: rawGif,
          width: 800,
          height: 600,
          sourceUrl: 'https://mir-s3-cdn-cf.behance.net/loop.gif',
        },
      },
      DEFAULT_OPTIONS,
      '#101014'
    );
    assert.equal(gifRes.counts.gifs, 1);
    assert.strictEqual(createdImages[2], rawGif);

    // 3. Native Video
    const rawVideo = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]);
    const vidRes = await appendPreparedModule(
      api,
      root,
      {
        type: 'video',
        id: 'vid-1',
        order: 2,
        asset: {
          kind: 'video',
          videoBytes: rawVideo,
          width: 1280,
          height: 720,
          sourceUrl: 'https://mir-s3-cdn-cf.behance.net/vbe/clip.mp4',
        },
      },
      DEFAULT_OPTIONS,
      '#101014'
    );
    assert.equal(vidRes.counts.videos, 1);
    assert.equal(createdVideos.length, 1);
    const vidNode = root.children[2] as RectangleLike;
    assert.equal(vidNode.fills[0].type, 'VIDEO');

    // 4. Multi-column Photo Grid
    const gridRes = await appendPreparedModule(
      api,
      root,
      {
        type: 'grid',
        id: 'grid-1',
        order: 3,
        gutter: 10,
        rows: [
          {
            items: [
              {
                id: 'g1',
                type: 'image',
                width: 800,
                height: 600,
                asset: {
                  kind: 'image',
                  bytes: new Uint8Array([9, 9]),
                  width: 800,
                  height: 600,
                  sourceUrl: 'https://mir-s3-cdn-cf.behance.net/g1.png',
                },
              },
              {
                id: 'g2',
                type: 'image',
                width: 800,
                height: 600,
                asset: {
                  kind: 'image',
                  bytes: new Uint8Array([8, 8]),
                  width: 800,
                  height: 600,
                  sourceUrl: 'https://mir-s3-cdn-cf.behance.net/g2.png',
                },
              },
            ],
          },
        ],
      },
      DEFAULT_OPTIONS,
      '#101014'
    );
    assert.equal(gridRes.counts.grids, 1);
    assert.equal(gridRes.counts.images, 2);
    const gridFrame = root.children[3] as FrameLike;
    const rowFrame = gridFrame.children[0] as FrameLike;
    assert.equal(rowFrame.layoutMode, 'HORIZONTAL');
    assert.equal(rowFrame.children.length, 2);
    assert.equal(rowFrame.children[0].width + rowFrame.children[1].width + 10, 1400);

    // 5. Text module
    const txtRes = await appendPreparedModule(
      api,
      root,
      {
        type: 'text',
        id: 'txt-1',
        order: 4,
        blocks: [
          { text: 'Project Overview', role: 'heading', align: 'CENTER' },
          { text: 'Body description copy.', role: 'body', align: 'LEFT' },
        ],
      },
      DEFAULT_OPTIONS,
      '#101014'
    );
    assert.equal(txtRes.counts.textBlocks, 2);
    assert.equal(root.children.length, 5);
  });

  it('gracefully falls back to poster frame when createVideoAsync fails on Starter plan', async () => {
    const { api, createdImages } = createMockFigma(true);
    const root = createCaseStudyRootFrame(
      api,
      {
        id: '102',
        url: 'https://www.behance.net/gallery/102/Starter',
        title: 'Starter Video Fallback',
        author: 'Tester',
        canvas: { backgroundColor: '#FFFFFF', maxWidth: 1400, moduleSpacing: 0 },
        totalModules: 1,
      },
      DEFAULT_OPTIONS
    );

    const posterBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const res = await appendPreparedModule(
      api,
      root,
      {
        type: 'video',
        id: 'vid-starter',
        order: 0,
        asset: {
          kind: 'video',
          videoBytes: new Uint8Array([0, 0, 0, 1]),
          posterBytes,
          width: 1280,
          height: 720,
          sourceUrl: 'https://mir-s3-cdn-cf.behance.net/vbe/demo.mp4',
          provider: 'Behance',
        },
      },
      DEFAULT_OPTIONS,
      '#FFFFFF'
    );

    assert.equal(res.counts.videoFallbacks, 1);
    assert.equal(res.counts.videos ?? 0, 0);
    assert.equal(res.warnings.length, 1);
    assert.match(res.warnings[0], /poster frame fallback/i);
    assert.strictEqual(createdImages[0], posterBytes);
    assert.equal(root.children[0].type, 'FRAME');
    assert.ok(root.children[0].name.includes('Poster Fallback'));
  });
});
