export const SHARED_LERNOS_URL =
  'https://ais-pre-rvkt4ioj76inbxuhuil6ck-560842682919.europe-west2.run.app';

export const NETLIFY_DEFAULT_URL = 'https://schoolzzhood.netlify.app';

const rawEnvServerUrl = import.meta.env.VITE_LERNOS_SERVER_URL?.trim() || '';
const cleanEnvServerUrl = /2-beta-gzba\.netlify\.app/i.test(rawEnvServerUrl)
  ? ''
  : rawEnvServerUrl;

export const NETLIFY_APP_URL = cleanEnvServerUrl || NETLIFY_DEFAULT_URL;

export const REMOTE_LERNOS_URL = NETLIFY_APP_URL;

const CUSTOM_API_BASE_KEY = 'lernos_api_base_override';

let activeRemoteBase = '';
let lastProbeReachable = false;
let lastProbeIssue: 'auth_proxy' | 'offline' | 'unreachable' | null = null;
let lastProbeTransport: 'sse' | 'poll' = 'sse';

export function isEmbeddedApkHost(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.location.hostname === 'appassets.lernos.local'
  );
}

export function isAiStudioDevHost(): boolean {
  return (
    typeof window !== 'undefined' &&
    /^ais-dev-/i.test(window.location.hostname)
  );
}

export function resolveExternalAppOrigin(): string {
  const custom = getCustomApiBase();
  if (custom) return custom;
  if (activeRemoteBase && !/^https?:\/\/ais-dev-/i.test(activeRemoteBase)) {
    return activeRemoteBase;
  }
  if (typeof window !== 'undefined' && !isEmbeddedApkHost()) {
    if (isAiStudioDevHost()) {
      return window.location.origin.replace(/^(https?:\/\/)ais-dev-/i, '$1ais-pre-');
    }
    return window.location.origin;
  }
  return REMOTE_LERNOS_URL;
}

export function getActiveRemoteBase(): string {
  return activeRemoteBase || getCustomApiBase() || '';
}

export function isApiReachable(): boolean {
  return lastProbeReachable;
}

export function getLastProbeIssue(): 'auth_proxy' | 'offline' | 'unreachable' | null {
  return lastProbeIssue;
}

export function getApiTransport(): 'sse' | 'poll' {
  return lastProbeTransport;
}

export function normalizeServerUrl(raw: string): string | null {
  let trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || /\s/.test(trimmed)) {
      return null;
    }
    trimmed = `https://${trimmed}`;
  }
  const cleaned = trimmed.replace(/\/+$/, '');
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || !/^https?:\/\/[^\s"'<>]+$/i.test(cleaned)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getCustomApiBase(): string | null {
  try {
    const val = localStorage.getItem(CUSTOM_API_BASE_KEY);
    if (!val) return null;
    if (/2-beta-gzba\.netlify\.app/i.test(val)) {
      localStorage.setItem(CUSTOM_API_BASE_KEY, NETLIFY_DEFAULT_URL);
      return NETLIFY_DEFAULT_URL;
    }
    return normalizeServerUrl(val);
  } catch {
    return null;
  }
}

export function setCustomApiBase(url: string | null): void {
  try {
    if (!url || !url.trim()) {
      localStorage.removeItem(CUSTOM_API_BASE_KEY);
      activeRemoteBase = '';
    } else {
      const cleaned = normalizeServerUrl(url);
      if (cleaned) {
        localStorage.setItem(CUSTOM_API_BASE_KEY, cleaned);
        activeRemoteBase = cleaned;
      }
    }
  } catch {
    // ignore storage errors
  }
}

export function hasPublicBrowserUrl(): boolean {
  if (!isEmbeddedApkHost()) return true;
  return Boolean(getCustomApiBase() || REMOTE_LERNOS_URL);
}

export function buildChromeScannerUrl(channel?: string): string | null {
  const originUrl = resolveExternalAppOrigin();
  if (!originUrl) return null;
  const params = new URLSearchParams();
  params.set('mode', 'scanner');
  if (channel && channel.trim() && !channel.includes('@')) {
    params.set('channel', channel.trim().toUpperCase());
  }
  return `${originUrl}/?${params.toString()}`;
}

export function buildChromeWatchUrl(channel?: string): string | null {
  const originUrl = resolveExternalAppOrigin();
  if (!originUrl) return null;
  const params = new URLSearchParams();
  params.set('mode', 'watch');
  if (channel && channel.trim() && !channel.includes('@')) {
    params.set('channel', channel.trim().toUpperCase());
  }
  return `${originUrl}/?${params.toString()}`;
}

export function buildChromeAuthUrl(
  role: 'tablet' | 'smartphone' | 'scanner' | 'watch',
  channel?: string
): string | null {
  const originUrl = resolveExternalAppOrigin();
  if (!originUrl) return null;
  const params = new URLSearchParams();
  if (role === 'scanner' || role === 'watch') {
    params.set('mode', role);
  } else {
    params.set('device', role);
  }
  params.set('auth', 'google');
  if (channel && channel.trim() && !channel.includes('@')) {
    params.set('channel', channel.trim().toUpperCase());
  }
  return `${originUrl}/?${params.toString()}`;
}

export function openExternalChromeUrl(url: string): void {
  if (typeof document === 'undefined' || !url) return;
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

export function formatApiError(err: unknown, embeddedApk: boolean): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const isNetworkFailure =
    err instanceof TypeError ||
    /failed to fetch|networkerror|load failed|network request failed/i.test(raw);

  if (isNetworkFailure) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return 'Keine Internetverbindung auf diesem Gerät.';
    }
    if (embeddedApk) {
      return 'Lokal gespeichert. Für Live-Übertragung im Scanner unter „Live-Server verbinden“ deine Server-URL prüfen.';
    }
    return 'Server-Verbindung fehlgeschlagen. Bitte kurz prüfen und erneut versuchen.';
  }

  return raw || 'Unbekannter Verbindungsfehler.';
}

const netlifyFunctionsOrigins = new Set<string>();

async function parseHealthJson(
  res: Response
): Promise<{ ok: boolean; transport: 'sse' | 'poll' } | null> {
  const ct = res.headers.get('content-type') || '';
  if (!res.ok || !ct.includes('application/json')) return null;
  try {
    const json = (await res.json()) as { ok?: boolean; transport?: string };
    if (json.ok) {
      return {
        ok: true,
        transport: json.transport === 'poll' ? 'poll' : 'sse',
      };
    }
  } catch {
    // ignore malformed json
  }
  return null;
}

async function testHealthEndpoint(
  baseOrigin: string,
  timeoutMs = 6000
): Promise<{ ok: boolean; transport: 'sse' | 'poll'; authProxy?: boolean }> {
  const isDevStudioHost = /^https?:\/\/ais-dev-/i.test(baseOrigin);
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(`${baseOrigin}/api/health`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    const parsed = await parseHealthJson(res);
    if (parsed) {
      netlifyFunctionsOrigins.delete(baseOrigin);
      return parsed;
    }
  } catch {
    if (isDevStudioHost && !isAiStudioDevHost()) {
      return { ok: false, transport: 'sse', authProxy: true };
    }
  }

  if (!isDevStudioHost) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), timeoutMs);
      const fnRes = await fetch(`${baseOrigin}/.netlify/functions/api/health`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      const parsed = await parseHealthJson(fnRes);
      if (parsed) {
        netlifyFunctionsOrigins.add(baseOrigin);
        return parsed;
      }
    } catch {
      // functions endpoint also unreachable
    }
  }

  return { ok: false, transport: 'sse', authProxy: isDevStudioHost && !isAiStudioDevHost() };
}

export async function verifyExternalOriginReachable(originUrl: string): Promise<boolean> {
  const normalized = normalizeServerUrl(originUrl);
  if (!normalized || /^https?:\/\/ais-dev-/i.test(normalized)) {
    return false;
  }
  const check = await testHealthEndpoint(normalized, 4500);
  return check.ok;
}

export async function verifyServerHealth(url: string): Promise<boolean> {
  const normalized = normalizeServerUrl(url);
  if (!normalized) return false;
  const check = await testHealthEndpoint(normalized, 6000);
  return check.ok;
}

export async function probeActiveApiBase(): Promise<string> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    lastProbeReachable = false;
    lastProbeIssue = 'offline';
    return activeRemoteBase;
  }

  const customBase = getCustomApiBase();
  const origin =
    !isEmbeddedApkHost() && typeof window !== 'undefined' ? window.location.origin : '';
  const defaultRemote = normalizeServerUrl(REMOTE_LERNOS_URL);
  const sharedRemote = normalizeServerUrl(SHARED_LERNOS_URL);

  const candidates: string[] = [];
  if (customBase) candidates.push(customBase);
  if (origin && !candidates.includes(origin)) candidates.push(origin);
  if (
    defaultRemote &&
    !/^https?:\/\/ais-dev-/i.test(defaultRemote) &&
    !candidates.includes(defaultRemote)
  ) {
    candidates.push(defaultRemote);
  }
  if (sharedRemote && !candidates.includes(sharedRemote)) {
    candidates.push(sharedRemote);
  }

  let sawAuthProxy = false;
  for (const candidate of candidates) {
    const check = await testHealthEndpoint(candidate, candidate === origin ? 4000 : 6000);
    if (check.ok) {
      activeRemoteBase = candidate;
      lastProbeReachable = true;
      lastProbeIssue = null;
      lastProbeTransport = check.transport;
      return candidate;
    }
    if (check.authProxy) {
      sawAuthProxy = true;
    }
  }

  activeRemoteBase = customBase || '';
  lastProbeReachable = false;
  lastProbeIssue = sawAuthProxy ? 'auth_proxy' : customBase ? 'unreachable' : null;
  lastProbeTransport = 'sse';
  return activeRemoteBase;
}

export function getApiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const base = activeRemoteBase || getCustomApiBase();
  const effectiveOrigin =
    base || (!isEmbeddedApkHost() && typeof window !== 'undefined' ? window.location.origin : '');
  const rewrittenPath =
    effectiveOrigin &&
    netlifyFunctionsOrigins.has(effectiveOrigin) &&
    (normalized === '/api' || normalized.startsWith('/api/'))
      ? `/.netlify/functions/api${normalized.slice(4)}`
      : normalized;

  if (isEmbeddedApkHost()) {
    return base ? `${base}${rewrittenPath}` : rewrittenPath;
  }
  if (
    base &&
    typeof window !== 'undefined' &&
    base !== window.location.origin
  ) {
    return `${base}${rewrittenPath}`;
  }
  return rewrittenPath;
}
