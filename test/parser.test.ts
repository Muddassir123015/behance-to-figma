import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeGridRowLayout,
  detectBotChallenge,
  expandHighResBehanceUrls,
  parseBehanceInput,
  parseBehanceUrl,
  scoreBehanceVariantUrl,
  summarizeCaseStudy,
} from '../src/shared/parser.ts';
import {
  generateBookmarkletHref,
  generateBrowserExtractorScript,
} from '../src/shared/bookmarklet.ts';

describe('parseBehanceUrl', () => {
  it('parses standard gallery URLs', () => {
    const res = parseBehanceUrl('https://www.behance.net/gallery/191847711/Brand-Identity?tracking_source=foo');
    assert.deepEqual(res, {
      projectId: '191847711',
      slug: 'Brand-Identity',
      normalizedUrl: 'https://www.behance.net/gallery/191847711/Brand-Identity',
    });
  });

  it('parses embed URLs', () => {
    const res = parseBehanceUrl('https://www.behance.net/embed/project/987654321');
    assert.deepEqual(res, {
      projectId: '987654321',
      slug: '',
      normalizedUrl: 'https://www.behance.net/gallery/987654321',
    });
  });

  it('rejects non-Behance URLs', () => {
    assert.equal(parseBehanceUrl('https://example.com/gallery/12345'), null);
    assert.equal(parseBehanceUrl('not a url'), null);
  });
});

describe('detectBotChallenge', () => {
  it('detects 403 and js_challenge_value HTML', () => {
    assert.equal(detectBotChallenge('<html><body>ok</body></html>', 403), true);
    assert.equal(
      detectBotChallenge(
        '<!doctype html><html><head><meta name="robots" content="noindex,nofollow"></head><body><script>document.cookie="js_challenge_value=abc";window.location.reload();</script></body></html>',
        200
      ),
      true
    );
    assert.equal(
      detectBotChallenge('<html><body><h1>My Project</h1></body></html>', 200),
      false
    );
  });
});

describe('parseBehanceInput', () => {
  it('extracts images, GIF preference, videos, multi-row grids, text, embeds, and canvas styles from #beconfig-store_state', () => {
    const storeState = {
      project: {
        project: {
          id: 555001,
          name: 'Aurora Design System',
          url: 'https://www.behance.net/gallery/555001/Aurora-Design-System',
          owner: { display_name: 'Studio North' },
          styles: {
            background: { color: '#101218' },
            spacing: { modules: { top: 24, bottom: 24 } },
          },
          modules: [
            {
              id: 1,
              type: 'image',
              sizes: {
                disp: 'https://mir-s3-cdn-cf.behance.net/disp/hero.png',
                original: 'https://mir-s3-cdn-cf.behance.net/original/hero.png',
              },
              dimensions: { original: { width: 2800, height: 1600 } },
              caption: 'Hero banner',
            },
            {
              id: 2,
              type: 'image',
              mime_type: 'image/gif',
              sizes: {
                max_1400: 'https://mir-s3-cdn-cf.behance.net/1400/motion.jpg',
                original: 'https://mir-s3-cdn-cf.behance.net/original/motion.gif',
              },
              dimensions: { original: { width: 1200, height: 800 } },
            },
            {
              id: 3,
              type: 'video',
              src: 'https://mir-s3-cdn-cf.behance.net/vbe/demo.mp4',
              width: 1280,
              height: 720,
              backup_images: {
                size_800: 'https://mir-s3-cdn-cf.behance.net/poster-800.jpg',
              },
            },
            {
              id: 4,
              type: 'media_collection',
              components: [
                {
                  src: 'https://mir-s3-cdn-cf.behance.net/grid/a.png',
                  width: 800,
                  height: 600,
                  row: 0,
                },
                {
                  src: 'https://mir-s3-cdn-cf.behance.net/grid/b.gif',
                  width: 800,
                  height: 600,
                  row: 0,
                },
                {
                  src: 'https://mir-s3-cdn-cf.behance.net/grid/c.png',
                  width: 1400,
                  height: 700,
                  row: 1,
                },
              ],
            },
            {
              id: 5,
              type: 'text',
              text: '<h2 style="text-align:center;color:#FFFFFF">Design Principles</h2><p>Crafted for <strong>clarity</strong> &amp; speed.</p>',
            },
            {
              id: 6,
              type: 'embed',
              embed: '<iframe src="https://player.vimeo.com/video/12345" width="1280" height="720"></iframe>',
            },
          ],
        },
      },
    };

    const html = `<!doctype html><html><body><script type="application/json" id="beconfig-store_state">${JSON.stringify(storeState)}</script></body></html>`;
    const study = parseBehanceInput(html);

    assert.equal(study.id, '555001');
    assert.equal(study.title, 'Aurora Design System');
    assert.equal(study.author, 'Studio North');
    assert.equal(study.canvas.backgroundColor, '#101218');
    assert.equal(study.canvas.moduleSpacing, 24);
    assert.equal(study.modules.length, 6);

    assert.equal(study.modules[0].type, 'image');
    if (study.modules[0].type === 'image') {
      assert.equal(study.modules[0].url, 'https://mir-s3-cdn-cf.behance.net/original/hero.png');
      assert.equal(study.modules[0].width, 2800);
    }

    assert.equal(study.modules[1].type, 'gif');
    if (study.modules[1].type === 'gif') {
      assert.equal(study.modules[1].url, 'https://mir-s3-cdn-cf.behance.net/original/motion.gif');
    }

    assert.equal(study.modules[2].type, 'video');
    if (study.modules[2].type === 'video') {
      assert.equal(study.modules[2].url, 'https://mir-s3-cdn-cf.behance.net/vbe/demo.mp4');
      assert.equal(study.modules[2].posterUrl, 'https://mir-s3-cdn-cf.behance.net/poster-800.jpg');
    }

    assert.equal(study.modules[3].type, 'grid');
    if (study.modules[3].type === 'grid') {
      assert.equal(study.modules[3].rows.length, 2);
      assert.equal(study.modules[3].rows[0].items.length, 2);
      assert.equal(study.modules[3].rows[0].items[1].type, 'gif');
      assert.equal(study.modules[3].rows[1].items.length, 1);
    }

    assert.equal(study.modules[4].type, 'text');
    if (study.modules[4].type === 'text') {
      assert.equal(study.modules[4].blocks.length, 2);
      assert.equal(study.modules[4].blocks[0].role, 'heading');
      assert.equal(study.modules[4].blocks[0].align, 'CENTER');
      assert.equal(study.modules[4].blocks[1].text, 'Crafted for clarity & speed.');
    }

    assert.equal(study.modules[5].type, 'embed');
    if (study.modules[5].type === 'embed') {
      assert.equal(study.modules[5].provider, 'Vimeo');
      assert.equal(study.modules[5].embedUrl, 'https://player.vimeo.com/video/12345');
    }

    const summary = summarizeCaseStudy(study);
    assert.equal(summary.images, 3);
    assert.equal(summary.gifs, 2);
    assert.equal(summary.videos, 1);
    assert.equal(summary.grids, 1);
    assert.equal(summary.text, 1);
    assert.equal(summary.embeds, 1);
  });

  it('parses __NEXT_DATA__ payloads', () => {
    const nextData = {
      props: {
        pageProps: {
          project: {
            id: 99,
            name: 'Next Case Study',
            modules: [
              { type: 'image', src: 'https://mir-s3-cdn-cf.behance.net/one.png', width: 1400, height: 900 },
            ],
          },
        },
      },
    };
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>`;
    const study = parseBehanceInput(html);
    assert.equal(study.title, 'Next Case Study');
    assert.equal(study.modules.length, 1);
  });

  it('falls back to semantic HTML extraction', () => {
    const html = `
      <html>
        <head><meta property="og:title" content="Fallback Study on Behance" /></head>
        <body style="background-color: #f4f4f5">
          <img src="https://mir-s3-cdn-cf.behance.net/slide1.jpg" width="1400" height="800" />
          <img src="https://mir-s3-cdn-cf.behance.net/anim.gif" width="800" height="600" />
          <video poster="https://mir-s3-cdn-cf.behance.net/p.jpg" width="1280" height="720">
            <source src="https://mir-s3-cdn-cf.behance.net/vbe/clip.mp4" type="video/mp4" />
          </video>
        </body>
      </html>
    `;
    const study = parseBehanceInput(html, 'https://www.behance.net/gallery/777/Fallback');
    assert.equal(study.id, '777');
    assert.equal(study.title, 'Fallback Study');
    assert.equal(study.canvas.backgroundColor, '#F4F4F5');
    assert.equal(study.modules.length, 3);
    assert.deepEqual(
      study.modules.map((m) => m.type),
      ['image', 'gif', 'video']
    );
  });

  it('validates existing behance-to-figma-v1 JSON from bookmarklet', () => {
    const payload = JSON.stringify({
      version: 'behance-to-figma-v1',
      id: '321',
      url: 'https://www.behance.net/gallery/321/Captured',
      title: 'Captured Study',
      author: 'Alex',
      canvas: { backgroundColor: '#000', maxWidth: 1400, moduleSpacing: 16 },
      modules: [
        { type: 'gif', id: 'g1', order: 0, url: 'https://mir-s3-cdn-cf.behance.net/loop.gif', width: 600, height: 600 },
      ],
    });
    const parsed = parseBehanceInput(payload);
    assert.equal(parsed.canvas.backgroundColor, '#000000');
    assert.equal(parsed.modules[0].type, 'gif');
  });

  it('extracts deeply nested GraphQL/Apollo state with __ref pointers, size_1400, and components-wrapped images', () => {
    const apolloState = {
      'ImageModule:10': {
        __typename: 'ImageModule',
        id: '10',
        type: 'image',
        components: [
          {
            sizes: {
              disp: 'https://mir-s3-cdn-cf.behance.net/project_modules/disp/hero.png',
              size_1400: 'https://mir-s3-cdn-cf.behance.net/project_modules/1400_opt/hero.png',
            },
            dimensions: { width: 1400, height: 950 },
          },
        ],
      },
      ROOT_QUERY: {
        nested: {
          project: {
            id: 254721609,
            name: 'ZIXO Banking Case Study',
            modules: [{ __ref: 'ImageModule:10' }],
          },
        },
      },
    };
    const study = parseBehanceInput(
      JSON.stringify(apolloState),
      'https://www.behance.net/gallery/254721609/ZIXO-Banking'
    );
    assert.equal(study.title, 'ZIXO Banking Case Study');
    assert.equal(study.modules.length, 1);
    assert.equal(study.modules[0].type, 'image');
    if (study.modules[0].type === 'image') {
      assert.equal(
        study.modules[0].url,
        'https://mir-s3-cdn-cf.behance.net/project_modules/source/hero.png'
      );
      assert.ok(
        study.modules[0].fallbackUrls?.includes(
          'https://mir-s3-cdn-cf.behance.net/project_modules/1400_opt/hero.png'
        )
      );
    }
  });

  it('extracts highest-resolution srcset and /project_modules/ images while skipping avatars in HTML fallback', () => {
    const html = `
      <html>
        <head><title>ZIXO on Behance</title></head>
        <body>
          <img src="https://pps.services.adobe.com/api/profile/avatars/user.jpg" width="80" height="80" />
          <img srcset="https://mir-s3-cdn-cf.behance.net/project_modules/disp/slide.png 600w, https://mir-s3-cdn-cf.behance.net/project_modules/max_1400/slide.png 1400w" width="1400" height="900" />
        </body>
      </html>
    `;
    const study = parseBehanceInput(html, 'https://www.behance.net/gallery/254721609/ZIXO');
    assert.equal(study.modules.length, 1);
    assert.equal(study.modules[0].type, 'image');
    if (study.modules[0].type === 'image') {
      assert.equal(
        study.modules[0].url,
        'https://mir-s3-cdn-cf.behance.net/project_modules/source/slide.png'
      );
      assert.ok(
        study.modules[0].fallbackUrls?.includes(
          'https://mir-s3-cdn-cf.behance.net/project_modules/max_1400/slide.png'
        )
      );
    }
  });
});

describe('Behance high-res URL upgrade', () => {
  it('ranks variants accurately and expands low-res URLs to source/4K with original fallback', () => {
    assert.ok(
      scoreBehanceVariantUrl('https://mir-s3-cdn-cf.behance.net/project_modules/source/a.png') >
        scoreBehanceVariantUrl('https://mir-s3-cdn-cf.behance.net/project_modules/max_3840/a.png')
    );
    assert.ok(
      scoreBehanceVariantUrl('https://mir-s3-cdn-cf.behance.net/project_modules/1400/a.png') >
        scoreBehanceVariantUrl('https://mir-s3-cdn-cf.behance.net/project_modules/1400_opt_1/a.png')
    );

    const upgraded = expandHighResBehanceUrls([
      'https://mir-s3-cdn-cf.behance.net/project_modules/disp/abc.jpg',
    ]);
    assert.deepEqual(upgraded, [
      'https://mir-s3-cdn-cf.behance.net/project_modules/source/abc.jpg',
      'https://mir-s3-cdn-cf.behance.net/project_modules/max_3840/abc.jpg',
      'https://mir-s3-cdn-cf.behance.net/project_modules/fs/abc.jpg',
      'https://mir-s3-cdn-cf.behance.net/project_modules/2800_opt_1/abc.jpg',
      'https://mir-s3-cdn-cf.behance.net/project_modules/max_1920/abc.jpg',
      'https://mir-s3-cdn-cf.behance.net/project_modules/1400/abc.jpg',
      'https://mir-s3-cdn-cf.behance.net/project_modules/disp/abc.jpg',
    ]);

    const gifUpgraded = expandHighResBehanceUrls([
      'https://mir-s3-cdn-cf.behance.net/project_modules/disp/loop.gif',
    ]);
    assert.deepEqual(gifUpgraded, [
      'https://mir-s3-cdn-cf.behance.net/project_modules/source/loop.gif',
      'https://mir-s3-cdn-cf.behance.net/project_modules/original/loop.gif',
      'https://mir-s3-cdn-cf.behance.net/project_modules/disp/loop.gif',
    ]);

    const nonBehance = expandHighResBehanceUrls(['https://example.com/photo.jpg']);
    assert.deepEqual(nonBehance, ['https://example.com/photo.jpg']);
  });
});

describe('computeGridRowLayout', () => {
  it('fills containerWidth exactly with matching row height and zero rounding drift', () => {
    const layouts = computeGridRowLayout(
      [
        { width: 1600, height: 900 },
        { width: 800, height: 900 },
        { width: 1000, height: 1000 },
      ],
      1400,
      10
    );
    assert.equal(layouts.length, 3);
    const totalWidth = layouts.reduce((acc, cell) => acc + cell.width, 0) + 10 * 2;
    assert.equal(totalWidth, 1400);
    assert.equal(layouts[0].height, layouts[1].height);
    assert.equal(layouts[1].height, layouts[2].height);
  });
});

describe('bookmarklet generator', () => {
  it('generates valid extractor script and javascript: href', () => {
    const script = generateBrowserExtractorScript('http://localhost:4317/');
    assert.ok(script.includes('http://localhost:4317'));
    assert.ok(script.includes('/api/capture'));
    assert.ok(script.includes('behance-to-figma-v1'));

    const href = generateBookmarkletHref('http://localhost:4317');
    assert.ok(href.startsWith('javascript:'));
  });
});
