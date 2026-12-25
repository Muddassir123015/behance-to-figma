/**
 * Generates a self-contained browser script / bookmarklet that extracts the
 * currently open Behance case study in the user's browser (combining
 * #beconfig-store_state JSON with live DOM hierarchy & row layout), copies the
 * normalized behance-to-figma-v1 JSON to clipboard, and pushes it to the local
 * companion server if reachable.
 */
export function generateBrowserExtractorScript(proxyUrl = 'https://casestudy-importer-behance.muddassir123015.workers.dev'): string {
  const safeProxy = proxyUrl.replace(/\/+$/, '');
  const code = `(async function(){
  const PROXY = ${JSON.stringify(safeProxy)};
  const toHex = (c) => {
    if (!c) return '#FFFFFF';
    if (/^#[0-9a-f]{6}$/i.test(c)) return c.toUpperCase();
    const m = c.match(/rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)/i);
    if (!m) return '#FFFFFF';
    return '#' + [m[1],m[2],m[3]].map(n => Math.max(0,Math.min(255,+n)).toString(16).padStart(2,'0')).join('').toUpperCase();
  };
  const showToast = (msg, ok) => {
    const el = document.createElement('div');
    el.textContent = msg;
    Object.assign(el.style, {
      position:'fixed', right:'20px', bottom:'20px', zIndex:'2147483647',
      padding:'12px 16px', borderRadius:'10px', font:'600 13px/1.3 -apple-system,system-ui,sans-serif',
      background: ok ? '#0f172a' : '#7f1d1d', color:'#fff',
      boxShadow:'0 10px 30px rgba(0,0,0,0.3)', border:'1px solid rgba(255,255,255,0.15)'
    });
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4500);
  };
  const pickBestImg = (m) => {
    const sizes = (m && m.sizes) || (m && m.image && m.image.sizes) || {};
    const urls = [...Object.values(sizes), m && m.src, m && m.original].filter(u => typeof u === 'string' && u);
    const isGif = /image\\/gif/i.test((m && m.mime_type) || '') || urls.some(u => /\\.gif(\\?|#|$)/i.test(u));
    const keys = ['original','max_3840','fs','max_2800','max_1920','hd','max_1400','1400','max_1200','disp','max_800'];
    const ordered = [];
    if (isGif) urls.forEach(u => { if (/\\.gif(\\?|#|$)/i.test(u)) ordered.push(u); });
    keys.forEach(k => { if (typeof sizes[k] === 'string') ordered.push(sizes[k]); });
    urls.forEach(u => ordered.push(u));
    const uniq = [...new Set(ordered.map(u => u.startsWith('//') ? 'https:' + u : u))];
    if (!uniq.length) return null;
    return {
      url: uniq[0], fallbackUrls: uniq.slice(1), isGif,
      width: Math.max(1, Math.round((m.dimensions && m.dimensions.original && m.dimensions.original.width) || m.width || m.flex_width || 1400)),
      height: Math.max(1, Math.round((m.dimensions && m.dimensions.original && m.dimensions.original.height) || m.height || m.flex_height || 900))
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

  const canvasEl = document.querySelector('#project-modules, .Project-modules-wrapper, [class*="Project-projectModules"], main');
  const computedBg = canvasEl ? getComputedStyle(canvasEl).backgroundColor : getComputedStyle(document.body).backgroundColor;
  const stateBg = stateProject && stateProject.styles && stateProject.styles.background && stateProject.styles.background.color;
  const backgroundColor = toHex(stateBg || (computedBg && computedBg !== 'rgba(0, 0, 0, 0)' ? computedBg : '#FFFFFF'));

  const modules = [];
  if (stateProject && Array.isArray(stateProject.modules) && stateProject.modules.length) {
    stateProject.modules.forEach((m, i) => {
      const id = String(m.id || ('mod-' + (i + 1)));
      const t = String(m.type || '').toLowerCase();
      if (t === 'image' || t === 'gif') {
        const img = pickBestImg(m);
        if (img) modules.push({
          type: img.isGif || t === 'gif' ? 'gif' : 'image', id, order: i,
          url: img.url, fallbackUrls: img.fallbackUrls, width: img.width, height: img.height,
          alt: m.alt || m.caption || undefined, caption: m.caption || undefined,
          fullBleed: !!m.full_bleed
        });
      } else if (t === 'media_collection' && Array.isArray(m.components)) {
        const comps = m.components.map((c, j) => {
          const img = pickBestImg(c);
          if (!img) return null;
          return {
            type: img.isGif ? 'gif' : 'image', id: id + '-c' + j, order: j,
            url: img.url, fallbackUrls: img.fallbackUrls, width: img.width, height: img.height,
            flex_width: c.flex_width || undefined, row: c.row
          };
        }).filter(Boolean);
        if (comps.length) modules.push({ type:'media_collection', id, order:i, components: comps, caption: m.caption || undefined, full_bleed: !!m.full_bleed });
      } else if (t === 'video') {
        const src = m.src || m.video_url || (Array.isArray(m.sources) && m.sources[0] && m.sources[0].src) || undefined;
        const poster = (m.backup_images && Object.values(m.backup_images)[0]) || m.poster || undefined;
        modules.push({
          type:'video', id, order:i, url: src, posterUrl: poster,
          embed: m.embed || undefined, width: m.width || 1280, height: m.height || 720,
          caption: m.caption || undefined, fullBleed: !!m.full_bleed
        });
      } else if (t === 'text' && (m.text || m.html)) {
        modules.push({ type:'text', id, order:i, text: m.text || m.html, alignment: m.alignment });
      } else if (t === 'embed') {
        modules.push({ type:'embed', id, order:i, embed: m.embed || m.html || '', width: m.width || 1280, height: m.height || 720 });
      }
    });
  } else {
    const modEls = [...document.querySelectorAll('[class*="Project-projectModule"], [class*="project-module"], .project-module')];
    const sourceEls = modEls.length ? modEls : [canvasEl || document.body];
    sourceEls.forEach((el, i) => {
      const id = 'dom-' + (i + 1);
      const vid = el.querySelector('video');
      if (vid) {
        const src = vid.currentSrc || vid.src || (vid.querySelector('source') && vid.querySelector('source').src) || '';
        const r = vid.getBoundingClientRect();
        if (src) modules.push({ type:'video', id, order:modules.length, url:src, posterUrl: vid.poster || undefined, width: Math.round(vid.videoWidth || r.width || 1280), height: Math.round(vid.videoHeight || r.height || 720) });
        return;
      }
      const iframe = el.querySelector('iframe');
      if (iframe && iframe.src && !/recaptcha|googletagmanager/i.test(iframe.src)) {
        const r = iframe.getBoundingClientRect();
        modules.push({ type:'embed', id, order:modules.length, embedUrl:iframe.src, provider:'Embed', width: Math.round(r.width || 1280), height: Math.round(r.height || 720) });
        return;
      }
      const imgs = [...el.querySelectorAll('img')].filter(img => {
        const r = img.getBoundingClientRect();
        const u = img.currentSrc || img.src || '';
        return u && r.width > 120 && r.height > 60 && !/avatar|icon|logo/i.test(u);
      });
      if (imgs.length > 1) {
        const sorted = imgs.map(img => ({ img, r: img.getBoundingClientRect() })).sort((a,b) => Math.abs(a.r.top - b.r.top) > 12 ? a.r.top - b.r.top : a.r.left - b.r.left);
        const rows = [];
        sorted.forEach(entry => {
          const last = rows[rows.length - 1];
          if (!last || Math.abs(last._top - entry.r.top) > 16) rows.push({ _top: entry.r.top, items: [entry] });
          else last.items.push(entry);
        });
        modules.push({
          type:'grid', id, order:modules.length, gutter: 10,
          rows: rows.map(row => ({
            items: row.items.map((e, j) => {
              const u = e.img.currentSrc || e.img.src;
              return { type: /\\.gif(\\?|#|$)/i.test(u) ? 'gif' : 'image', id: id + '-' + j, order:j, url:u, width: Math.round(e.img.naturalWidth || e.r.width || 800), height: Math.round(e.img.naturalHeight || e.r.height || 600) };
            })
          }))
        });
      } else if (imgs.length === 1) {
        const img = imgs[0]; const r = img.getBoundingClientRect(); const u = img.currentSrc || img.src;
        modules.push({ type: /\\.gif(\\?|#|$)/i.test(u) ? 'gif' : 'image', id, order:modules.length, url:u, width: Math.round(img.naturalWidth || r.width || 1400), height: Math.round(img.naturalHeight || r.height || 900), alt: img.alt || undefined });
      } else {
        const txt = (el.innerText || '').trim();
        if (txt.length > 2) modules.push({ type:'text', id, order:modules.length, text: el.innerHTML });
      }
    });
  }

  const idMatch = location.pathname.match(/\\/gallery\\/(\\d+)/);
  const title = (stateProject && stateProject.name) || document.title.replace(/\\s+on\\s+Behance\\s*$/i, '').trim() || 'Behance Case Study';
  const author = (stateProject && ((stateProject.owner && (stateProject.owner.display_name || stateProject.owner.username)) || (stateProject.owners && stateProject.owners[0] && stateProject.owners[0].display_name))) || 'Behance Creator';
  const payload = {
    version: 'behance-to-figma-v1',
    id: (stateProject && String(stateProject.id)) || (idMatch && idMatch[1]) || 'captured',
    url: location.href,
    title, author,
    canvas: {
      backgroundColor,
      maxWidth: 1400,
      moduleSpacing: (stateProject && stateProject.styles && stateProject.styles.spacing && stateProject.styles.spacing.modules && Math.max(stateProject.styles.spacing.modules.top || 0, stateProject.styles.spacing.modules.bottom || 0)) || 0
    },
    modules,
    capturedAt: new Date().toISOString()
  };
  const json = JSON.stringify(payload);
  let pushed = false;
  let syncCode = '';
  try {
    const res = await fetch(PROXY + '/api/capture', { method:'POST', headers:{'Content-Type':'application/json'}, body: json });
    if (res.ok) {
      const data = await res.json();
      pushed = true;
      syncCode = (data && (data.formattedCode || data.code)) || '';
    }
  } catch (_) {}
  let copied = false;
  try {
    await navigator.clipboard.writeText(syncCode || json);
    copied = true;
  } catch (_) {
    try { prompt(syncCode ? 'Your Figma Sync Code:' : 'Copy this capture JSON:', syncCode || json); copied = true; } catch (__) {}
  }
  if (pushed && syncCode) showToast('Sync Code: ' + syncCode + (copied ? ' (copied!)' : '') + ' — paste in Figma plugin!', true);
  else if (pushed) showToast('Sent "' + title + '" (' + modules.length + ' modules) to CaseStudy Importer!', true);
  else if (copied) showToast('Copied "' + title + '" (' + modules.length + ' modules). Paste in Figma plugin!', true);
  else showToast('Captured ' + modules.length + ' modules, but clipboard/relay failed.', false);
})();`;
  return code;
}

export function generateBookmarkletHref(proxyUrl = 'https://casestudy-importer-behance.muddassir123015.workers.dev'): string {
  const script = generateBrowserExtractorScript(proxyUrl)
    .replace(/\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return `javascript:${encodeURIComponent(script)}`;
}
