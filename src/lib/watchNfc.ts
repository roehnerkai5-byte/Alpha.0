import {
  isAiStudioDevHost,
  isEmbeddedApkHost,
  REMOTE_LERNOS_URL,
  resolveExternalAppOrigin,
} from './apiBase';
import { getSyncChannelCode } from './storage';

interface NdefWriteRecord {
  recordType: string;
  data?: string;
}

interface NdefReaderInstance {
  write: (
    message: { records: NdefWriteRecord[] },
    options?: { signal?: AbortSignal }
  ) => Promise<void>;
}

type NdefReaderConstructor = new () => NdefReaderInstance;

function resolveWatchBaseOrigin(): string {
  return resolveExternalAppOrigin();
}

export function cleanWatchSyncChannel(channel?: string): string {
  const raw = String(channel || getSyncChannelCode() || 'PFA-26-27B').trim();
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase().slice(0, 32);
  return cleaned || 'PFA-26-27B';
}

export function buildWatchAutoInstallUrl(channel?: string): string {
  const originUrl = resolveWatchBaseOrigin();
  const params = new URLSearchParams();
  params.set('mode', 'watch');
  if (channel && channel.includes('@')) {
    // Email accounts aren't embedded in public NFC URLs; fall back to local sync code
    params.set('channel', cleanWatchSyncChannel(getSyncChannelCode()));
  } else {
    params.set('channel', cleanWatchSyncChannel(channel));
  }
  params.set('autoinstall', '1');
  return `${originUrl}/?${params.toString()}`;
}

export function buildWatchApkDownloadUrl(): string {
  if (typeof window !== 'undefined' && !isEmbeddedApkHost()) {
    return `${window.location.origin}/downloads/watch.apk`;
  }
  const originUrl = resolveWatchBaseOrigin();
  return `${originUrl}/downloads/watch.apk`;
}

export function isInIframeContext(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function hasNdefReaderApi(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { NDEFReader?: unknown }).NDEFReader === 'function'
  );
}

export function isWebNfcSupported(): boolean {
  return hasNdefReaderApi() && !isInIframeContext();
}

export function getStandaloneNfcUrl(hash = ''): string {
  if (typeof window === 'undefined') return `${REMOTE_LERNOS_URL}${hash}`;
  if (isAiStudioDevHost()) {
    const publicBase = resolveExternalAppOrigin();
    return `${publicBase}/${hash}`;
  }
  const cleanHref = window.location.href.split('#')[0];
  return hash ? `${cleanHref}${hash}` : window.location.href;
}

export async function writeWatchNfcTag(
  url: string,
  signal?: AbortSignal
): Promise<void> {
  if (!hasNdefReaderApi()) {
    throw new Error(
      'Web NFC ist in diesem Browser nicht verfügbar. Bitte in Android Chrome (HTTPS) öffnen.'
    );
  }

  if (isInIframeContext()) {
    throw new Error(
      'NFC funktioniert aus Sicherheitsgründen nur direkt in Android Chrome (nicht im eingebetteten Vorschaufenster). Tippe auf „In Chrome für NFC öffnen“.'
    );
  }

  const NDEFReaderCtor = (
    window as unknown as { NDEFReader: NdefReaderConstructor }
  ).NDEFReader;
  const ndef = new NDEFReaderCtor();

  try {
    await ndef.write(
      {
        records: [{ recordType: 'url', data: url }],
      },
      signal ? { signal } : undefined
    );
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    if (
      rawMsg.toLowerCase().includes('top-level') ||
      (err instanceof DOMException && err.name === 'SecurityError')
    ) {
      throw new Error(
        'NFC erfordert ein direktes Browser-Tab (kein Vorschau-iFrame). Öffne die Seite über „In Chrome für NFC öffnen“.'
      );
    }
    if (err instanceof DOMException) {
      if (err.name === 'AbortError') {
        throw new Error('NFC-Vorgang abgebrochen.');
      }
      if (err.name === 'NotAllowedError') {
        throw new Error(
          'NFC-Berechtigung wurde abgelehnt. Bitte NFC in den Android-Einstellungen aktivieren und erneut tippen.'
        );
      }
      if (err.name === 'NotSupportedError') {
        throw new Error(
          'Dieses Gerät oder der aktuelle NFC-Modus unterstützt kein Schreiben.'
        );
      }
      if (err.name === 'NetworkError' || err.name === 'NotReadableError') {
        throw new Error(
          'Verbindung während des NFC-Kontakts unterbrochen. Handy ruhig 1–2 Sekunden an die Uhr halten.'
        );
      }
    }
    throw new Error(
      rawMsg || 'NFC-Übertragung fehlgeschlagen.'
    );
  }
}
