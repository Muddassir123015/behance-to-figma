import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createProxyServer, isAllowedMediaUrl } from '../src/server/index.ts';

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

async function close(server: http.Server): Promise<void> {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve()))
  );
}

describe('companion proxy server', () => {
  let upstreamServer: http.Server;
  let upstreamOrigin: string;
  let proxyServer: http.Server;
  let proxyOrigin: string;
  let nextUpstreamMode: 'challenge' | 'project' = 'project';

  before(async () => {
    upstreamServer = http.createServer((req, res) => {
      if (req.url === '/asset.png') {
        const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': pngHeader.length });
        res.end(pngHeader);
        return;
      }

      if (nextUpstreamMode === 'challenge') {
        res.writeHead(403, { 'Content-Type': 'text/html' });
        res.end(
          '<!doctype html><html><head><meta name="robots" content="noindex,nofollow"></head><body><script>document.cookie="js_challenge_value=xyz";window.location.reload();</script></body></html>'
        );
        return;
      }

      const state = {
        project: {
          project: {
            id: 123456,
            name: 'Mock Behance Case Study',
            modules: [
              {
                id: 1,
                type: 'image',
                src: 'https://mir-s3-cdn-cf.behance.net/mock.png',
                width: 1400,
                height: 900,
              },
            ],
          },
        },
      };
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(
        `<!doctype html><html><body><script id="beconfig-store_state">${JSON.stringify(state)}</script></body></html>`
      );
    });
    upstreamOrigin = await listen(upstreamServer);

    proxyServer = createProxyServer({
      allowTestOrigins: [upstreamOrigin],
      fetchImpl: (input, init) => {
        const urlStr = typeof input === 'string' ? input : input.toString();
        if (urlStr.startsWith('https://www.behance.net/gallery/')) {
          return fetch(`${upstreamOrigin}/gallery`, init);
        }
        return fetch(input, init);
      },
    });
    proxyOrigin = await listen(proxyServer);
  });

  after(async () => {
    await close(proxyServer);
    await close(upstreamServer);
  });

  it('responds to /api/health', async () => {
    const res = await fetch(`${proxyOrigin}/api/health`);
    assert.equal(res.status, 200);
    const data = (await res.json()) as { ok: boolean; service: string };
    assert.equal(data.ok, true);
    assert.equal(data.service, 'behance-to-figma-proxy');
  });

  it('rejects non-Behance URLs in /api/fetch-project', async () => {
    const res = await fetch(`${proxyOrigin}/api/fetch-project`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://evil.example.com/test' }),
    });
    assert.equal(res.status, 400);
    const data = (await res.json()) as { ok: boolean; code: string };
    assert.equal(data.ok, false);
    assert.equal(data.code, 'INVALID_URL');
  });

  it('returns CHALLENGE_REQUIRED cleanly without bypassing anti-bot challenge', async () => {
    nextUpstreamMode = 'challenge';
    const res = await fetch(`${proxyOrigin}/api/fetch-project`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://www.behance.net/gallery/123456/Demo' }),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as { ok: boolean; code: string };
    assert.equal(data.ok, false);
    assert.equal(data.code, 'CHALLENGE_REQUIRED');
  });

  it('parses valid Behance HTML from /api/fetch-project', async () => {
    nextUpstreamMode = 'project';
    const res = await fetch(`${proxyOrigin}/api/fetch-project`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://www.behance.net/gallery/123456/Demo' }),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      ok: boolean;
      caseStudy: { title: string; modules: unknown[] };
    };
    assert.equal(data.ok, true);
    assert.equal(data.caseStudy.title, 'Mock Behance Case Study');
    assert.equal(data.caseStudy.modules.length, 1);
  });

  it('enforces strict SSRF allowlist on /api/media', async () => {
    assert.equal(isAllowedMediaUrl('http://169.254.169.254/latest/meta-data/'), null);
    assert.equal(isAllowedMediaUrl('https://evil.example/image.png'), null);
    assert.equal(isAllowedMediaUrl('http://127.0.0.1:4317/api/health'), null);
    assert.ok(isAllowedMediaUrl('https://mir-s3-cdn-cf.behance.net/projects/original/a.png'));

    const blocked = await fetch(
      `${proxyOrigin}/api/media?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`
    );
    assert.equal(blocked.status, 403);

    const blockedEvil = await fetch(
      `${proxyOrigin}/api/media?url=${encodeURIComponent('https://evil.example/a.png')}`
    );
    assert.equal(blockedEvil.status, 403);

    const allowed = await fetch(
      `${proxyOrigin}/api/media?url=${encodeURIComponent(`${upstreamOrigin}/asset.png`)}`
    );
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get('content-type'), 'image/png');
    const bytes = new Uint8Array(await allowed.arrayBuffer());
    assert.equal(bytes[0], 0x89);
    assert.equal(bytes[1], 0x50);
  });

  it('stores and retrieves browser captures via /api/capture roundtrip', async () => {
    const payload = {
      version: 'behance-to-figma-v1',
      id: '888',
      url: 'https://www.behance.net/gallery/888/Captured',
      title: 'Pushed From Browser',
      author: 'Designer',
      canvas: { backgroundColor: '#121212', maxWidth: 1400, moduleSpacing: 12 },
      modules: [
        { type: 'image', id: 'm1', order: 0, url: 'https://mir-s3-cdn-cf.behance.net/1.png', width: 1400, height: 800 },
      ],
    };

    const postRes = await fetch(`${proxyOrigin}/api/capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(postRes.status, 200);
    const postData = (await postRes.json()) as { ok: boolean; title: string; moduleCount: number };
    assert.equal(postData.ok, true);
    assert.equal(postData.title, 'Pushed From Browser');
    assert.equal(postData.moduleCount, 1);

    const getRes = await fetch(`${proxyOrigin}/api/capture/latest`);
    assert.equal(getRes.status, 200);
    const getData = (await getRes.json()) as {
      ok: boolean;
      capture: { caseStudy: { id: string; title: string } };
    };
    assert.equal(getData.ok, true);
    assert.equal(getData.capture.caseStudy.id, '888');
    assert.equal(getData.capture.caseStudy.title, 'Pushed From Browser');
  });
});
