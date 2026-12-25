/**
 * Resilient two-stage Behance case study extractor injected into the active
 * Behance gallery tab via chrome.scripting.executeScript({ world: 'MAIN' }).
 *
 * Stage 1: Deep bounded BFS across page JS globals and JSON <script> tags
 *          (handles Redux/GraphQL/Apollo normalized caches with __ref pointers).
 * Stage 2: Ordered live DOM walk using resilient partial class selectors,
 *          srcset/<picture>/data-src high-res selection, /project_modules/
 *          lazy-image support, and noise filtering.
 */
(function extractBehanceCaseStudy() {
  const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

  const toHex = (c) => {
    if (!c || typeof c !== 'string') return '#FFFFFF';
    const s = c.trim();
    if (/^#[0-9a-f]{6}$/i.test(s)) return s.toUpperCase();
    if (/^#[0-9a-f]{3}$/i.test(s)) {
      return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toUpperCase();
    }
    const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?/i);
    if (!m) return '#FFFFFF';
    if (m[4] !== undefined && Number(m[4]) === 0) return '';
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
    if (!t || t.startsWith('data:') || t.startsWith('blob:')) return '';
    if (t.startsWith('//')) return 'https:' + t;
    return /^https?:\/\//i.test(t) ? t : '';
  };

  const isGifUrl = (u) => /\.gif(?:[?#]|$)/i.test(u || '');
  const isNoiseUrl = (u) =>
    /\/avatars?\/|\/profile_images\/|blank\.gif|1x1\.|favicon|spacer\.gif|adobe-logo|behance-logo/i.test(
      u || ''
    );
  const isProjectModuleUrl = (u) =>
    /\/project_modules\/|\/projects\/(?:original|max_\d+|\d+)\/|mir-s3-cdn-cf\.behance\.net|mir-cdn\.behance\.net/i.test(
      u || ''
    );

  const parseSrcsetCandidates = (srcset) => {
    if (!srcset || typeof srcset !== 'string') return [];
    return srcset
      .split(',')
      .map((part) => {
        const tokens = part.trim().split(/\s+/);
        const url = normalizeUrl(tokens[0]);
        const desc = tokens[1] || '';
        const score = desc.endsWith('w')
          ? parseInt(desc, 10) || 0
          : desc.endsWith('x')
            ? Math.round((parseFloat(desc) || 1) * 1400)
            : 0;
        return { url, score };
      })
      .filter((c) => Boolean(c.url))
      .sort((a, b) => b.score - a.score);
  };

  const idMatch = location.pathname.match(/\/gallery\/(\d+)/i);
  const targetProjectId = idMatch ? idMatch[1] : '';

  // ---------------------------------------------------------------------------
  // Stage 1: Deep state JSON / GraphQL / Apollo BFS discovery
  // ---------------------------------------------------------------------------
  const deref = (val, root, depth = 0) => {
    if (depth > 8 || !val) return val;
    if (isObj(val) && typeof val.__ref === 'string' && isObj(root)) {
      const target = root[val.__ref];
      if (target) return deref(target, root, depth + 1);
    }
    return val;
  };

  const getSizeUrls = (obj, root) => {
    const out = [];
    const seen = new Set();
    const push = (raw, key = '') => {
      const u = normalizeUrl(raw);
      if (u && !seen.has(u)) {
        seen.add(u);
        out.push({ key: key.toLowerCase(), url: u });
      }
    };

    const rawSizes = deref(obj && (obj.sizes || (obj.image && obj.image.sizes)), root);
    if (isObj(rawSizes)) {
      for (const [k, v] of Object.entries(rawSizes)) {
        const dv = deref(v, root);
        if (typeof dv === 'string') push(dv, k);
        else if (isObj(dv) && typeof dv.url === 'string') push(dv.url, k);
      }
    }

    const directFields = ['src', 'original', 'url', 'source'];
    for (const f of directFields) {
      if (typeof obj?.[f] === 'string') push(obj[f], f);
    }
    if (isObj(obj?.image)) {
      if (typeof obj.image.src === 'string') push(obj.image.src, 'src');
      if (typeof obj.image.url === 'string') push(obj.image.url, 'url');
    }
    if (typeof obj?.srcset === 'string') {
      for (const c of parseSrcsetCandidates(obj.srcset)) push(c.url, 'srcset');
    }
    return out;
  };

  const pickBestImg = (rawMod, root) => {
    let m = deref(rawMod, root);
    if (!isObj(m)) return null;

    // Unwrap modern Behance image modules where image data sits in components[0]
    let entries = getSizeUrls(m, root);
    if (!entries.length && Array.isArray(m.components) && m.components.length === 1) {
      const inner = deref(m.components[0], root);
      if (isObj(inner)) {
        m = inner;
        entries = getSizeUrls(m, root);
      }
    }

    if (!entries.length) return null;
    const allUrls = entries.map((e) => e.url);
    const isGif =
      /image\/gif/i.test(String(m.mime_type || m.mimeType || '')) ||
      m.is_gif === true ||
      m.isGif === true ||
      String(m.type || '').toLowerCase() === 'gif' ||
      allUrls.some(isGifUrl);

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

    const ranked = [];
    if (isGif) {
      for (const u of allUrls) {
        if (isGifUrl(u)) ranked.push(u);
      }
    }
    for (const k of priorityKeys) {
      const hit = entries.find((e) => e.key === k);
      if (hit) ranked.push(hit.url);
    }
    for (const e of entries) ranked.push(e.url);

    const uniq = [...new Set(ranked)];
    const dims = deref(m.dimensions || m.original_dimensions, root) || {};
    const origDims = deref(dims.original, root) || dims;

    return {
      url: uniq[0],
      fallbackUrls: uniq.slice(1),
      isGif,
      width: Math.max(
        1,
        Math.round(Number(origDims.width || m.original_width || m.width || m.flex_width) || 1400)
      ),
      height: Math.max(
        1,
        Math.round(Number(origDims.height || m.original_height || m.height || m.flex_height) || 900)
      ),
    };
  };

  const findProjectInTree = (rootObj) => {
    if (!isObj(rootObj)) return null;
    const queue = [rootObj];
    const visited = new WeakSet();
    let best = null;
    let bestScore = -1;
    let count = 0;

    while (queue.length > 0 && count < 12000) {
      const cur = queue.shift();
      count++;
      if (!isObj(cur) || visited.has(cur)) continue;
      visited.add(cur);

      if (Array.isArray(cur.modules) && cur.modules.length > 0) {
        const sample = deref(cur.modules[0], rootObj);
        const looksLikeModule =
          isObj(sample) &&
          (typeof sample.type === 'string' ||
            typeof sample.__typename === 'string' ||
            sample.sizes !== undefined ||
            sample.components !== undefined ||
            sample.src !== undefined ||
            sample.text !== undefined);

        if (looksLikeModule) {
          let score = cur.modules.length;
          if (targetProjectId && String(cur.id || '') === targetProjectId) score += 10000;
          if (typeof cur.name === 'string' || typeof cur.title === 'string') score += 50;
          if (cur.styles) score += 25;
          if (cur.owner || cur.owners) score += 25;
          if (score > bestScore) {
            bestScore = score;
            best = { project: cur, root: rootObj };
          }
        }
      }

      for (const val of Object.values(cur)) {
        if (isObj(val) && !visited.has(val)) {
          queue.push(val);
        } else if (Array.isArray(val) && val.length > 0 && val.length <= 200) {
          for (const item of val) {
            if (isObj(item) && !visited.has(item)) queue.push(item);
          }
        }
      }
    }

    return best;
  };

  const stateRoots = [];
  const tryPushJson = (text) => {
    if (!text || text.length < 20) return;
    const trimmed = text.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return;
    try {
      const parsed = JSON.parse(trimmed);
      if (isObj(parsed)) stateRoots.push(parsed);
    } catch (_) {}
  };

  // Globals (available when injected with world: 'MAIN')
  for (const key of ['__INITIAL_STATE__', '__NEXT_DATA__', '__APOLLO_STATE__', 'beConfig']) {
    try {
      if (isObj(window[key])) stateRoots.push(window[key]);
    } catch (_) {}
  }

  // Known script IDs first
  for (const id of ['beconfig-store_state', '__NEXT_DATA__', 'site-data']) {
    const el = document.getElementById(id);
    if (el && el.textContent) tryPushJson(el.textContent);
  }

  // Any other JSON script blocks mentioning modules
  const jsonScripts = document.querySelectorAll('script[type="application/json"]');
  for (const sc of jsonScripts) {
    if (sc.id === 'beconfig-store_state' || sc.id === '__NEXT_DATA__' || sc.id === 'site-data') {
      continue;
    }
    const txt = sc.textContent || '';
    if (txt.includes('"modules"') && (txt.includes('project_modules') || txt.includes('"sizes"') || txt.includes('"components"'))) {
      tryPushJson(txt);
    }
  }

  let stateMatch = null;
  for (const root of stateRoots) {
    const found = findProjectInTree(root);
    if (found) {
      stateMatch = found;
      if (targetProjectId && String(found.project.id || '') === targetProjectId) break;
    }
  }

  const stateProject = stateMatch ? stateMatch.project : null;
  const stateRoot = stateMatch ? stateMatch.root : null;

  // Convert Stage 1 modules
  const modules = [];
  let strategy = 'none';

  if (stateProject && Array.isArray(stateProject.modules) && stateProject.modules.length > 0) {
    stateProject.modules.forEach((rawMod, i) => {
      const m = deref(rawMod, stateRoot);
      if (!isObj(m)) return;
      const id = String(m.id || 'mod-' + (i + 1));
      const t = String(m.type || m.__typename || '').toLowerCase();

      if (t.includes('media_collection') || t.includes('mediacollection') || t === 'grid' || t === 'photo_grid') {
        const rawComps = Array.isArray(m.components) ? m.components : Array.isArray(m.images) ? m.images : [];
        const comps = rawComps
          .map((rc, j) => {
            const c = deref(rc, stateRoot);
            if (!isObj(c)) return null;
            const ct = String(c.type || c.__typename || '').toLowerCase();
            if (ct.includes('video')) {
              const src = normalizeUrl(
                c.src || c.video_url || (Array.isArray(c.sources) && c.sources[0]?.src) || ''
              );
              const poster = normalizeUrl(
                (isObj(c.backup_images) && Object.values(c.backup_images)[0]) || c.poster || ''
              );
              if (!src && !poster && !c.embed) return null;
              return {
                type: 'video',
                id: id + '-c' + j,
                order: j,
                url: src || undefined,
                posterUrl: poster || undefined,
                embed: c.embed || undefined,
                width: Math.max(1, Math.round(Number(c.width || c.flex_width) || 1280)),
                height: Math.max(1, Math.round(Number(c.height || c.flex_height) || 720)),
                flex_width: c.flex_width || undefined,
                row: c.row,
              };
            }
            const img = pickBestImg(c, stateRoot);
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
        if (comps.length > 0) {
          modules.push({
            type: 'media_collection',
            id,
            order: modules.length,
            components: comps,
            caption: m.caption || undefined,
            full_bleed: Boolean(m.full_bleed || m.fullBleed),
          });
        }
        return;
      }

      if (t === 'video' || t.includes('videomodule') || t === 'video_module') {
        const sourcesArr = Array.isArray(m.sources) ? m.sources : [];
        const src = normalizeUrl(
          m.src ||
            m.video_url ||
            m.videoUrl ||
            (sourcesArr[0] && (sourcesArr[0].src || sourcesArr[0].url)) ||
            ''
        );
        const backup = deref(m.backup_images || m.covers, stateRoot);
        const poster = normalizeUrl(
          (isObj(backup) && Object.values(backup).find((v) => typeof v === 'string')) ||
            m.poster ||
            m.posterUrl ||
            ''
        );
        const embedStr = typeof m.embed === 'string' ? m.embed : typeof m.html === 'string' ? m.html : undefined;
        if (src || poster || embedStr) {
          modules.push({
            type: 'video',
            id,
            order: modules.length,
            url: src || undefined,
            posterUrl: poster || undefined,
            embed: embedStr,
            width: Math.max(1, Math.round(Number(m.width || m.flex_width) || 1280)),
            height: Math.max(1, Math.round(Number(m.height || m.flex_height) || 720)),
            caption: m.caption || undefined,
            fullBleed: Boolean(m.full_bleed || m.fullBleed),
          });
        }
        return;
      }

      if (t === 'text' || t.includes('textmodule') || t === 'text_module') {
        const rawText = m.text || m.html || m.text_plain || (Array.isArray(m.components) && m.components[0]?.text) || '';
        if (typeof rawText === 'string' && rawText.trim()) {
          modules.push({
            type: 'text',
            id,
            order: modules.length,
            text: rawText,
            alignment: m.alignment,
          });
        }
        return;
      }

      if (t === 'embed' || t.includes('embedmodule') || t === 'embed_module') {
        const embedStr = typeof m.embed === 'string' ? m.embed : typeof m.html === 'string' ? m.html : '';
        if (embedStr) {
          modules.push({
            type: 'embed',
            id,
            order: modules.length,
            embed: embedStr,
            width: Math.max(1, Math.round(Number(m.width) || 1280)),
            height: Math.max(1, Math.round(Number(m.height) || 720)),
          });
        }
        return;
      }

      // Image / GIF / fallback module carrying image URLs
      const img = pickBestImg(m, stateRoot);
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
          fullBleed: Boolean(m.full_bleed || m.fullBleed),
        });
      }
    });

    if (modules.length > 0) strategy = 'state-json';
  }

  // ---------------------------------------------------------------------------
  // Stage 2: Ordered Live DOM Walk (fallback whenever Stage 1 yields 0)
  // ---------------------------------------------------------------------------
  const isNoiseElement = (el) => {
    if (!el || !el.closest) return true;
    return Boolean(
      el.closest(
        'header, nav, footer, aside, [class*="Comment"], [class*="Comments-"], [class*="Footer-"], [class*="MoreProjects"], [class*="RelatedProjects"], [class*="ProjectFooter"], [class*="Sidebar"], [class*="Appreciate"], [class*="OwnerInfo"], [class*="Navigation"], [class*="TopNav"], [class*="ProjectAction"], [class*="ShareModal"]'
      )
    );
  };

  const findProjectRoot = () => {
    // Behance opens gallery items either as standalone page or modal dialog
    const dialog = document.querySelector('[role="dialog"] #project-canvas, [role="dialog"] [id*="project-modules"], [role="dialog"] [class*="Project-modules"], [role="dialog"] [class*="Project-canvas"]');
    if (dialog) return dialog;

    const selectors = [
      '#project-modules',
      '#project-canvas',
      '[class*="Project-projectModules"]',
      '[class*="Project-modules-"]',
      '[class*="ProjectModules-"]',
      '[class*="Project-canvas-"]',
      '[class*="ProjectCanvas-"]',
      'main',
      '[role="dialog"]',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return document.body;
  };

  const projectRoot = findProjectRoot();

  const BEHANCE_MOD_RE = /^(https?:\/\/[^/]+\/project_modules\/)([^/]+)(\/[^?#]+)([?#].*)?$/i;

  const scoreBehanceVariant = (url) => {
    const m = url.match(BEHANCE_MOD_RE);
    if (!m) return 0;
    const v = m[2].toLowerCase();
    let score = 1000;
    if (v === 'source') score = 5000;
    else if (v === 'original') score = 4900;
    else if (v.startsWith('max_3840') || v.startsWith('3840')) score = 3840;
    else if (v === 'fs' || v.startsWith('fs_')) score = 3000;
    else if (v.includes('2800')) score = 2800;
    else if (v.includes('1920')) score = 1920;
    else if (v.includes('1400')) score = 1400;
    else if (v.includes('1200')) score = 1200;
    else if (v.startsWith('disp')) score = 800;
    else if (v.includes('808') || v.includes('804') || v.includes('800')) score = 808;
    else if (v.includes('632')) score = 632;
    else if (v.includes('600')) score = 600;
    else if (v.includes('404')) score = 404;
    if (v.includes('webp') || v.includes('_opt')) score -= 50;
    return score;
  };

  const expandHighRes = (urls) => {
    const out = [];
    const seen = new Set();
    const push = (u) => {
      if (u && !seen.has(u)) {
        seen.add(u);
        out.push(u);
      }
    };
    const tiers = ['source', 'max_3840', 'fs', '2800_opt_1', 'max_1920', '1400'];
    const gifTiers = ['source', 'original'];
    for (const url of urls) {
      const m = url.match(BEHANCE_MOD_RE);
      if (!m) continue;
      const list = isGifUrl(url) ? gifTiers : tiers;
      for (const tier of list) push(m[1] + tier + m[3] + (m[4] || ''));
    }
    for (const u of urls) push(u);
    return out;
  };

  const extractBestImgFromEl = (img) => {
    const candidates = [];
    const seen = new Set();
    const add = (url, hintScore = 0) => {
      const norm = normalizeUrl(url);
      if (!norm || seen.has(norm) || isNoiseUrl(norm)) return;
      seen.add(norm);
      const variantScore = scoreBehanceVariant(norm);
      candidates.push({ url: norm, score: variantScore > 0 ? variantScore : hintScore });
    };

    // Check parent lightbox anchor for full-res URL
    const link = img.closest('a[href]');
    if (link) {
      const href = link.getAttribute('href') || '';
      if (/\/project_modules\//i.test(href)) add(href, 4500);
    }

    const picture = img.closest('picture');
    if (picture) {
      for (const source of picture.querySelectorAll('source[srcset]')) {
        for (const c of parseSrcsetCandidates(source.getAttribute('srcset') || '')) {
          add(c.url, c.score);
        }
      }
    }

    for (const c of parseSrcsetCandidates(img.getAttribute('srcset') || '')) {
      add(c.url, c.score);
    }
    for (const attr of ['data-src', 'data-original', 'data-hi-res-src', 'data-lazy-src']) {
      const val = img.getAttribute(attr);
      if (val) add(val, 1500);
    }
    add(img.currentSrc, 1200);
    add(img.getAttribute('src'), 1100);

    if (candidates.length === 0) return null;

    // Prefer GIF over static fallback, otherwise highest resolution score
    candidates.sort((a, b) => {
      const gifA = isGifUrl(a.url) ? 1 : 0;
      const gifB = isGifUrl(b.url) ? 1 : 0;
      if (gifA !== gifB) return gifB - gifA;
      return b.score - a.score;
    });

    const upgraded = expandHighRes(candidates.map((c) => c.url));
    const bestUrl = upgraded[0];
    const rect = img.getBoundingClientRect();
    const isModImg = isProjectModuleUrl(bestUrl);

    // Filter out tiny UI icons/avatars (keep lazy /project_modules/ images even if rect/naturalWidth is 0)
    if (!isModImg) {
      const w = Math.max(img.naturalWidth || 0, rect.width || 0);
      const h = Math.max(img.naturalHeight || 0, rect.height || 0);
      if (w < 180 || h < 80) return null;
    } else if (rect.width > 0 && rect.height > 0 && rect.width < 90 && rect.height < 90) {
      return null;
    }

    return {
      type: isGifUrl(bestUrl) ? 'gif' : 'image',
      url: bestUrl,
      fallbackUrls: upgraded.slice(1),
      width: Math.max(1, Math.round(img.naturalWidth || Number(img.getAttribute('width')) || rect.width || 1400)),
      height: Math.max(1, Math.round(img.naturalHeight || Number(img.getAttribute('height')) || rect.height || 900)),
      alt: img.alt || undefined,
      _rect: rect,
    };
  };

  const groupIntoGridRows = (imgInfos, modId) => {
    const sorted = imgInfos
      .slice()
      .sort((a, b) =>
        Math.abs(a._rect.top - b._rect.top) > 18 ? a._rect.top - b._rect.top : a._rect.left - b._rect.left
      );
    const rows = [];
    for (const info of sorted) {
      const last = rows[rows.length - 1];
      if (!last || Math.abs(last._top - info._rect.top) > 20 || (info._rect.top === 0 && last._top === 0)) {
        rows.push({ _top: info._rect.top, items: [info] });
      } else {
        last.items.push(info);
      }
    }
    return {
      type: 'grid',
      id: modId,
      order: modules.length,
      gutter: 10,
      rows: rows.map((row) => ({
        items: row.items.map((e, j) => ({
          type: e.type,
          id: modId + '-c' + j,
          order: j,
          url: e.url,
          fallbackUrls: e.fallbackUrls,
          width: e.width,
          height: e.height,
          alt: e.alt,
        })),
      })),
    };
  };

  if (modules.length === 0) {
    const seenUrls = new Set();
    const recordUrl = (u) => {
      if (!u || seenUrls.has(u)) return false;
      seenUrls.add(u);
      return true;
    };

    const getTopLevelContainers = () => {
      const directHost = document.querySelector('#project-modules, [class*="Project-projectModules"], [class*="Project-modules-"]');
      if (directHost) {
        const kids = [...directHost.children].filter((el) => !isNoiseElement(el));
        if (kids.length > 0) return kids;
      }

      const candidates = [
        ...projectRoot.querySelectorAll(
          '[class*="Project-module-"], [class*="ProjectModule-"], [class*="project-module"], [data-module-id], [id^="project-module-"], [class*="MediaCollection"], [class*="ImageElement"], [class*="VideoElement"], [class*="EmbedElement"], [class*="TextElement"]'
        ),
      ].filter((el) => !isNoiseElement(el));

      // Keep only outermost containers so we don't double-process nested elements
      return candidates.filter((el) => !candidates.some((other) => other !== el && other.contains(el)));
    };

    const containers = getTopLevelContainers();

    const extractFromContainer = (el, idx) => {
      const id = 'dom-' + (idx + 1);
      // 1. Videos inside this module
      const videos = [...el.querySelectorAll('video')].filter((v) => !isNoiseElement(v));
      if (videos.length > 0) {
        let added = false;
        for (const vid of videos) {
          const src = normalizeUrl(
            vid.currentSrc || vid.getAttribute('src') || vid.querySelector('source')?.getAttribute('src') || ''
          );
          const poster = normalizeUrl(vid.getAttribute('poster') || '');
          const r = vid.getBoundingClientRect();
          if ((src && recordUrl(src)) || (!src && poster && recordUrl(poster))) {
            modules.push({
              type: 'video',
              id: id + (added ? '-v' + modules.length : ''),
              order: modules.length,
              url: src || undefined,
              posterUrl: poster || undefined,
              width: Math.max(1, Math.round(vid.videoWidth || r.width || 1280)),
              height: Math.max(1, Math.round(vid.videoHeight || r.height || 720)),
              provider: 'Behance',
            });
            added = true;
          }
        }
        if (added) return;
      }

      // 2. Embeds / iframes inside this module
      const iframes = [...el.querySelectorAll('iframe')].filter((f) => {
        const src = normalizeUrl(f.getAttribute('src') || '');
        return src && !/recaptcha|googletagmanager|doubleclick|adservice/i.test(src) && !isNoiseElement(f);
      });
      if (iframes.length > 0) {
        let added = false;
        for (const f of iframes) {
          const src = normalizeUrl(f.getAttribute('src') || '');
          if (!recordUrl(src)) continue;
          const r = f.getBoundingClientRect();
          modules.push({
            type: 'embed',
            id: id + (added ? '-e' + modules.length : ''),
            order: modules.length,
            embedUrl: src,
            provider: /vimeo/i.test(src) ? 'Vimeo' : /youtu/i.test(src) ? 'YouTube' : 'Embed',
            width: Math.max(1, Math.round(r.width || Number(f.getAttribute('width')) || 1280)),
            height: Math.max(1, Math.round(r.height || Number(f.getAttribute('height')) || 720)),
          });
          added = true;
        }
        if (added) return;
      }

      // 3. Images / GIFs / photo grid inside this module
      const rawImgs = [...el.querySelectorAll('img')].filter((img) => !isNoiseElement(img));
      const imgInfos = rawImgs
        .map(extractBestImgFromEl)
        .filter((info) => info && recordUrl(info.url));

      if (imgInfos.length > 1) {
        modules.push(groupIntoGridRows(imgInfos, id));
        return;
      }
      if (imgInfos.length === 1) {
        const info = imgInfos[0];
        modules.push({
          type: info.type,
          id,
          order: modules.length,
          url: info.url,
          fallbackUrls: info.fallbackUrls,
          width: info.width,
          height: info.height,
          alt: info.alt,
        });
        return;
      }

      // 4. Text-only module
      const txt = (el.innerText || '').trim();
      if (txt.length > 2 && el.children.length <= 20) {
        modules.push({
          type: 'text',
          id,
          order: modules.length,
          text: el.innerHTML,
        });
      }
    };

    if (containers.length > 0) {
      containers.forEach((el, idx) => extractFromContainer(el, idx));
      if (modules.length > 0) strategy = 'dom-modules';
    }

    // Final safety net: walk ALL project media leaves in document order!
    if (modules.length === 0) {
      const leafNodes = [
        ...projectRoot.querySelectorAll('video, iframe, img'),
      ].filter((el) => !isNoiseElement(el));

      leafNodes.forEach((el, idx) => {
        const tag = el.tagName.toLowerCase();
        if (tag === 'video') {
          const src = normalizeUrl(
            el.currentSrc || el.getAttribute('src') || el.querySelector('source')?.getAttribute('src') || ''
          );
          const poster = normalizeUrl(el.getAttribute('poster') || '');
          const r = el.getBoundingClientRect();
          if ((src && recordUrl(src)) || (!src && poster && recordUrl(poster))) {
            modules.push({
              type: 'video',
              id: 'leaf-v-' + (idx + 1),
              order: modules.length,
              url: src || undefined,
              posterUrl: poster || undefined,
              width: Math.max(1, Math.round(el.videoWidth || r.width || 1280)),
              height: Math.max(1, Math.round(el.videoHeight || r.height || 720)),
              provider: 'Behance',
            });
          }
          return;
        }
        if (tag === 'iframe') {
          const src = normalizeUrl(el.getAttribute('src') || '');
          if (src && !/recaptcha|googletagmanager|doubleclick|adservice/i.test(src) && recordUrl(src)) {
            const r = el.getBoundingClientRect();
            modules.push({
              type: 'embed',
              id: 'leaf-e-' + (idx + 1),
              order: modules.length,
              embedUrl: src,
              provider: /vimeo/i.test(src) ? 'Vimeo' : /youtu/i.test(src) ? 'YouTube' : 'Embed',
              width: Math.max(1, Math.round(r.width || 1280)),
              height: Math.max(1, Math.round(r.height || 720)),
            });
          }
          return;
        }
        if (tag === 'img') {
          const info = extractBestImgFromEl(el);
          if (info && recordUrl(info.url)) {
            modules.push({
              type: info.type,
              id: 'leaf-i-' + (idx + 1),
              order: modules.length,
              url: info.url,
              fallbackUrls: info.fallbackUrls,
              width: info.width,
              height: info.height,
              alt: info.alt,
            });
          }
        }
      });

      if (modules.length > 0) strategy = 'dom-leaf-walk';
    }
  }

  // Canvas background color
  const computedBg =
    toHex(getComputedStyle(projectRoot).backgroundColor) ||
    toHex(getComputedStyle(document.body).backgroundColor) ||
    '#FFFFFF';
  const stateBg =
    stateProject &&
    stateProject.styles &&
    stateProject.styles.background &&
    stateProject.styles.background.color;
  const backgroundColor = toHex(stateBg) || computedBg;

  // Title & author
  const title =
    (stateProject && (stateProject.name || stateProject.title)) ||
    document.title.replace(/\s+(?:on\s+Behance|\|\s*Behance)\s*$/i, '').trim() ||
    'Behance Case Study';

  const domOwner = document.querySelector(
    '[class*="Project-owner"] a, [class*="OwnerName"], [class*="project-owner"] a, a[class*="owner"]'
  );
  const author =
    (stateProject &&
      ((stateProject.owner && (stateProject.owner.display_name || stateProject.owner.username)) ||
        (stateProject.owners && stateProject.owners[0] && stateProject.owners[0].display_name))) ||
    (domOwner && domOwner.textContent && domOwner.textContent.trim()) ||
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

  const result = {
    version: 'behance-to-figma-v1',
    id: (stateProject && String(stateProject.id)) || targetProjectId || 'captured',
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

  if (modules.length === 0) {
    const allImgs = [...document.querySelectorAll('img')];
    const modImgs = allImgs.filter((im) => isProjectModuleUrl(im.currentSrc || im.src || im.getAttribute('srcset') || ''));
    result._debug = {
      strategy,
      stateScriptsFound: stateRoots.length,
      stateProjectFound: Boolean(stateProject),
      projectRootTag: projectRoot.tagName,
      totalImgsOnPage: allImgs.length,
      projectModuleImgs: modImgs.length,
    };
  }

  return result;
})();
