import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  detectBotChallenge,
  parseBehanceInput,
  parseBehanceUrl,
} from '../shared/parser.ts';
import type { NormalizedCaseStudy } from '../shared/types.ts';

export interface ProxyServerOptions {
  port?: number;
  host?: string;
  /** Only for automated tests running local mock HTTP upstream servers */
  allowTestOrigins?: string[];
  /** Custom fetch override for testing */
  fetchImpl?: typeof fetch;
}

export interface StoredCapture {
  captureId: string;
  receivedAt: string;
  caseStudy: NormalizedCaseStudy;
}

const MAX_CAPTURE_BYTES = 10 * 1024 * 1024; // 10 MB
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

function setCorsHeaders(res: http.ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.local') || lower === 'metadata.google.internal') {
    return true;
  }
  const ipType = net.isIP(lower);
  if (ipType === 4) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    return false;
  }
  if (ipType === 6) {
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true;
  }
  return false;
}

export function isAllowedMediaUrl(rawUrl: string, allowTestOrigins: string[] = []): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (allowTestOrigins.includes(parsed.origin)) {
    return parsed;
  }

  if (parsed.protocol !== 'https:') return null;
  const hostname = parsed.hostname.toLowerCase();
  if (isPrivateOrLocalHost(hostname)) return null;

  const allowed = ALLOWED_MEDIA_HOST_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`)
  );
  return allowed ? parsed : null;
}

async function readBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error(`Request body exceeded ${maxBytes} bytes limit.`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export function createProxyServer(options: ProxyServerOptions = {}): http.Server {
  const allowTestOrigins = options.allowTestOrigins ?? [];
  const fetchFn = options.fetchImpl ?? fetch;
  let latestCapture: StoredCapture | null = null;
  let captureCounter = 0;

  return http.createServer(async (req, res) => {
    setCorsHeaders(res);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
    const pathname = reqUrl.pathname;

    try {
      // Health check
      if (req.method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'behance-to-figma-proxy',
          version: '1.0.0',
          hasCapture: latestCapture !== null,
        });
        return;
      }

      // Direct project fetch
      if (req.method === 'POST' && pathname === '/api/fetch-project') {
        const raw = await readBody(req, 1024 * 1024);
        let body: { url?: unknown; cookie?: unknown };
        try {
          body = JSON.parse(raw.toString('utf8')) as { url?: unknown; cookie?: unknown };
        } catch {
          sendJson(res, 400, { ok: false, code: 'INVALID_JSON', message: 'Invalid JSON request body.' });
          return;
        }

        const inputUrl = typeof body.url === 'string' ? body.url.trim() : '';
        const parsed = parseBehanceUrl(inputUrl);
        if (!parsed) {
          sendJson(res, 400, {
            ok: false,
            code: 'INVALID_URL',
            message: 'Please provide a valid Behance gallery URL (e.g. https://www.behance.net/gallery/123456/Project).',
          });
          return;
        }

        const headers: Record<string, string> = {
          'User-Agent': DEFAULT_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        };
        if (typeof body.cookie === 'string' && body.cookie.trim().length > 0) {
          headers.Cookie = body.cookie.trim();
        }

        const upstream = await fetchFn(parsed.normalizedUrl, {
          method: 'GET',
          headers,
          redirect: 'follow',
        });

        const html = await upstream.text();

        // Respect anti-bot challenges cleanly — never attempt to bypass or solve them
        if (detectBotChallenge(html, upstream.status)) {
          sendJson(res, 200, {
            ok: false,
            code: 'CHALLENGE_REQUIRED',
            status: upstream.status,
            message:
              'Behance requested browser verification for direct server fetch. Open the case study in your browser and use the 1-click Browser Capture button.',
          });
          return;
        }

        if (!upstream.ok) {
          sendJson(res, 502, {
            ok: false,
            code: 'UPSTREAM_ERROR',
            status: upstream.status,
            message: `Behance returned HTTP ${upstream.status}.`,
          });
          return;
        }

        const caseStudy = parseBehanceInput(html, upstream.url || parsed.normalizedUrl);
        sendJson(res, 200, { ok: true, caseStudy });
        return;
      }

      // Media proxy with strict SSRF allowlist
      if (req.method === 'GET' && pathname === '/api/media') {
        const targetRaw = reqUrl.searchParams.get('url');
        if (!targetRaw) {
          sendJson(res, 400, { ok: false, message: 'Missing required "url" query parameter.' });
          return;
        }

        const targetUrl = isAllowedMediaUrl(targetRaw, allowTestOrigins);
        if (!targetUrl) {
          sendJson(res, 403, {
            ok: false,
            code: 'FORBIDDEN_MEDIA_HOST',
            message: 'Media host is not in the Behance/Adobe CDN allowlist.',
          });
          return;
        }

        const upstream = await fetchFn(targetUrl.toString(), {
          method: 'GET',
          headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Accept: 'image/avif,image/webp,image/apng,image/gif,image/*,video/*,*/*;q=0.8',
            Referer: 'https://www.behance.net/',
          },
          redirect: 'follow',
        });

        if (!upstream.ok) {
          sendJson(res, 502, {
            ok: false,
            message: `Media server returned HTTP ${upstream.status}.`,
          });
          return;
        }

        const declaredLength = Number(upstream.headers.get('content-length') ?? 0);
        if (Number.isFinite(declaredLength) && declaredLength > MAX_MEDIA_BYTES) {
          sendJson(res, 413, {
            ok: false,
            code: 'MEDIA_TOO_LARGE',
            message: 'Media exceeds Figma 100 MB limit.',
          });
          return;
        }

        const contentType = upstream.headers.get('content-type') ?? 'application/octet-stream';
        const arrayBuf = await upstream.arrayBuffer();
        if (arrayBuf.byteLength > MAX_MEDIA_BYTES) {
          sendJson(res, 413, {
            ok: false,
            code: 'MEDIA_TOO_LARGE',
            message: 'Media exceeds Figma 100 MB limit.',
          });
          return;
        }

        const buf = Buffer.from(arrayBuf);
        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': buf.length,
          'X-Source-Url': targetUrl.toString(),
          'Cache-Control': 'private, max-age=300',
        });
        res.end(buf);
        return;
      }

      // Browser Capture push endpoint
      if (req.method === 'POST' && pathname === '/api/capture') {
        const raw = await readBody(req, MAX_CAPTURE_BYTES);
        const caseStudy = parseBehanceInput(raw.toString('utf8'));
        captureCounter += 1;
        const captureId = `cap-${Date.now()}-${captureCounter}`;
        const receivedAt = new Date().toISOString();
        latestCapture = { captureId, receivedAt, caseStudy };

        sendJson(res, 200, {
          ok: true,
          captureId,
          receivedAt,
          title: caseStudy.title,
          moduleCount: caseStudy.modules.length,
        });
        return;
      }

      // Fetch latest Browser Capture
      if (req.method === 'GET' && pathname === '/api/capture/latest') {
        sendJson(res, 200, {
          ok: true,
          capture: latestCapture,
        });
        return;
      }

      sendJson(res, 404, { ok: false, message: 'Not found' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Internal server error';
      sendJson(res, 500, { ok: false, message });
    }
  });
}

function isExecutedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const currentFile = fileURLToPath(import.meta.url);
  return path.resolve(currentFile) === path.resolve(process.argv[1]);
}

if (isExecutedDirectly()) {
  const port = Number(process.env.PORT ?? 4317);
  const host = '127.0.0.1';
  const server = createProxyServer({ port, host });
  server.listen(port, host, () => {
    console.log(`[behance-to-figma] Companion proxy server listening on http://${host}:${port}`);
    console.log(`[behance-to-figma] Health: http://${host}:${port}/api/health`);
  });
}
