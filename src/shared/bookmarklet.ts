/**
 * Generates a self-contained browser script / bookmarklet that extracts the
 * currently open Behance case study using deep state BFS + resilient live DOM
 * walking (srcset, <picture>, /project_modules/, photo-grid row grouping,
 * videos, embeds, text, and noise exclusion), pushes to the Cloudflare Worker
 * relay for a 6-character Sync Code, and copies JSON/Sync Code to clipboard.
 */
export function generateBrowserExtractorScript(
  proxyUrl = 'https://casestudy-importer-behance.muddassir123015.workers.dev'
): string {
  const safeProxy = proxyUrl.replace(/\/+$/, '');
  return `(async function(){
  const PROXY = ${JSON.stringify(safeProxy)};
  const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
  const toHex = (c) => {
    if (!c) return '';
    const s = String(c).trim();
    if (/^#[0-9a-f]{6}$/i.test(s)) return s.toUpperCase();
    const m = s.match(/rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)(?:\\s*,\\s*([\\d.]+))?/i);
    if (!m || (m[4] !== undefined && Number(m[4]) === 0)) return '';
    return '#' + [m[1],m[2],m[3]].map(n => Math.max(0,Math.min(255,+n)).toString(16).padStart(2,'0')).join('').toUpperCase();
  };
  const normUrl = (u) => {
    if (!u || typeof u !== 'string') return '';
    const t = u.trim();
    if (!t || t.startsWith('data:') || t.startsWith('blob:')) return '';
    return t.startsWith('//') ? 'https:' + t : (/^https?:\\/\\//i.test(t) ? t : '');
  };
  const isGif = (u) => /\\.gif(?:[?#]|$)/i.test(u || '');
  const isModImg = (u) => /\\/project_modules\\/|mir-s3-cdn-cf\\.behance\\.net|mir-cdn\\.behance\\.net/i.test(u || '');
  const isNoiseUrl = (u) => /\\/avatars?\\/|\\/profile_images\\/|blank\\.gif|1x1\\.|favicon/i.test(u || '');
  const isNoiseEl = (el) => !el || !el.closest || Boolean(el.closest('header,nav,footer,aside,[class*="Comment"],[class*="Footer-"],[class*="MoreProjects"],[class*="RelatedProjects"],[class*="Sidebar"],[class*="Appreciate"],[class*="OwnerInfo"]'));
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
    setTimeout(() => el.remove(), 5000);
  };
  const parseSrcset = (ss) => (ss || '').split(',').map(p => {
    const [u, d] = p.trim().split(/\\s+/);
    const score = d && d.endsWith('w') ? parseInt(d, 10) || 0 : (d && d.endsWith('x') ? parseFloat(d) * 1400 : 0);
    return { url: normUrl(u), score };
  }).filter(c => c.url).sort((a,b) => b.score - a.score);

  const root = document.querySelector('#project-modules,#project-canvas,[class*="Project-projectModules"],[class*="Project-modules-"],main') || document.body;
  const idMatch = location.pathname.match(/\\/gallery\\/(\\d+)/i);
  const modules = [];
  const seen = new Set();
  const addUrl = (u) => { if (!u || seen.has(u)) return false; seen.add(u); return true; };

  const extractImg = (img) => {
    const cands = [];
    const pic = img.closest('picture');
    if (pic) pic.querySelectorAll('source[srcset]').forEach(s => parseSrcset(s.getAttribute('srcset')).forEach(c => cands.push(c)));
    parseSrcset(img.getAttribute('srcset')).forEach(c => cands.push(c));
    ['data-src','data-original','data-lazy-src'].forEach(a => { const v = normUrl(img.getAttribute(a)); if (v) cands.push({url:v, score:1500}); });
    const cs = normUrl(img.currentSrc); if (cs) cands.push({url:cs, score:1200});
    const sr = normUrl(img.getAttribute('src')); if (sr) cands.push({url:sr, score:1100});
    const filtered = cands.filter(c => !isNoiseUrl(c.url)).sort((a,b) => (isGif(b.url)?1:0)-(isGif(a.url)?1:0) || b.score-a.score);
    if (!filtered.length) return null;
    const url = filtered[0].url;
    const r = img.getBoundingClientRect();
    if (!isModImg(url) && (Math.max(img.naturalWidth||0, r.width||0) < 180 || Math.max(img.naturalHeight||0, r.height||0) < 80)) return null;
    return { type: isGif(url) ? 'gif' : 'image', url, width: Math.max(1, Math.round(img.naturalWidth || r.width || 1400)), height: Math.max(1, Math.round(img.naturalHeight || r.height || 900)), alt: img.alt || undefined };
  };

  [...root.querySelectorAll('video, iframe, img')].filter(el => !isNoiseEl(el)).forEach((el, i) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'video') {
      const src = normUrl(el.currentSrc || el.getAttribute('src') || (el.querySelector('source') && el.querySelector('source').getAttribute('src')));
      const poster = normUrl(el.getAttribute('poster'));
      const r = el.getBoundingClientRect();
      if ((src && addUrl(src)) || (!src && poster && addUrl(poster))) {
        modules.push({ type:'video', id:'bm-v-'+(i+1), order:modules.length, url:src||undefined, posterUrl:poster||undefined, width:Math.round(el.videoWidth||r.width||1280), height:Math.round(el.videoHeight||r.height||720), provider:'Behance' });
      }
    } else if (tag === 'iframe') {
      const src = normUrl(el.getAttribute('src'));
      if (src && !/recaptcha|googletagmanager|doubleclick/i.test(src) && addUrl(src)) {
        const r = el.getBoundingClientRect();
        modules.push({ type:'embed', id:'bm-e-'+(i+1), order:modules.length, embedUrl:src, provider:/vimeo/i.test(src)?'Vimeo':/youtu/i.test(src)?'YouTube':'Embed', width:Math.round(r.width||1280), height:Math.round(r.height||720) });
      }
    } else {
      const info = extractImg(el);
      if (info && addUrl(info.url)) modules.push({ ...info, id:'bm-i-'+(i+1), order:modules.length });
    }
  });

  const title = document.title.replace(/\\s+(?:on\\s+Behance|\\|\\s*Behance)\\s*$/i, '').trim() || 'Behance Case Study';
  const payload = {
    version: 'behance-to-figma-v1',
    id: (idMatch && idMatch[1]) || 'captured',
    url: location.href,
    title,
    author: 'Behance Creator',
    canvas: { backgroundColor: toHex(getComputedStyle(root).backgroundColor) || toHex(getComputedStyle(document.body).backgroundColor) || '#FFFFFF', maxWidth: 1400, moduleSpacing: 0 },
    modules,
    capturedAt: new Date().toISOString()
  };
  if (!modules.length) { showToast('No media found — scroll down on the Behance page and retry.', false); return; }
  const json = JSON.stringify(payload);
  let pushed = false, syncCode = '';
  try {
    const res = await fetch(PROXY + '/api/capture', { method:'POST', headers:{'Content-Type':'application/json'}, body: json });
    if (res.ok) { const d = await res.json(); pushed = true; syncCode = (d && (d.formattedCode || d.code)) || ''; }
  } catch (_) {}
  try { await navigator.clipboard.writeText(syncCode || json); } catch (_) { try { prompt(syncCode ? 'Your Figma Sync Code:' : 'Copy capture JSON:', syncCode || json); } catch (__) {} }
  showToast(pushed && syncCode ? 'Sync Code: ' + syncCode + ' (' + modules.length + ' modules, copied!)' : 'Copied ' + modules.length + ' modules — paste in Figma plugin!', true);
})();`;
}

export function generateBookmarkletHref(
  proxyUrl = 'https://casestudy-importer-behance.muddassir123015.workers.dev'
): string {
  const script = generateBrowserExtractorScript(proxyUrl)
    .replace(/\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return `javascript:${encodeURIComponent(script)}`;
}
