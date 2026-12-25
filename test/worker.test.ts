import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  generateSyncCode,
  handleWorkerFetch,
  isAllowedWorkerMediaUrl,
  type CaptureRelayClient,
} from '../worker/src/core.ts';

function createMemoryRelay(): CaptureRelayClient {
  const store = new Map<string, { payload: string; expiresAt: number }>();
  return {
    async save(code, payload, ttlMs) {
      store.set(code, { payload, expiresAt: Date.now() + ttlMs });
    },
    async get(code) {
      const entry = store.get(code);
      if (!entry) return null;
      if (Date.now() > entry.expiresAt) {
        store.delete(code);
        return null;
      }
      return entry.payload;
    },
  };
}

describe('Cloudflare Worker core', () => {
  it('generates 6-character unambiguous sync codes', () => {
    const code = generateSyncCode();
    assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
  });

  it('serves landing page, privacy policy, and health check', async () => {
    const relay = createMemoryRelay();

    const landing = await handleWorkerFetch(
      new Request('https://relay.example.workers.dev/'),
      relay
    );
    assert.equal(landing.status, 200);
    assert.match(await landing.text(), /CaseStudy Importer for Behance/);

    const privacy = await handleWorkerFetch(
      new Request('https://relay.example.workers.dev/privacy'),
      relay
    );
    assert.equal(privacy.status, 200);
    const privacyHtml = await privacy.text();
    assert.match(privacyHtml, /Privacy Policy/);
    assert.match(privacyHtml, /10 minutes/);

    const health = await handleWorkerFetch(
      new Request('https://relay.example.workers.dev/api/health'),
      relay
    );
    assert.equal(health.status, 200);
    const json = (await health.json()) as { ok: boolean; service: string };
    assert.equal(json.ok, true);
    assert.equal(json.service, 'casestudy-importer-worker');
  });

  it('stores and retrieves ephemeral captures via 6-character sync code', async () => {
    const relay = createMemoryRelay();
    const payload = {
      version: 'behance-to-figma-v1',
      id: '9001',
      url: 'https://www.behance.net/gallery/9001/Demo',
      title: 'Edge Sync Case Study',
      author: 'Creator',
      canvas: { backgroundColor: '#111111', maxWidth: 1400, moduleSpacing: 16 },
      modules: [
        { type: 'image', id: 'm1', order: 0, url: 'https://mir-s3-cdn-cf.behance.net/a.png', width: 1400, height: 900 },
      ],
    };

    const postRes = await handleWorkerFetch(
      new Request('https://relay.example.workers.dev/api/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      relay
    );
    assert.equal(postRes.status, 200);
    const postJson = (await postRes.json()) as {
      ok: boolean;
      code: string;
      formattedCode: string;
      expiresInSeconds: number;
    };
    assert.equal(postJson.ok, true);
    assert.equal(postJson.code.length, 6);
    assert.equal(postJson.formattedCode, `${postJson.code.slice(0, 3)}-${postJson.code.slice(3)}`);
    assert.equal(postJson.expiresInSeconds, 600);

    // Works with formatted code (dash stripped)
    const getRes = await handleWorkerFetch(
      new Request(`https://relay.example.workers.dev/api/capture/${postJson.formattedCode}`),
      relay
    );
    assert.equal(getRes.status, 200);
    const getJson = (await getRes.json()) as {
      ok: boolean;
      caseStudy: { title: string; modules: unknown[] };
    };
    assert.equal(getJson.ok, true);
    assert.equal(getJson.caseStudy.title, 'Edge Sync Case Study');
    assert.equal(getJson.caseStudy.modules.length, 1);

    // Missing code returns 404
    const missRes = await handleWorkerFetch(
      new Request('https://relay.example.workers.dev/api/capture/ZZZZZZ'),
      relay
    );
    assert.equal(missRes.status, 404);
  });

  it('enforces strict HTTPS SSRF allowlist and streams media body without buffering', async () => {
    const relay = createMemoryRelay();

    assert.equal(isAllowedWorkerMediaUrl('http://mir-s3-cdn-cf.behance.net/a.png'), null);
    assert.equal(isAllowedWorkerMediaUrl('https://169.254.169.254/latest'), null);
    assert.equal(isAllowedWorkerMediaUrl('https://localhost/foo.png'), null);
    assert.equal(isAllowedWorkerMediaUrl('https://evil.example/a.png'), null);
    assert.ok(isAllowedWorkerMediaUrl('https://mir-s3-cdn-cf.behance.net/a.png'));

    const blocked = await handleWorkerFetch(
      new Request(
        `https://relay.example.workers.dev/api/media?url=${encodeURIComponent('https://evil.example/a.png')}`
      ),
      relay
    );
    assert.equal(blocked.status, 403);

    const streamBytes = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    const mockFetch: typeof fetch = async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(streamBytes);
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'image/gif',
          'Content-Length': String(streamBytes.length),
        },
      });
    };

    const okRes = await handleWorkerFetch(
      new Request(
        `https://relay.example.workers.dev/api/media?url=${encodeURIComponent('https://mir-s3-cdn-cf.behance.net/anim.gif')}`
      ),
      relay,
      mockFetch
    );
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('content-type'), 'image/gif');
    assert.equal(okRes.headers.get('access-control-allow-origin'), '*');
    const received = new Uint8Array(await okRes.arrayBuffer());
    assert.deepEqual(received, streamBytes);
  });

  it('handles direct fetch validation and anti-bot challenge cleanly', async () => {
    const relay = createMemoryRelay();

    const invalid = await handleWorkerFetch(
      new Request('https://relay.example.workers.dev/api/fetch-project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://example.com/not-behance' }),
      }),
      relay
    );
    assert.equal(invalid.status, 400);

    const challengeFetch: typeof fetch = async () =>
      new Response(
        '<!doctype html><html><head><meta name="robots" content="noindex,nofollow"></head><body><script>document.cookie="js_challenge_value=x";window.location.reload();</script></body></html>',
        { status: 403, headers: { 'Content-Type': 'text/html' } }
      );

    const challenged = await handleWorkerFetch(
      new Request('https://relay.example.workers.dev/api/fetch-project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://www.behance.net/gallery/12345/Demo' }),
      }),
      relay,
      challengeFetch
    );
    assert.equal(challenged.status, 200);
    const data = (await challenged.json()) as { ok: boolean; code: string };
    assert.equal(data.ok, false);
    assert.equal(data.code, 'CHALLENGE_REQUIRED');
  });
});
