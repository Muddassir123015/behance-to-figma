import { DurableObject } from 'cloudflare:workers';
import { handleWorkerFetch, type CaptureRelayClient } from './core.ts';

export class CaptureRelay extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS captures (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          payload TEXT NOT NULL,
          expires_at INTEGER NOT NULL
        )
      `);
    });
  }

  async saveCapture(payload: string, ttlMs: number): Promise<void> {
    const expiresAt = Date.now() + ttlMs;
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO captures (id, payload, expires_at) VALUES (1, ?, ?)',
      payload,
      expiresAt
    );
    await this.ctx.storage.setAlarm(expiresAt);
  }

  async getCapture(): Promise<string | null> {
    const rows = this.ctx.storage.sql
      .exec<{ payload: string; expires_at: number }>(
        'SELECT payload, expires_at FROM captures WHERE id = 1'
      )
      .toArray();
    if (rows.length === 0) return null;

    const row = rows[0];
    if (Date.now() > row.expires_at) {
      await this.ctx.storage.deleteAll();
      return null;
    }
    return row.payload;
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const relay: CaptureRelayClient = {
      async save(code, payload, ttlMs) {
        const stub = env.CAPTURE_RELAY.getByName(code);
        await stub.saveCapture(payload, ttlMs);
      },
      async get(code) {
        const stub = env.CAPTURE_RELAY.getByName(code);
        return stub.getCapture();
      },
    };
    return handleWorkerFetch(request, relay);
  },
} satisfies ExportedHandler<Env>;
