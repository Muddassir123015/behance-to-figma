/**
 * Self-contained page extractor injected into the active Behance gallery tab
 * via chrome.scripting.executeScript({ files: ['extractor.js'] }).
 * Returns a normalized behance-to-figma-v1 case study object.
 */
(function extractBehanceCaseStudy() {
  const toHex = (c) => {
    if (!c) return '#FFFFFF';
    if (/^#[0-9a-f]{6}$/i.test(c)) return c.toUpperCase();
    const m = c.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (!m) return '#FFFFFF';
    return (
      '#' +
      [m[1], m[2], m[3]]
        .map((n) => Math.max(0, Math.min(255, +n)).toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()
    );
  };

  const normalizeUrl = (u) => {
    if (!u || typeof u !== 'string') return '';
    const t = u.trim();
    if (t.startsWith('//')) return 'https:' + t;
    return /^https?:\/\//i.test(t) ? t : '';
  };

  const pickBestImg = (m) => {
    const sizes = (m && m.sizes) || (m && m.image && m.image.sizes) || {};
    const urls = [...Object.values(sizes), m && m.src, m && m.original].filter(
      (u) => typeof u === 'string' && u
    );
    const isGif =
      /image\/gif/i.test((m && m.mime_type) || '') ||
      urls.some((u) => /\.gif(\?|#|$)/i.test(u));
    const keys = [
      'original',
      'max_3840',
      'fs',
      'max_2800',
      'max_1920',
      'hd',
      'max_1400',
      '1400',
      'max_1200',
      'disp',
      'max_800',
    ];
    const ordered = [];
    if (isGif) {
      urls.forEach((u) => {
        if (/\.gif(\?|#|$)/i.test(u)) ordered.push(u);
      });
    }
    keys.forEach((k) => {
      if (typeof sizes[k] === 'string') ordered.push(sizes[k]);
    });
    urls.forEach((u) => ordered.push(u));
    const uniq = [...new Set(ordered.map(normalizeUrl).filter(Boolean))];
    if (!uniq.length) return null;

    const dims = (m.dimensions && m.dimensions.original) || m.dimensions || {};
    return {
      url: uniq[0],
      fallbackUrls: uniq.slice(1),
      isGif,
      width: Math.max(1, Math.round(dims.width || m.original_width || m.width || m.flex_width || 1400)),
      height: Math.max(1, Math.round(dims.height || m.original_height || m.height || m.flex_height || 900)),
    };
  };

  let stateProject = null;
  const stateEl = document.getElementById('beconfig-store_state');
  if (stateEl && stateEl.textContent) {
    try {
      const s = JSON.parse(stateEl.textContent);
      stateProject = (s.project && s.project.project) || s.project || null;
    } catch (_) {}
  }

  const canvasEl = document.querySelector(
    '#project-modules, .Project-modules-wrapper, [class*="Project-projectModules"], main'
  );
  const computedBg = canvasEl
    ? getComputedStyle(canvasEl).backgroundColor
    : getComputedStyle(document.body).backgroundColor;
  const stateBg =
    stateProject &&
    stateProject.styles &&
    stateProject.styles.background &&
    stateProject.styles.background.color;
  const backgroundColor = toHex(
    stateBg || (computedBg && computedBg !== 'rgba(0, 0, 0, 0)' ? computedBg : '#FFFFFF')
  );

  const modules = [];
  if (stateProject && Array.isArray(stateProject.modules) && stateProject.modules.length) {
    stateProject.modules.forEach((m, i) => {
      const id = String(m.id || 'mod-' + (i + 1));
      const t = String(m.type || '').toLowerCase();
      if (t === 'image' || t === 'gif') {
        const img = pickBestImg(m);
        if (img) {
          modules.push({
            type: img.isGif || t === 'gif' ? 'gif' : 'image',
            id,
            order: modules.length,
            url: img.url,
            fallbackUrls: img.fallbackUrls,
            width: img.width,
            height: img.height,
            alt: m.alt || m.caption || undefined,
            caption: m.caption || undefined,
            fullBleed: Boolean(m.full_bleed),
          });
        }
      } else if (t === 'media_collection' && Array.isArray(m.components)) {
        const comps = m.components
          .map((c, j) => {
            const img = pickBestImg(c);
            if (!img) return null;
            return {
              type: img.isGif ? 'gif' : 'image',
              id: id + '-c' + j,
              order: j,
              url: img.url,
              fallbackUrls: img.fallbackUrls,
              width: img.width,
              height: img.height,
              flex_width: c.flex_width || undefined,
              row: c.row,
            };
          })
          .filter(Boolean);
        if (comps.length) {
          modules.push({
            type: 'media_collection',
            id,
            order: modules.length,
            components: comps,
            caption: m.caption || undefined,
            full_bleed: Boolean(m.full_bleed),
          });
        }
      } else if (t === 'video') {
        const src =
          m.src ||
          m.video_url ||
          (Array.isArray(m.sources) && m.sources[0] && m.sources[0].src) ||
          undefined;
        const poster =
          (m.backup_images && Object.values(m.backup_images)[0]) || m.poster || undefined;
        modules.push({
          type: 'video',
          id,
          order: modules.length,
          url: normalizeUrl(src) || undefined,
          posterUrl: normalizeUrl(poster) || undefined,
          embed: m.embed || undefined,
          width: m.width || 1280,
          height: m.height || 720,
          caption: m.caption || undefined,
          fullBleed: Boolean(m.full_bleed),
        });
      } else if (t === 'text' && (m.text || m.html)) {
        modules.push({
          type: 'text',
          id,
          order: modules.length,
          text: m.text || m.html,
          alignment: m.alignment,
        });
      } else if (t === 'embed') {
        modules.push({
          type: 'embed',
          id,
          order: modules.length,
          embed: m.embed || m.html || '',
          width: m.width || 1280,
          height: m.height || 720,
        });
      }
    });
  } else {
    const modEls = [
      ...document.querySelectorAll(
        '[class*="Project-projectModule"], [class*="project-module"], .project-module'
      ),
    ];
    const sourceEls = modEls.length ? modEls : [canvasEl || document.body];
    sourceEls.forEach((el, i) => {
      const id = 'dom-' + (i + 1);
      const vid = el.querySelector('video');
      if (vid) {
        const src = normalizeUrl(
          vid.currentSrc || vid.src || (vid.querySelector('source') && vid.querySelector('source').src)
        );
        const r = vid.getBoundingClientRect();
        if (src) {
          modules.push({
            type: 'video',
            id,
            order: modules.length,
            url: src,
            posterUrl: normalizeUrl(vid.poster) || undefined,
            width: Math.round(vid.videoWidth || r.width || 1280),
            height: Math.round(vid.videoHeight || r.height || 720),
          });
        }
        return;
      }

      const iframe = el.querySelector('iframe');
      if (iframe && iframe.src && !/recaptcha|googletagmanager/i.test(iframe.src)) {
        const r = iframe.getBoundingClientRect();
        modules.push({
          type: 'embed',
          id,
          order: modules.length,
          embedUrl: iframe.src,
          provider: 'Embed',
          width: Math.round(r.width || 1280),
          height: Math.round(r.height || 720),
        });
        return;
      }

      const imgs = [...el.querySelectorAll('img')].filter((img) => {
        const r = img.getBoundingClientRect();
        const u = normalizeUrl(img.currentSrc || img.src);
        return u && r.width > 120 && r.height > 60 && !/avatar|icon|logo/i.test(u);
      });
      if (imgs.length > 1) {
        const sorted = imgs
          .map((img) => ({ img, r: img.getBoundingClientRect() }))
          .sort((a, b) =>
            Math.abs(a.r.top - b.r.top) > 12 ? a.r.top - b.r.top : a.r.left - b.r.left
          );
        const rows = [];
        sorted.forEach((entry) => {
          const last = rows[rows.length - 1];
          if (!last || Math.abs(last._top - entry.r.top) > 16) {
            rows.push({ _top: entry.r.top, items: [entry] });
          } else {
            last.items.push(entry);
          }
        });
        modules.push({
          type: 'grid',
          id,
          order: modules.length,
          gutter: 10,
          rows: rows.map((row) => ({
            items: row.items.map((e, j) => {
              const u = normalizeUrl(e.img.currentSrc || e.img.src);
              return {
                type: /\.gif(\?|#|$)/i.test(u) ? 'gif' : 'image',
                id: id + '-' + j,
                order: j,
                url: u,
                width: Math.round(e.img.naturalWidth || e.r.width || 800),
                height: Math.round(e.img.naturalHeight || e.r.height || 600),
              };
            }),
          })),
        });
      } else if (imgs.length === 1) {
        const img = imgs[0];
        const r = img.getBoundingClientRect();
        const u = normalizeUrl(img.currentSrc || img.src);
        modules.push({
          type: /\.gif(\?|#|$)/i.test(u) ? 'gif' : 'image',
          id,
          order: modules.length,
          url: u,
          width: Math.round(img.naturalWidth || r.width || 1400),
          height: Math.round(img.naturalHeight || r.height || 900),
          alt: img.alt || undefined,
        });
      } else {
        const txt = (el.innerText || '').trim();
        if (txt.length > 2) {
          modules.push({
            type: 'text',
            id,
            order: modules.length,
            text: el.innerHTML,
          });
        }
      }
    });
  }

  const idMatch = location.pathname.match(/\/gallery\/(\d+)/);
  const title =
    (stateProject && stateProject.name) ||
    document.title.replace(/\s+on\s+Behance\s*$/i, '').trim() ||
    'Behance Case Study';
  const author =
    (stateProject &&
      ((stateProject.owner && (stateProject.owner.display_name || stateProject.owner.username)) ||
        (stateProject.owners && stateProject.owners[0] && stateProject.owners[0].display_name))) ||
    'Behance Creator';

  const moduleSpacing =
    (stateProject &&
      stateProject.styles &&
      stateProject.styles.spacing &&
      stateProject.styles.spacing.modules &&
      Math.max(
        stateProject.styles.spacing.modules.top || 0,
        stateProject.styles.spacing.modules.bottom || 0
      )) ||
    0;

  return {
    version: 'behance-to-figma-v1',
    id: (stateProject && String(stateProject.id)) || (idMatch && idMatch[1]) || 'captured',
    url: location.href,
    title,
    author,
    canvas: {
      backgroundColor,
      maxWidth: 1400,
      moduleSpacing,
    },
    modules,
    capturedAt: new Date().toISOString(),
  };
})();
