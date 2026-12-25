export const DEFAULT_WORKER_URL = 'https://casestudy-importer-behance.muddassir123015.workers.dev';
export const PLUGIN_NAME = 'CaseStudy Importer for Behance';
export const PRIVACY_PATH = '/privacy';

export function normalizeSyncCode(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(cleaned)) return null;
  return cleaned;
}

export function formatSyncCode(code: string): string {
  const normalized = normalizeSyncCode(code);
  if (!normalized) return code;
  return `${normalized.slice(0, 3)}-${normalized.slice(3)}`;
}
