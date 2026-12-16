import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  Loader2,
  Nfc,
  ScanLine,
  ShieldCheck,
  Smartphone,
  Tablet,
  Trash2,
  Upload,
  Watch,
  X,
} from 'lucide-react';
import { isAiStudioDevHost } from '../../lib/apiBase';
import { downloadProtectedArchive } from '../../lib/downloadHelper';
import { getSyncChannelCode, setSyncChannelCode } from '../../lib/storage';
import {
  buildWatchAutoInstallUrl,
  getStandaloneNfcUrl,
  isInIframeContext,
  isWebNfcSupported,
  writeWatchNfcTag,
} from '../../lib/watchNfc';
import { WatchQrCodeBox } from '../os/WatchQrCodeBox';
import type { LernOsTarget } from './ApkBuilderHub';
import { LernOsLogo } from './LernOsLogo';

export interface ApkStatus {
  available: boolean;
  downloadUrl: string | null;
  fileName?: string;
  version?: string;
  minAndroid?: string;
  changelog?: string;
  sizeBytes?: number;
  sha256?: string;
  uploadedAt?: number;
}

interface ApkDownloadSectionProps {
  apkStatus: ApkStatus;
  lernOsStatuses?: Record<LernOsTarget, ApkStatus>;
  loadingStatus: boolean;
  onStatusChanged: () => Promise<void>;
  onOpenLernOsMode?: (target: LernOsTarget) => void;
  staticHost?: boolean;
  isAdmin?: boolean;
  adminToken?: string;
  onUnauthorized?: () => void;
}

function formatMb(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const PUBLIC_ANDROID_APPS: Array<{
  id: LernOsTarget;
  title: string;
  subtitle: string;
  fileName: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'tablet',
    title: '$coolZz.HooD Tablet',
    subtitle:
      'Vollbild-Arbeitsplatz mit Fachbuch, Collegeblock, Schulkalender, Hausaufgaben-.DOC-Empfang, Gruppenarbeit-KI (.pptx & Referat-Termin), Gmail, WhatsApp Stumm-Sync & KI-Tutor.',
    fileName: 'LernOS-Tablet.apk',
    icon: <Tablet className="w-5 h-5 text-cyan-400" />,
  },
  {
    id: 'handy',
    title: '$coolZz.HooD Handy',
    subtitle:
      'Kompakte Smartphone-App mit Stundenplan, Schulkalender (Hausaufgaben, Referat, Klausur), WhatsApp Stumm-Sync, Gmail, Scanner & Live-Notizen.',
    fileName: 'LernOS-Handy.apk',
    icon: <Smartphone className="w-5 h-5 text-yellow-300" />,
  },
  {
    id: 'scanner',
    title: '$coolZz.HooD Scanner',
    subtitle:
      'Arbeitsblätter & Hausaufgaben scannen: KI erstellt fertige .DOC-Datei + Bildvorschau, sendet live ans Tablet & trägt Termine automatisch im Schulkalender ein.',
    fileName: 'LernOS-Scanner.apk',
    icon: <ScanLine className="w-5 h-5 text-teal-400" />,
  },
  {
    id: 'watch',
    title: '$coolZz.HooD Watch',
    subtitle:
      'Eigenständige Smartwatch-App mit „Nächstes Ereignis“-Widget, Watch-Schulkalender zum Abhaken, Stundenplan-Ringen, Spicker-Karten, Timer & NFC Auto-Install.',
    fileName: 'LernOS-Watch.apk',
    icon: <Watch className="w-5 h-5 text-pink-400" />,
  },
];

export const ApkDownloadSection: React.FC<ApkDownloadSectionProps> = ({
  apkStatus,
  lernOsStatuses,
  loadingStatus,
  onStatusChanged,
  onOpenLernOsMode,
  staticHost = false,
  isAdmin = false,
  adminToken = '',
  onUnauthorized,
}) => {
  const [showUploadPanel, setShowUploadPanel] = useState(false);
  const [versionInput, setVersionInput] = useState('2.0.0-alpha');
  const [minAndroidInput, setMinAndroidInput] = useState('Android 9.0+');
  const [changelogInput, setChangelogInput] = useState(
    '$coolZz.HooD v2.0.0-alpha: Watch-APK & Live-Server-URL-Fix, Supabase v2.0 Echtzeit-Sync, bereinigte Assets, Google-Anmeldung in Tablet & Scanner, Hausaufgaben-Scanner (.DOC & Bild), Schulkalender & Watch-Widget.'
  );
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [showWatchNfcPanel, setShowWatchNfcPanel] = useState(false);
  const [watchNfcChannel, setWatchNfcChannel] = useState(() => getSyncChannelCode());
  const [watchNfcState, setWatchNfcState] = useState<'idle' | 'waiting' | 'success' | 'error'>('idle');
  const [watchNfcMessage, setWatchNfcMessage] = useState<string | null>(null);
  const [copiedWatchUrl, setCopiedWatchUrl] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const watchNfcAbortRef = useRef<AbortController | null>(null);
  const authHeaders = adminToken ? { Authorization: `Bearer ${adminToken}` } : undefined;

  const handleCopySha = async () => {
    if (!apkStatus.sha256) return;
    try {
      await navigator.clipboard.writeText(apkStatus.sha256);
      setCopiedHash(true);
      window.setTimeout(() => setCopiedHash(false), 2000);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  };

  const handleApkFile = async (file: File) => {
    setUploadError(null);
    setUploadSuccess(null);

    if (!file.name.toLowerCase().endsWith('.apk')) {
      setUploadError('Bitte wähle eine gültige .apk-Datei aus.');
      return;
    }

    setUploading(true);
    try {
      const buffer = await file.arrayBuffer();
      const res = await fetch('/api/apk/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/vnd.android.package-archive',
          'x-apk-filename': file.name,
          'x-apk-version': versionInput.trim() || '2.0.0-alpha',
          'x-apk-min-android': minAndroidInput.trim() || 'Android 9.0+',
          'x-apk-changelog': encodeURIComponent(
            changelogInput.trim() || '$coolZz.HooD Android-Release v2.0.0-alpha.'
          ),
          ...(authHeaders ?? {}),
        },
        body: buffer,
      });

      if (res.status === 401) {
        onUnauthorized?.();
        return;
      }

      const ct = res.headers.get('content-type') || '';
      const raw = await res.text();
      let data: { error?: string } = {};
      if (ct.includes('application/json')) {
        try {
          data = JSON.parse(raw) as { error?: string };
        } catch {
          // non-JSON response
        }
      }
      if (!res.ok || !ct.includes('application/json')) {
        throw new Error(
          data.error ||
            'APK-Upload benötigt den aktiven Server.'
        );
      }

      await onStatusChanged();
      setShowUploadPanel(false);
      setUploadSuccess(
        `${file.name} wurde erfolgreich gespeichert und steht im Adminbereich bereit.`
      );
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Fehler beim Hochladen der APK-Datei.'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteApk = async () => {
    setRemoving(true);
    setUploadError(null);
    setUploadSuccess(null);
    try {
      const res = await fetch('/api/apk', {
        method: 'DELETE',
        headers: authHeaders,
      });
      if (res.status === 401) {
        onUnauthorized?.();
        return;
      }
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('application/json')) {
        throw new Error('Konnte APK nicht entfernen.');
      }
      await onStatusChanged();
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Fehler beim Entfernen der APK.'
      );
    } finally {
      setRemoving(false);
    }
  };

  // =====================================================
  // PUBLIC VIEW: Simple Android Apps + 3-Step Install Guide
  // =====================================================
  if (!isAdmin) {
    return (
      <section
        id="installation"
        className="py-20 sm:py-28 border-t border-slate-800/80"
      >
        <div className="max-w-6xl mx-auto px-5 sm:px-8">
          <div className="max-w-2xl mb-12">
            <div className="text-xs font-medium text-cyan-400 mb-3">
              Android &amp; Web-App · Aktuelles Release v2.0.0-alpha
            </div>
            <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white text-balance">
              Signierte Apps für Tablet, Smartphone, Scanner, Watch &amp; Portal
            </h2>
            <p className="mt-3 text-base text-slate-400 leading-relaxed">
              Starte jede $coolZz.HooD-App direkt im Browser oder lade das aktuelle v2.0.0-alpha-Paket
              mit repariertem Watch-Sync, Supabase v2.0, Google-Login, Hausaufgaben-Scanner (.DOC &amp; Bild),
              Schulkalender und WhatsApp Stumm-Sync auf dein Android-Gerät.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left: Public Simple Apps Cards */}
            <div className="lg:col-span-7 space-y-4">
              {loadingStatus ? (
                <div className="rounded-2xl bg-[#0d1017]/90 border border-slate-800 p-6 flex items-center gap-3 text-sm text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin text-cyan-400" />
                  <span>App-Pakete werden geladen...</span>
                </div>
              ) : (
                PUBLIC_ANDROID_APPS.map((appItem) => {
                  const st = lernOsStatuses?.[appItem.id];
                  const canDownload = Boolean(st?.available && st.downloadUrl);
                  const isWatch = appItem.id === 'watch';
                  const watchNfcUrl = isWatch ? buildWatchAutoInstallUrl(watchNfcChannel) : '';
                  const nfcSupported = isWebNfcSupported();

                  return (
                    <div
                      key={appItem.id}
                      className="rounded-2xl bg-[#0d1017]/90 border border-slate-800 p-5 sm:p-6 space-y-4"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                        <div className="flex items-start gap-4 min-w-0">
                          <div className="w-11 h-11 rounded-xl bg-[#07080c] border border-slate-800 flex items-center justify-center shrink-0">
                            {appItem.icon}
                          </div>
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-base font-semibold text-white">
                                {appItem.title}
                              </h3>
                              {st?.version && (
                                <span className="text-xs font-mono-tabular text-slate-400">
                                  v{st.version}
                                </span>
                              )}
                              {st?.sizeBytes ? (
                                <span className="text-xs font-mono-tabular text-slate-500">
                                  · {formatMb(st.sizeBytes)}
                                </span>
                              ) : null}
                            </div>
                            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                              {appItem.subtitle}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                          {canDownload && st?.downloadUrl && (
                            <button
                              type="button"
                              disabled={downloadingKey === appItem.id}
                              onClick={async () => {
                                setUploadError(null);
                                setDownloadingKey(appItem.id);
                                const result = await downloadProtectedArchive(
                                  st.downloadUrl!,
                                  st.fileName || appItem.fileName
                                );
                                setDownloadingKey(null);
                                if (!result.ok && result.error) {
                                  setUploadError(result.error);
                                }
                              }}
                              className="min-h-[44px] px-4 py-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-xs font-bold inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
                            >
                              {downloadingKey === appItem.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {downloadingKey === appItem.id ? 'Lädt…' : 'Android APK'}
                              </span>
                            </button>
                          )}

                          {isWatch && (
                            <button
                              type="button"
                              onClick={() => {
                                setShowWatchNfcPanel((v) => !v);
                                setWatchNfcMessage(null);
                                setWatchNfcState('idle');
                              }}
                              className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                            >
                              <Nfc className="w-3.5 h-3.5" />
                              <span>Per NFC an Uhr</span>
                            </button>
                          )}

                          {onOpenLernOsMode && (
                            <button
                              type="button"
                              onClick={() => onOpenLernOsMode(appItem.id)}
                              className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-200 hover:text-white text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                            >
                              <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                              <span>Im Browser starten</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {isWatch && showWatchNfcPanel && (
                        <div className="rounded-xl bg-slate-950/90 border border-indigo-800/60 p-4 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs font-semibold text-white">
                              <Nfc className="w-4 h-4 text-indigo-400" />
                              <span>Uhr per NFC verbinden & installieren</span>
                            </div>
                            <button
                              type="button"
                              aria-label="NFC-Bereich schließen"
                              onClick={() => {
                                watchNfcAbortRef.current?.abort();
                                setShowWatchNfcPanel(false);
                              }}
                              className="p-1 text-slate-400 hover:text-white cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>

                          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                            <label className="text-xs text-slate-400 shrink-0">
                              Sync-Code:
                            </label>
                            <input
                              type="text"
                              value={watchNfcChannel}
                              onChange={(e) => {
                                const cleaned = setSyncChannelCode(e.target.value);
                                setWatchNfcChannel(e.target.value.toUpperCase());
                                if (cleaned) {
                                  // keep local storage updated
                                }
                              }}
                              placeholder="PFA-26-27B"
                              className="h-10 px-3 rounded-xl bg-slate-900 border border-slate-800 text-xs font-mono-tabular text-white focus:outline-none focus:border-indigo-500 sm:w-44"
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5">
                            {nfcSupported ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  if (watchNfcState === 'waiting') {
                                    watchNfcAbortRef.current?.abort();
                                    setWatchNfcState('idle');
                                    setWatchNfcMessage(null);
                                    return;
                                  }
                                  const controller = new AbortController();
                                  watchNfcAbortRef.current = controller;
                                  setWatchNfcState('waiting');
                                  setWatchNfcMessage(
                                    'Halte dein Handy jetzt 1–2 Sekunden ruhig an die Uhr…'
                                  );
                                  try {
                                    await writeWatchNfcTag(watchNfcUrl, controller.signal);
                                    setWatchNfcState('success');
                                    setWatchNfcMessage(
                                      'NFC übertragen! Auf der Uhr einmal zustimmen — Watch-App startet bzw. installiert automatisch.'
                                    );
                                  } catch (err) {
                                    setWatchNfcState('error');
                                    setWatchNfcMessage(
                                      err instanceof Error
                                        ? err.message
                                        : 'NFC-Übertragung fehlgeschlagen.'
                                    );
                                  } finally {
                                    watchNfcAbortRef.current = null;
                                  }
                                }}
                                className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                              >
                                {watchNfcState === 'waiting' ? (
                                  <>
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    <span>Warte auf Uhr… (Abbrechen)</span>
                                  </>
                                ) : (
                                  <>
                                    <Nfc className="w-3.5 h-3.5" />
                                    <span>Handy per NFC an Uhr halten</span>
                                  </>
                                )}
                              </button>
                            ) : isInIframeContext() ? (
                              <a
                                href={getStandaloneNfcUrl('#installation')}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-2"
                              >
                                <Nfc className="w-3.5 h-3.5" />
                                <span>In Chrome für NFC öffnen</span>
                              </a>
                            ) : (
                              <div className="text-xs text-amber-300">
                                NFC-Schreiben erfordert Android Chrome (HTTPS). Link alternativ kopieren oder direkt auf der Uhr öffnen:
                              </div>
                            )}

                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(watchNfcUrl);
                                  setCopiedWatchUrl(true);
                                  window.setTimeout(() => setCopiedWatchUrl(false), 2000);
                                } catch {
                                  // ignore clipboard error
                                }
                              }}
                              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              {copiedWatchUrl ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                                  <span>Link kopiert</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Link kopieren</span>
                                </>
                              )}
                            </button>

                            {isAiStudioDevHost() && onOpenLernOsMode ? (
                              <button
                                type="button"
                                onClick={() => onOpenLernOsMode('watch')}
                                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <Watch className="w-3.5 h-3.5 text-cyan-400" />
                                <span>Watch hier öffnen</span>
                              </button>
                            ) : (
                              <a
                                href={watchNfcUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>Auf Uhr öffnen</span>
                              </a>
                            )}
                          </div>

                          <WatchQrCodeBox url={watchNfcUrl} />

                          {watchNfcMessage && (
                            <div
                              className={`rounded-lg px-3 py-2 text-xs ${
                                watchNfcState === 'error'
                                  ? 'bg-rose-950/70 text-rose-200 border border-rose-800/70'
                                  : watchNfcState === 'success'
                                  ? 'bg-emerald-950/70 text-emerald-200 border border-emerald-800/70'
                                  : 'bg-indigo-950/70 text-indigo-200 border border-indigo-800/70'
                              }`}
                            >
                              {watchNfcMessage}
                            </div>
                          )}

                          <p className="text-[11px] text-slate-400 leading-relaxed">
                            Nach dem NFC-Kontakt einmal auf der Uhr zustimmen; Android öffnet dann direkt die Watch-App bzw. den einmaligen System-Dialog „Installieren“.
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {!loadingStatus && apkStatus?.available && apkStatus.downloadUrl && (
                <div className="rounded-2xl bg-[#0d1017]/90 border border-slate-800 p-5 sm:p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                    <div className="flex items-start gap-4 min-w-0">
                      <div className="w-11 h-11 rounded-xl bg-[#07080c] border border-slate-800 flex items-center justify-center shrink-0">
                        <LernOsLogo size={26} />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-white">
                            $coolZz.HooD Portal (netffly.apk)
                          </h3>
                          {apkStatus.version && (
                            <span className="text-xs font-mono-tabular text-slate-400">
                              v{apkStatus.version}
                            </span>
                          )}
                          {apkStatus.sizeBytes ? (
                            <span className="text-xs font-mono-tabular text-slate-500">
                              · {formatMb(apkStatus.sizeBytes)}
                            </span>
                          ) : null}
                        </div>
                        <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                          Vollständige $coolZz.HooD-Portal-App im dunklen Studio-Design mit direktem Start aller Modi (Tablet, Handy, Scanner, Watch) und Google-Anmeldung.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <button
                        type="button"
                        disabled={downloadingKey === 'netffly'}
                        onClick={async () => {
                          setUploadError(null);
                          setDownloadingKey('netffly');
                          const result = await downloadProtectedArchive(
                            apkStatus.downloadUrl!,
                            apkStatus.fileName || 'netffly.apk'
                          );
                          setDownloadingKey(null);
                          if (!result.ok && result.error) {
                            setUploadError(result.error);
                          }
                        }}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-xs font-bold inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
                      >
                        {downloadingKey === 'netffly' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {downloadingKey === 'netffly' ? 'Lädt…' : 'Android APK'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {uploadError && (
                <div className="rounded-xl bg-rose-950/60 border border-rose-800/70 px-4 py-3 text-xs text-rose-200 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                  <span>{uploadError}</span>
                </div>
              )}
            </div>

            {/* Right: 3-Step Sideloading Guide */}
            <div className="lg:col-span-5">
              <div className="rounded-2xl bg-[#0d1017]/80 border border-slate-800/90 p-6 sm:p-7 space-y-6">
                <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
                  <Smartphone className="w-4 h-4 text-cyan-400" />
                  <span>In 3 Schritten auf Android einrichten</span>
                </div>

                <ol className="space-y-5">
                  <li className="space-y-1">
                    <div className="text-sm font-semibold text-white">
                      01. App auswählen & laden
                    </div>
                    <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                      Wähle Tablet, Handy, Scanner oder Watch und tippe auf „Android APK“ — oder
                      nutze die App direkt ohne Download im Browser.
                    </p>
                  </li>
                  <li className="pt-4 border-t border-slate-800/80 space-y-1">
                    <div className="text-sm font-semibold text-white">
                      02. Installation erlauben
                    </div>
                    <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                      Öffne die heruntergeladene Datei. Falls Android fragt, bestätige
                      einmalig die Installation aus deinem Browser.
                    </p>
                  </li>
                  <li className="pt-4 border-t border-slate-800/80 space-y-1">
                    <div className="text-sm font-semibold text-white">
                      03. Synchronisieren &amp; loslegen
                    </div>
                    <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                      Gescannte Hausaufgaben (.DOC &amp; Bild), Schulkalender-Termine (inkl.
                      Referate &amp; Klausuren), Watch-Widget, Gmail-Abgaben und WhatsApp Stumm-Sync
                      bleiben über deinen Sync-Code auf allen Geräten live aktuell.
                    </p>
                  </li>
                </ol>

                <div className="pt-4 border-t border-slate-800/80 space-y-2.5">
                  <div className="text-xs font-semibold text-cyan-300">
                    Neu im aktuellen Update (v2.0.0-alpha)
                  </div>
                  <ul className="space-y-1.5 text-xs text-slate-400">
                    <li className="flex items-start gap-2">
                      <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                      <span>
                        Hausaufgaben-Scan: KI erstellt Word-.DOC &amp; Bildvorschau, sendet live ans Tablet und trägt den Termin ein.
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                      <span>
                        Schulkalender &amp; Watch-Widget „Nächstes Ereignis“ inkl. Abhaken direkt am Handgelenk.
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                      <span>
                        PowerPoint-KI fragt am Ende den Abgabetermin ab &amp; speichert ihn als Referat im Kalender.
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                      <span>
                        $coolZz.HooD Studio-Design, 10s Intro-GIF, Gmail-Versand &amp; lautloser WhatsApp Stumm-Sync.
                      </span>
                    </li>
                  </ul>
                </div>

                <div className="pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs text-slate-400">
                    Alle Neuerungen &amp; Verknüpfungen als Textdatei:
                  </span>
                  <a
                    href={staticHost ? '/README.txt' : '/downloads/README.txt'}
                    download="coolZz-HooD-README.txt"
                    className="min-h-[38px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-cyan-300 inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>README.txt laden</span>
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    );
  }

  // =====================================================
  // ADMIN VIEW: Protected Portal/Base APK Uploader & Manager
  // =====================================================
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div className="text-xs font-medium text-sky-400">
          Portal-APK Verwaltung
        </div>
        <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
          Signiertes $coolZz.HooD-Portal-Paket
        </h2>
        <p className="text-sm text-slate-400 max-w-2xl">
          Hinterlege oder aktualisiere hier die optionale Gesamt-APK inklusive SHA-256-Prüfsumme
          und Release-Hinweisen.
        </p>
      </div>

      <div className="rounded-2xl bg-slate-900/70 border border-slate-800 p-6 sm:p-8 space-y-6">
        <input
          ref={fileInputRef}
          type="file"
          accept=".apk,application/vnd.android.package-archive"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleApkFile(f);
            e.currentTarget.value = '';
          }}
        />

        {loadingStatus ? (
          <div className="py-10 flex items-center gap-3 text-sm text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin text-sky-500" />
            <span>Release-Status wird geprüft...</span>
          </div>
        ) : apkStatus.available && apkStatus.downloadUrl ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs text-slate-400 font-mono-tabular">
                  <span>Version {apkStatus.version}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatMb(apkStatus.sizeBytes)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{apkStatus.minAndroid}</span>
                </div>
                <h3 className="text-xl font-semibold text-white">
                  {apkStatus.fileName || 'netffly.apk'}
                </h3>
                {apkStatus.changelog && (
                  <p className="text-sm text-slate-400">{apkStatus.changelog}</p>
                )}
              </div>
            </div>

            {apkStatus.sha256 && (
              <div className="pt-4 border-t border-slate-800/80">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-xs text-slate-400 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>SHA-256 Prüfsumme</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleCopySha}
                    className="text-xs text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedHash ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Kopiert</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Kopieren</span>
                      </>
                    )}
                  </button>
                </div>
                <div className="font-mono-tabular text-xs text-slate-300 bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 break-all">
                  {apkStatus.sha256}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                disabled={downloadingKey === 'portal'}
                onClick={async () => {
                  if (!apkStatus.downloadUrl) return;
                  setUploadError(null);
                  setDownloadingKey('portal');
                  const result = await downloadProtectedArchive(
                    apkStatus.downloadUrl,
                    apkStatus.fileName || 'netffly.apk',
                    authHeaders
                  );
                  setDownloadingKey(null);
                  if (!result.ok && result.error) {
                    setUploadError(result.error);
                  }
                }}
                className="min-h-[46px] px-6 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                {downloadingKey === 'portal' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>
                  {downloadingKey === 'portal'
                    ? 'APK wird geladen…'
                    : `APK herunterladen (${formatMb(apkStatus.sizeBytes)})`}
                </span>
              </button>

              {!staticHost && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowUploadPanel((v) => !v)}
                    className="min-h-[46px] px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Neue Version hochladen</span>
                  </button>

                  <button
                    type="button"
                    disabled={removing}
                    onClick={handleDeleteApk}
                    aria-label="APK entfernen"
                    className="min-h-[46px] px-3.5 rounded-xl border border-slate-800 hover:border-rose-500/50 text-slate-400 hover:text-rose-400 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Entfernen</span>
                  </button>
                </>
              )}
            </div>
          </>
        ) : (
          <div className="space-y-5">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-sky-500/12 text-sky-400 flex items-center justify-center shrink-0">
                <FileArchive className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-semibold text-white">
                  Portal-APK im Adminbereich hinterlegen
                </h3>
                <p className="text-sm text-slate-400 leading-relaxed">
                  Lade hier eine signierte{' '}
                  <span className="font-mono-tabular text-slate-200">netffly.apk</span> hoch.
                  Der Server prüft automatisch die Signatur und berechnet den SHA-256-Hash.
                </p>
              </div>
            </div>

            {!staticHost && (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowUploadPanel(true)}
                  className="min-h-[46px] px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>netffly.apk hochladen</span>
                </button>
              </div>
            )}
          </div>
        )}

        {uploadSuccess && (
          <div className="rounded-xl bg-emerald-950/60 border border-emerald-800/70 px-4 py-3 text-xs text-emerald-200 flex items-start gap-2.5">
            <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
            <span>{uploadSuccess}</span>
          </div>
        )}

        {uploadError && (
          <div className="rounded-xl bg-rose-950/60 border border-rose-800/70 px-4 py-3 text-xs text-rose-200 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <span>{uploadError}</span>
          </div>
        )}

        {!staticHost && showUploadPanel && (
          <div className="pt-5 border-t border-slate-800 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">
                  App-Version
                </label>
                <input
                  type="text"
                  value={versionInput}
                  onChange={(e) => setVersionInput(e.target.value)}
                  placeholder="2.0.0-alpha"
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white font-mono-tabular focus:outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">
                  Mindestanforderung
                </label>
                <input
                  type="text"
                  value={minAndroidInput}
                  onChange={(e) => setMinAndroidInput(e.target.value)}
                  placeholder="Android 9.0+"
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1.5">
                Release-Hinweis
              </label>
              <input
                type="text"
                value={changelogInput}
                onChange={(e) => setChangelogInput(e.target.value)}
                placeholder="$coolZz.HooD Release für Android-Smartphone und Tablet"
                className="w-full h-11 px-3.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-sky-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[44px] px-5 rounded-xl bg-white hover:bg-slate-200 text-slate-950 text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
              >
                {uploading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>APK wird geprüft & gespeichert...</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" />
                    <span>.apk-Datei auswählen</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowUploadPanel(false)}
                className="min-h-[44px] px-4 rounded-xl text-xs font-medium text-slate-400 hover:text-white cursor-pointer"
              >
                Abbrechen
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
