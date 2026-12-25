import { formatSyncCode, normalizeSyncCode, PLUGIN_NAME } from '../../src/shared/config.ts';
import {
  detectBotChallenge,
  parseBehanceInput,
  parseBehanceUrl,
} from '../../src/shared/parser.ts';

export interface CaptureRelayClient {
  save(code: string, payload: string, ttlMs: number): Promise<void>;
  get(code: string): Promise<string | null>;
}

const SYNC_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CAPTURE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_CAPTURE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_MEDIA_BYTES = 100 * 1024 * 1024; // 100 MB (Figma video limit)

const ALLOWED_MEDIA_HOST_SUFFIXES = [
  'behance.net',
  'adobe.com',
  'adobe.io',
  'vimeocdn.com',
  'akamaized.net',
  'cloudfront.net',
  'ytimg.com',
  'twimg.com',
];

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
};

function withCors(headers?: Record<string, string>): Headers {
  const h = new Headers(headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    h.set(k, v);
  }
  return h;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: withCors({ 'Content-Type': 'application/json; charset=utf-8' }),
  });
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: withCors({ 'Content-Type': 'text/html; charset=utf-8' }),
  });
}

function isIpv4Literal(host: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower === 'metadata.google.internal' ||
    lower.includes(':') ||
    lower.startsWith('[') ||
    isIpv4Literal(lower)
  ) {
    return true;
  }
  return false;
}

export function isAllowedWorkerMediaUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  const hostname = parsed.hostname.toLowerCase();
  if (isPrivateOrBlockedHost(hostname)) return null;

  const allowed = ALLOWED_MEDIA_HOST_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`)
  );
  return allowed ? parsed : null;
}

export function generateSyncCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += SYNC_ALPHABET[bytes[i] % SYNC_ALPHABET.length];
  }
  return out;
}

export function renderLandingHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${PLUGIN_NAME} — Relay</title>
  <style>
    body{font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;max-width:680px;margin:60px auto;padding:0 24px;color:#e5e7eb;background:#0f1117}
    h1{font-size:28px;margin:0 0 8px;color:#fff}
    p{color:#9ca3af}
    .card{background:#181b24;border:1px solid #2a2f3e;border-radius:12px;padding:20px;margin-top:20px}
    code{background:#232838;padding:2px 6px;border-radius:5px;color:#93c5fd;font-size:13px}
    a{color:#60a5fa}
  </style>
</head>
<body>
  <h1>${PLUGIN_NAME}</h1>
  <p>Zero-cost Cloudflare Workers relay for ephemeral 10-minute case study sync codes and SSRF-restricted CDN media streaming.</p>
  <div class="card">
    <p><strong>Endpoints:</strong></p>
    <ul>
      <li><code>GET /api/health</code> — Relay status</li>
      <li><code>POST /api/capture</code> — Store capture temporarily (auto-deleted after 10 minutes)</li>
      <li><code>GET /api/capture/:code</code> — Retrieve capture by 6-character Sync Code</li>
      <li><code>GET /api/media?url=...</code> — Stream HTTPS media from allowlisted Behance/Adobe CDNs</li>
      <li><code>GET /privacy</code> — <a href="/privacy">Privacy Policy</a></li>
    </ul>
  </div>
</body>
</html>`;
}

export function renderPrivacyPolicyHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Privacy Policy — ${PLUGIN_NAME}</title>
  <style>
    body{font:15px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;max-width:720px;margin:56px auto;padding:0 24px;color:#e5e7eb;background:#0f1117}
    h1{font-size:28px;color:#fff;margin-bottom:6px}
    h2{font-size:18px;color:#f3f4f6;margin-top:28px}
    p,li{color:#b0b7c3}
    .meta{font-size:13px;color:#6b7280;margin-bottom:24px}
    .card{background:#181b24;border:1px solid #2a2f3e;border-radius:12px;padding:18px 20px;margin-top:16px}
  </style>
</head>
<body>
  <h1>Privacy Policy</h1>
  <div class="meta">${PLUGIN_NAME} &amp; Companion Chrome Extension · Effective December 2026</div>

  <div class="card">
    <strong>Summary:</strong> We do not require accounts, do not collect cookies or passwords, do not sell or share personal data, and do not use analytics or tracking scripts.
  </div>

  <h2>1. Ephemeral Sync Captures</h2>
  <p>When you click <em>Capture Case Study</em> in the companion Chrome Extension or run the optional bookmarklet, only the structured layout metadata and public media URLs of the active Behance page you triggered are sent to this relay to generate a 6-character Sync Code.</p>
  <p>Each capture is stored in an isolated SQLite Durable Object and is <strong>automatically and permanently deleted after 10 minutes</strong> via a scheduled expiration alarm.</p>

  <h2>2. Media Streaming Proxy</h2>
  <p>When the Figma plugin cannot fetch a public media file directly due to browser CORS headers, the Worker streams the file directly from allowlisted HTTPS CDNs (<code>behance.net</code>, <code>adobe.com</code>, <code>adobe.io</code>, <code>vimeocdn.com</code>, <code>akamaized.net</code>, <code>cloudfront.net</code>) straight to your Figma client. Media bytes are <strong>never saved or cached</strong> by this service.</p>

  <h2>3. No Credentials or Tracking</h2>
  <p>The plugin and Chrome Extension never ask for, read, or transmit your Behance, Adobe, or Figma credentials or session cookies.</p>

  <h2>4. Operational Logs</h2>
  <p>Basic technical request logs (HTTP path, status code, error reason) may be retained temporarily by Cloudflare Workers Observability strictly for debugging and reliability. No request bodies, sync payloads, or personal identifiers are logged.</p>

  <h2>5. Responsible Use</h2>
  <p>Users are responsible for respecting creators' copyrights and platform Terms of Service. Only import case studies you own or have permission to reference.</p>
</body>
</html>`;
}

export async function handleWorkerFetch(
  request: Request,
  relay: CaptureRelayClient,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: withCors() });
  }

  try {
    if (request.method === 'GET' && path === '/') {
      return htmlResponse(renderLandingHtml());
    }

    if (request.method === 'GET' && path === '/privacy') {
      return htmlResponse(renderPrivacyPolicyHtml());
    }

    if (request.method === 'GET' && path === '/api/health') {
      return jsonResponse({
        ok: true,
        service: 'casestudy-importer-worker',
        version: '1.0.0',
      });
    }

    // Store ephemeral capture & issue 6-character Sync Code
    if (request.method === 'POST' && path === '/api/capture') {
      const declaredLength = Number(request.headers.get('content-length') ?? 0);
      if (Number.isFinite(declaredLength) && declaredLength > MAX_CAPTURE_BYTES) {
        return jsonResponse(
          { ok: false, code: 'PAYLOAD_TOO_LARGE', message: 'Capture payload exceeds 5 MB limit.' },
          413
        );
      }

      const rawText = await request.text();
      if (rawText.length > MAX_CAPTURE_BYTES) {
        return jsonResponse(
          { ok: false, code: 'PAYLOAD_TOO_LARGE', message: 'Capture payload exceeds 5 MB limit.' },
          413
        );
      }

      const caseStudy = parseBehanceInput(rawText);
      const code = generateSyncCode();
      await relay.save(code, JSON.stringify(caseStudy), CAPTURE_TTL_MS);

      console.log(
        JSON.stringify({
          event: 'capture_stored',
          moduleCount: caseStudy.modules.length,
        })
      );

      return jsonResponse({
        ok: true,
        code,
        formattedCode: formatSyncCode(code),
        expiresInSeconds: CAPTURE_TTL_MS / 1000,
        title: caseStudy.title,
        moduleCount: caseStudy.modules.length,
      });
    }

    // Retrieve ephemeral capture by Sync Code
    const captureMatch = path.match(/^\/api\/capture\/([^/]+)$/);
    if (request.method === 'GET' && captureMatch) {
      const code = normalizeSyncCode(decodeURIComponent(captureMatch[1]));
      if (!code) {
        return jsonResponse(
          { ok: false, code: 'INVALID_CODE', message: 'Sync Code must be 6 letters or numbers.' },
          400
        );
      }

      const payload = await relay.get(code);
      if (!payload) {
        return jsonResponse(
          { ok: false, code: 'NOT_FOUND', message: 'Sync Code not found or expired.' },
          404
        );
      }

      const caseStudy = parseBehanceInput(payload);
      return jsonResponse({ ok: true, caseStudy });
    }

    // Direct URL fetch (respects anti-bot verification cleanly)
    if (request.method === 'POST' && path === '/api/fetch-project') {
      let body: { url?: unknown };
      try {
        body = (await request.json()) as { url?: unknown };
      } catch {
        return jsonResponse(
          { ok: false, code: 'INVALID_JSON', message: 'Invalid JSON request body.' },
          400
        );
      }

      const inputUrl = typeof body.url === 'string' ? body.url.trim() : '';
      const parsed = parseBehanceUrl(inputUrl);
      if (!parsed) {
        return jsonResponse(
          {
            ok: false,
            code: 'INVALID_URL',
            message: 'Please provide a valid Behance gallery URL.',
          },
          400
        );
      }

      const upstream = await fetchImpl(parsed.normalizedUrl, {
        method: 'GET',
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        redirect: 'follow',
      });

      const html = await upstream.text();

      if (detectBotChallenge(html, upstream.status)) {
        console.log(JSON.stringify({ event: 'fetch_project_challenge', status: upstream.status }));
        return jsonResponse({
          ok: false,
          code: 'CHALLENGE_REQUIRED',
          status: upstream.status,
          message:
            'Behance requested browser verification for direct fetch. Open the case study in Chrome and click the CaseStudy Capture extension for an instant Sync Code.',
        });
      }

      if (!upstream.ok) {
        return jsonResponse(
          {
            ok: false,
            code: 'UPSTREAM_ERROR',
            status: upstream.status,
            message: `Behance returned HTTP ${upstream.status}.`,
          },
          502
        );
      }

      const caseStudy = parseBehanceInput(html, upstream.url || parsed.normalizedUrl);
      return jsonResponse({ ok: true, caseStudy });
    }

    // Zero-buffering streaming media proxy with strict SSRF allowlist
    if (request.method === 'GET' && path === '/api/media') {
      const targetRaw = url.searchParams.get('url');
      if (!targetRaw) {
        return jsonResponse({ ok: false, message: 'Missing required "url" query parameter.' }, 400);
      }

      const targetUrl = isAllowedWorkerMediaUrl(targetRaw);
      if (!targetUrl) {
        return jsonResponse(
          {
            ok: false,
            code: 'FORBIDDEN_MEDIA_HOST',
            message: 'Media host is not in the HTTPS Behance/Adobe CDN allowlist.',
          },
          403
        );
      }

      const upstream = await fetchImpl(targetUrl.toString(), {
        method: 'GET',
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Accept: 'image/avif,image/webp,image/apng,image/gif,image/*,video/*,*/*;q=0.8',
          Referer: 'https://www.behance.net/',
        },
        redirect: 'follow',
      });

      if (!upstream.ok || !upstream.body) {
        return jsonResponse(
          { ok: false, message: `Media server returned HTTP ${upstream.status}.` },
          502
        );
      }

      const declaredLength = Number(upstream.headers.get('content-length') ?? 0);
      if (Number.isFinite(declaredLength) && declaredLength > MAX_MEDIA_BYTES) {
        return jsonResponse(
          { ok: false, code: 'MEDIA_TOO_LARGE', message: 'Media exceeds Figma 100 MB limit.' },
          413
        );
      }

      const responseHeaders = withCors({
        'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
        'Cache-Control': 'private, max-age=300',
        'X-Source-Url': targetUrl.toString(),
      });
      if (upstream.headers.get('content-length')) {
        responseHeaders.set('Content-Length', upstream.headers.get('content-length') as string);
      }

      // Stream response body straight through without buffering in Worker memory
      return new Response(upstream.body, {
        status: 200,
        headers: responseHeaders,
      });
    }

    return jsonResponse({ ok: false, message: 'Not found' }, 404);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error(JSON.stringify({ event: 'worker_error', path, error: message }));
    return jsonResponse({ ok: false, message }, 500);
  }
}
