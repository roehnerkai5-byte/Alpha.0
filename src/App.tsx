import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  Check,
  ChevronDown,
  Loader2,
  Lock,
  Mail,
  ScanLine,
  ShieldCheck,
  Tablet,
  Watch,
} from 'lucide-react';
import type { AdminTab } from './components/netffly/AdminPortalView';
import type { LernOsTarget } from './components/netffly/ApkBuilderHub';
import {
  ApkDownloadSection,
  type ApkStatus,
} from './components/netffly/ApkDownloadSection';
import { COOLZZ_LOGO_SRC, LernOsLogo } from './components/netffly/LernOsLogo';
import { LernOsWorkspace } from './components/os/LernOsWorkspace';
import { StartupIntro } from './components/os/StartupIntro';
import { WatchWorkspace } from './components/os/WatchWorkspace';
import type { AppId } from './types/os';

const CHUNK_RELOAD_GUARD_KEY = 'coolzz_chunk_reload_once_v1';

const AdminPortalView = lazy(async () => {
  try {
    const m = await import('./components/netffly/AdminPortalView');
    return { default: m.AdminPortalView };
  } catch (err) {
    try {
      const alreadyRetried = sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) === '1';
      if (!alreadyRetried) {
        sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, '1');
        if ('caches' in window) {
          const keys = await window.caches.keys();
          await Promise.all(keys.map((k) => window.caches.delete(k)));
        }
        if ('serviceWorker' in navigator && window.location.hostname !== 'appassets.lernos.local') {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister()));
        }
        window.location.reload();
      }
    } catch {
      // fall through to ErrorBoundary
    }
    throw err;
  }
});

const TABLET_IMG = '/src/assets/images/lernos_tablet_study_1797266451439.jpg';
const SCANNER_IMG = '/src/assets/images/worksheet_scanner_hero_1796931379995.jpg';
const KI_TUTOR_IMG = '/src/assets/images/feature_ki_tutor_study_1797374820069.jpg';
const GMAIL_IMG = '/src/assets/images/feature_gmail_teacher_1797374819815.jpg';
const GRUPPENARBEIT_IMG = '/src/assets/images/feature_gruppenarbeit_slides_1797374819098.jpg';
const WHATSAPP_IMG = '/src/assets/images/feature_whatsapp_silent_1797374819703.jpg';
const WATCH_IMG = '/src/assets/images/feature_watch_sync_1797374819945.jpg';
const SCHULKALENDER_IMG = '/src/assets/images/feature_schulkalender_doc_1797383847526.jpg';

type PreviewTab = 'tablet' | 'smartphone' | 'scanner' | 'watch';

const PREVIEW_TABS: Array<{
  id: PreviewTab;
  label: string;
  headline: string;
  description: string;
  specs: string[];
  launchMode: 'tablet' | 'smartphone' | 'scanner' | 'watch';
  launchLabel: string;
  image: string;
  imageAlt: string;
}> = [
  {
    id: 'tablet',
    label: 'Tablet',
    headline: 'Split-Screen aus Fachbuch, Collegeblock & Schulkalender',
    description:
      'Arbeite randlos im Querformat: links Fachbuch oder KI-.DOC-Hausaufgabenbild, rechts Notizen — plus Monats-Schulkalender, Gruppenarbeit-PowerPoint, Gmail und KI-Tutor.',
    specs: ['Split-Screen-Arbeitsplatz', 'Schulkalender & Ordner', '.DOC-, PDF- & .PPTX-Export'],
    launchMode: 'tablet',
    launchLabel: 'Tablet-Ansicht starten',
    image: TABLET_IMG,
    imageAlt: '$coolZz.HooD Tablet Split-Screen mit Fachbuch und Notizen',
  },
  {
    id: 'smartphone',
    label: 'Smartphone',
    headline: 'Stundenplan, Schulkalender & lautlose WhatsApp-Chats',
    description:
      'Für den Schulalltag unterwegs optimiert: aktuelle Unterrichtsstunde, Abgaben im Schulkalender und ausgewählte WhatsApp-Chats komplett stumm im Hintergrund.',
    specs: ['Live-Stundenplan & Kalender', 'WhatsApp Stumm-Sync', 'Offline-Speicher'],
    launchMode: 'smartphone',
    launchLabel: 'Smartphone-Ansicht starten',
    image: WHATSAPP_IMG,
    imageAlt: '$coolZz.HooD Smartphone-Modus mit lautlosen Chats und Schulkalender',
  },
  {
    id: 'scanner',
    label: 'Scanner',
    headline: 'Arbeitsblätter & Hausaufgaben scannen — als .DOC & Bild',
    description:
      'Fotografiere Arbeitsblätter oder Hausaufgaben ab: die KI erstellt fertige Lösungen als Word-.DOC und Bildvorschau, sendet sie live ans Tablet und legt den Schulkalender-Termin an.',
    specs: ['Hausaufgaben → .DOC & Bild', 'Live ans Tablet', 'Auto-Termin im Schulkalender'],
    launchMode: 'scanner',
    launchLabel: 'Scanner jetzt öffnen',
    image: SCANNER_IMG,
    imageAlt: '$coolZz.HooD Arbeitsblatt- und Hausaufgaben-Scanner mit Live-Spiegelung ans Tablet',
  },
  {
    id: 'watch',
    label: 'Watch',
    headline: 'Watch-App mit „Nächstes Ereignis“-Widget & Schulkalender',
    description:
      'Eigenständige Smartwatch-App: zeigt das nächste Schulkalender-Ereignis direkt auf dem Startscreen, den kompletten Watch-Schulkalender zum Abhaken, Stundenplan-Ringe, Spicker & Timer.',
    specs: ['Nächstes-Ereignis-Widget', 'Watch-Schulkalender', 'Spicker & NFC Auto-Install'],
    launchMode: 'watch',
    launchLabel: 'Watch-App starten',
    image: WATCH_IMG,
    imageAlt: '$coolZz.HooD Smartwatch-App mit Nächstes-Ereignis-Widget und Tablet-Sync',
  },
];

const FAQ_ITEMS = [
  {
    q: 'Welche Apps sind in $coolZz.HooD v2.0.0-alpha direkt nutzbar?',
    a: 'Du hast sofortigen Zugriff auf 11 abgestimmte Lern-Apps: Fachbuch, Collegeblock, Arbeitsblatt- & Hausaufgaben-Scanner, Mein Ordner, Stundenplan, Hausaufgaben, Schulkalender, Gmail, Gruppenarbeit KI, WhatsApp Stumm-Sync und den KI-Tutor.',
  },
  {
    q: 'Was passiert beim Scannen einer Hausaufgabe im Scanner?',
    a: 'Sobald du eine Hausaufgabe fotografierst oder hochlädst, löst die KI sie automatisch, erzeugt ein herunterladbares Word-Dokument (.doc) sowie ein gerendertes Vorschaubild in der App, sendet alles live ans Tablet und legt den Termin direkt im Schulkalender an.',
  },
  {
    q: 'Wie sind Schulkalender, Gruppenarbeit-PowerPoint und Smartwatch verbunden?',
    a: 'Am Ende jeder KI-PowerPoint fragt $coolZz.HooD automatisch nach dem Abgabetermin und trägt ihn als „Referat“ in den Schulkalender ein. Über deinen Sync-Code erscheinen Hausaufgaben, Referate und Klausuren live auf der Watch inklusive „Nächstes Ereignis“-Widget.',
  },
  {
    q: 'Wie landen gescannte Arbeitsblätter vom Handy auf dem Tablet?',
    a: 'Verbinde Handy, Scanner, Tablet und Watch über denselben Sync-Code. Jeder Scan erscheint sofort in „Mein Ordner“, im Schulkalender und direkt auf dem Tablet — inklusive Google-Docs-, PDF- oder .DOC-Export.',
  },
  {
    q: 'Funktioniert $coolZz.HooD sowohl im Browser als auch als Android-APK?',
    a: 'Ja. Alle 11 Module laufen sofort als Web-App & PWA mit Offline-Speicher. Zusätzlich stehen unter #installation 5 separate, signierte Android-APKs (Tablet, Handy, Scanner, Watch, Portal) samt NFC-Installation für die Uhr bereit.',
  },
];

type LernOsMode = 'scanner' | 'watch' | 'tablet' | 'smartphone' | 'auto';

const VALID_APP_IDS: ReadonlySet<AppId> = new Set<AppId>([
  'fachbuch',
  'collegeblock',
  'scanner',
  'ordner',
  'stundenplan',
  'hausaufgaben',
  'schulkalender',
  'ki',
  'gmail',
  'gruppenarbeit',
  'whatsapp',
]);

function parseAppIdParam(raw: string | null): AppId | undefined {
  const cleaned = (raw || '').trim().toLowerCase() as AppId;
  return VALID_APP_IDS.has(cleaned) ? cleaned : undefined;
}

type AppView =
  | { kind: 'portal' }
  | { kind: 'admin'; tab: AdminTab }
  | { kind: 'lernos'; mode: LernOsMode; app?: AppId };

function resolveAppViewFromLocation(): AppView {
  if (typeof window === 'undefined') return { kind: 'portal' };
  try {
    const pathname = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
    const params = new URLSearchParams(window.location.search);
    const modeParam = (params.get('mode') || '').trim().toLowerCase();
    const deviceParam = (params.get('device') || '').trim().toLowerCase();
    const appParam = parseAppIdParam(params.get('app'));

    const normalizedPath = pathname.toLowerCase();
    if (normalizedPath === '/admin') {
      return { kind: 'admin', tab: 'overview' };
    }
    if (normalizedPath === '/aaa') {
      return { kind: 'admin', tab: 'aaa' };
    }
    if (
      modeParam === 'scanner' ||
      modeParam === 'scan' ||
      normalizedPath === '/scanner' ||
      normalizedPath === '/scan'
    ) {
      return { kind: 'lernos', mode: 'scanner', app: appParam };
    }
    if (
      modeParam === 'watch' ||
      deviceParam === 'watch' ||
      normalizedPath === '/watch' ||
      normalizedPath === '/uhr' ||
      normalizedPath === '/lernos-watch'
    ) {
      return { kind: 'lernos', mode: 'watch' };
    }
    if (deviceParam === 'tablet' || modeParam === 'tablet' || normalizedPath === '/tablet') {
      return { kind: 'lernos', mode: 'tablet', app: appParam };
    }
    if (deviceParam === 'smartphone' || modeParam === 'smartphone' || normalizedPath === '/handy') {
      return { kind: 'lernos', mode: 'smartphone', app: appParam };
    }
    if (normalizedPath === '/lernos' || normalizedPath === '/lernios' || appParam) {
      return { kind: 'lernos', mode: 'auto', app: appParam };
    }
  } catch {
    // ignore malformed location
  }
  return { kind: 'portal' };
}

export function App() {
  const [appView, setAppView] = useState<AppView>(() => resolveAppViewFromLocation());
  const [introDone, setIntroDone] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      const initialView = resolveAppViewFromLocation();
      return (
        new URLSearchParams(window.location.search).get('auth') === 'google' ||
        initialView.kind === 'lernos'
      );
    } catch {
      return false;
    }
  });
  // Admin Bearer token lives strictly in React memory (never persisted to browser storage)
  const [adminToken, setAdminToken] = useState<string>('');

  const [apkStatus, setApkStatus] = useState<ApkStatus>({
    available: false,
    downloadUrl: null,
  });
  const [lernOsStatuses, setLernOsStatuses] = useState<Record<LernOsTarget, ApkStatus>>({
    scanner: { available: false, downloadUrl: null },
    tablet: { available: false, downloadUrl: null },
    handy: { available: false, downloadUrl: null },
    watch: { available: false, downloadUrl: null },
  });
  const [loadingStatus, setLoadingStatus] = useState<boolean>(true);
  const [staticHost, setStaticHost] = useState<boolean>(false);
  const [activePreview, setActivePreview] = useState<PreviewTab>('tablet');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  const [heroImgError, setHeroImgError] = useState(false);
  const [tabletImgError, setTabletImgError] = useState(false);
  const [scannerImgError, setScannerImgError] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  // Release notification form state
  const [notifyEmail, setNotifyEmail] = useState('');
  const [notifySubmitting, setNotifySubmitting] = useState(false);
  const [notifyError, setNotifyError] = useState<string | null>(null);
  const [notifySuccess, setNotifySuccess] = useState<string | null>(null);

  const loadApkStatus = useCallback(async () => {
    try {
      type ApkStatusMap = {
        netffly?: ApkStatus;
        scanner?: ApkStatus;
        tablet?: ApkStatus;
        handy?: ApkStatus;
        watch?: ApkStatus;
      };
      let data: ApkStatusMap | null = null;

      const res = await fetch('/api/apks/status', {
        headers: adminToken ? { Authorization: `Bearer ${adminToken}` } : undefined,
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        setStaticHost(false);
        data = (await res.json()) as ApkStatusMap;
      } else {
        setStaticHost(true);
        const staticRes = await fetch('/apk-status.json', { cache: 'no-store' });
        const staticCt = staticRes.headers.get('content-type') || '';
        if (staticRes.ok && staticCt.includes('application/json')) {
          data = (await staticRes.json()) as ApkStatusMap;
        }
      }

      if (data) {
        if (data.netffly) setApkStatus(data.netffly);
        setLernOsStatuses({
          scanner: data.scanner ?? { available: false, downloadUrl: null },
          tablet: data.tablet ?? { available: false, downloadUrl: null },
          handy: data.handy ?? { available: false, downloadUrl: null },
          watch: data.watch ?? { available: false, downloadUrl: null },
        });
      }
    } catch {
      setStaticHost(true);
    } finally {
      setLoadingStatus(false);
    }
  }, [adminToken]);

  useEffect(() => {
    void loadApkStatus();
  }, [loadApkStatus]);

  useEffect(() => {
    try {
      if (appView.kind !== 'lernos') {
        document.documentElement.classList.add('dark');
      }
      const isWatch = appView.kind === 'lernos' && appView.mode === 'watch';
      document.title = isWatch
        ? '$coolZz.HooD Watch'
        : '$coolZz.HooD — Digitaler Lern-Arbeitsplatz & Android-Apps';
      const targetManifest = isWatch
        ? '/manifest-watch.webmanifest'
        : '/manifest.webmanifest';
      const links = document.head.querySelectorAll('link[rel="manifest"]');
      if (links.length === 0) {
        const link = document.createElement('link');
        link.rel = 'manifest';
        link.href = targetManifest;
        document.head.appendChild(link);
      } else {
        links[0].setAttribute('href', targetManifest);
        for (let i = 1; i < links.length; i += 1) {
          links[i].remove();
        }
      }
    } catch {
      // ignore DOM manifest errors in constrained WebViews
    }
  }, [appView]);

  useEffect(() => {
    const onPopState = () => {
      setAppView(resolveAppViewFromLocation());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateToAdmin = (tab: AdminTab = 'overview') => {
    setIntroDone(true);
    window.history.pushState({}, '', tab === 'aaa' ? '/aaa' : '/admin');
    setAppView({ kind: 'admin', tab });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navigateToHome = () => {
    window.history.pushState({}, '', '/');
    setAppView({ kind: 'portal' });
    void loadApkStatus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navigateToLernOs = (mode: LernOsMode, app?: AppId) => {
    setIntroDone(true);
    const appSuffix = app ? `${mode === 'auto' ? '?' : '&'}app=${encodeURIComponent(app)}` : '';
    const nextUrl =
      mode === 'scanner'
        ? `/?mode=scanner${appSuffix}`
        : mode === 'watch'
        ? '/?mode=watch'
        : mode === 'tablet'
        ? `/?device=tablet${appSuffix}`
        : mode === 'smartphone'
        ? `/?device=smartphone${appSuffix}`
        : `/lernos${appSuffix}`;
    window.history.pushState({}, '', nextUrl);
    setAppView({ kind: 'lernos', mode, app });
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleNotifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotifyError(null);
    setNotifySuccess(null);

    const trimmed = notifyEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setNotifyError('Bitte gib eine gültige E-Mail-Adresse ein.');
      return;
    }

    setNotifySubmitting(true);
    try {
      const res = await fetch('/api/release-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmed }),
      });
      const ct = res.headers.get('content-type') || '';
      const raw = await res.text();
      let json: { error?: string; email?: string } = {};
      if (ct.includes('application/json')) {
        try {
          json = JSON.parse(raw) as { error?: string; email?: string };
        } catch {
          // non-JSON response
        }
      }
      if (!res.ok || !ct.includes('application/json')) {
        throw new Error(
          json.error || 'Benachrichtigung benötigt den aktiven Server.'
        );
      }
      setNotifySuccess(
        `Bestätigt: ${json.email || trimmed} erhält Hinweise zu neuen $coolZz.HooD-Updates.`
      );
      setNotifyEmail('');
    } catch (err) {
      setNotifyError(
        err instanceof Error ? err.message : 'Anmeldung fehlgeschlagen.'
      );
    } finally {
      setNotifySubmitting(false);
    }
  };

  const activePreviewData =
    PREVIEW_TABS.find((t) => t.id === activePreview) ?? PREVIEW_TABS[0];

  const introDeviceHint =
    appView.kind === 'admin'
      ? 'admin'
      : appView.kind === 'lernos'
      ? appView.mode === 'auto'
        ? 'tablet'
        : appView.mode
      : 'portal';

  const handleCompleteIntro = useCallback(() => {
    setIntroDone(true);
  }, []);

  if (appView.kind === 'admin') {
    return (
      <>
        {!introDone && (
          <StartupIntro deviceHint={introDeviceHint} onComplete={handleCompleteIntro} />
        )}
        <Suspense
          fallback={
            <div className="min-h-screen bg-[#07080c] text-slate-200 flex items-center justify-center text-sm">
              Admin-Bereich wird geladen…
            </div>
          }
        >
          <AdminPortalView
            initialTab={appView.tab}
            adminToken={adminToken}
            onAdminTokenChange={setAdminToken}
            apkStatus={apkStatus}
            lernOsStatuses={lernOsStatuses}
            loadingStatus={loadingStatus}
            staticHost={staticHost}
            onStatusChanged={loadApkStatus}
            onBackHome={navigateToHome}
            onOpenLernOsMode={(target) =>
              navigateToLernOs(target === 'handy' ? 'smartphone' : target)
            }
          />
        </Suspense>
      </>
    );
  }

  if (appView.kind === 'lernos') {
    if (appView.mode === 'watch') {
      return <WatchWorkspace onExitToPortal={navigateToHome} />;
    }
    return (
      <LernOsWorkspace
        key={`${appView.mode}:${appView.app || ''}`}
        initialMode={appView.mode}
        initialApp={appView.app}
        onExitToPortal={navigateToHome}
      />
    );
  }

  const displayVersion =
    lernOsStatuses.tablet.version ||
    lernOsStatuses.handy.version ||
    lernOsStatuses.scanner.version ||
    '2.0.0-alpha';

  return (
    <div className="min-h-screen hood-brick-surface text-slate-100 flex flex-col">
      {!introDone && (
        <StartupIntro deviceHint={introDeviceHint} onComplete={handleCompleteIntro} />
      )}

      {/* Top Navigation — Strict 3-Zone Contract */}
      <header className="sticky top-0 z-40 h-16 bg-[#07080c]/90 backdrop-blur-md border-b border-slate-800/90">
        <div className="max-w-6xl mx-auto h-full px-5 sm:px-8 flex items-center justify-between gap-8">
          {/* Zone 1: $coolZz.HooD Brand Logo + Wordmark */}
          <a
            href="#top"
            className="inline-flex items-center gap-2.5 text-lg font-display font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            <LernOsLogo size={32} />
            <span>$coolZz.HooD</span>
          </a>

          {/* Zone 2: 4 concise single-line nav links */}
          <nav
            aria-label="Hauptnavigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-400"
          >
            <a
              href="#apps"
              className="hover:text-cyan-300 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Apps
            </a>
            <a
              href="#geraete"
              className="hover:text-cyan-300 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Geräte
            </a>
            <a
              href="#installation"
              className="hover:text-cyan-300 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Android-Apps
            </a>
            <a
              href="#faq"
              className="hover:text-cyan-300 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              FAQ
            </a>
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => navigateToLernOs('auto')}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-xs font-bold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
            >
              <span>$coolZz.HooD öffnen</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* HERO SECTION */}
        <section className="py-12 sm:py-20 lg:py-24">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-12">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
              <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span className="text-cyan-300 font-medium">Tablet, Handy, Watch & Web</span>
                  <span aria-hidden="true">·</span>
                  <span>11 Lern-Apps</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular text-yellow-300">
                    v{displayVersion}
                  </span>
                </div>

                <h1
                  className="font-display font-bold tracking-tight text-white text-balance"
                  style={{ fontSize: 'clamp(2.2rem, 4vw, 3.4rem)', lineHeight: 1.08 }}
                >
                  Dein digitaler Lern-Arbeitsplatz für Tablet, Handy und Watch.
                </h1>

                <p className="text-base sm:text-lg text-slate-300/85 leading-relaxed max-w-xl">
                  $coolZz.HooD bündelt Fachbuch, Collegeblock, Arbeitsblatt- &amp; Hausaufgaben-Scanner (.DOC &amp; Bild),
                  Schulkalender mit Watch-Widget, Stundenplan, Gmail, Gruppenarbeit-KI, WhatsApp Stumm-Sync und KI-Tutor —
                  sofort startklar im Browser und auf Android.
                </p>

                <div className="flex flex-wrap items-center gap-4 sm:gap-5 pt-1">
                  <button
                    type="button"
                    onClick={() => navigateToLernOs('auto')}
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-sm font-bold inline-flex items-center gap-2.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-md"
                  >
                    <span>$coolZz.HooD jetzt starten</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <a
                    href="/?device=tablet"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToLernOs('tablet');
                    }}
                    className="text-sm font-medium text-white hover:text-cyan-300 underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
                  >
                    Tablet-Ansicht
                  </a>

                  <a
                    href="/?device=smartphone"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToLernOs('smartphone');
                    }}
                    className="text-sm font-medium text-slate-300 hover:text-cyan-300 underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
                  >
                    Handy
                  </a>

                  <a
                    href="/?mode=scanner"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToLernOs('scanner');
                    }}
                    className="text-sm font-medium text-slate-300 hover:text-yellow-300 underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
                  >
                    Scanner
                  </a>

                  <a
                    href="/?mode=watch"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToLernOs('watch');
                    }}
                    className="text-sm font-medium text-slate-300 hover:text-cyan-300 underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
                  >
                    <Watch className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Watch-App</span>
                  </a>
                </div>
              </div>

              {/* Hero Feature Brand Showcase using the official $coolZz.HooD Photo Logo */}
              <div className="lg:col-span-6">
                <div className="relative aspect-16/9 w-full overflow-hidden rounded-2xl border border-cyan-400/30 bg-[#07080c] shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
                  {!heroImgError ? (
                    <img
                      src={COOLZZ_LOGO_SRC}
                      alt="$coolZz.HooD — Deployment Studio by Kai"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgError(true)}
                      className="w-full h-full object-cover object-center"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-slate-400 p-8">
                      <BookOpen className="w-10 h-10 text-cyan-400" />
                      <span className="text-sm font-medium text-slate-200">
                        $coolZz.HooD Lern-Arbeitsplatz
                      </span>
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#07080c]/35 via-transparent to-transparent pointer-events-none" />
                </div>
              </div>
            </div>

            {/* 4-Column Full-Width Spec Row below Hero Split */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 pt-8 border-t border-slate-800/80">
              <div>
                <div className="text-xs text-slate-500 mb-1">Verfügbarkeit</div>
                <div className="text-sm font-semibold text-white">
                  Browser, PWA &amp; 4 APKs
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 mb-1">Enthaltene Apps</div>
                <div className="text-sm font-semibold text-white">
                  11 integrierte Module
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 mb-1">Geräte-Sync</div>
                <div className="text-sm font-semibold text-white">
                  Scanner → Tablet → Watch
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 mb-1">Datenspeicherung</div>
                <div className="text-sm font-semibold text-white">
                  Offline-fähig · .DOC &amp; .PPTX
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 2: ALL EVERYDAY APPS ACCESSIBLE DIRECTLY */}
        <section
          id="apps"
          className="py-20 sm:py-24 border-t border-slate-800/80"
        >
          <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-10">
            <div className="max-w-2xl">
              <div className="text-xs font-medium text-cyan-400 mb-3">
                Einfache Apps für jeden Tag
              </div>
              <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white text-balance">
                Alle Lern-Werkzeuge direkt zugänglich — ohne Anmeldung starten
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
              {/* Card 01 (col-span-2) */}
              <div className="coolzz-card-hover md:col-span-2 rounded-2xl bg-[#0d1017]/90 border border-slate-800 hover:border-cyan-500/40 overflow-hidden flex flex-col justify-between">
                <div className="aspect-16/9 w-full bg-[#090b10] overflow-hidden">
                  {!tabletImgError ? (
                    <img
                      src={TABLET_IMG}
                      alt="$coolZz.HooD Fachbuch und Collegeblock im Split-Screen auf dem Tablet"
                      referrerPolicy="no-referrer"
                      onError={() => setTabletImgError(true)}
                      className="w-full h-full object-cover transition-transform duration-300 hover:scale-[1.02]"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-500">
                      <Tablet className="w-8 h-8" />
                    </div>
                  )}
                </div>
                <div className="p-6 sm:p-7 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div className="space-y-2">
                    <div className="text-xs text-cyan-300 font-mono-tabular">
                      Fachbuch · Collegeblock · Split-Screen
                    </div>
                    <h3 className="text-lg font-semibold text-white">
                      01. Lesen & Mitschreiben nebeneinander
                    </h3>
                    <p className="text-sm text-slate-400 leading-relaxed max-w-xl">
                      Öffne Lehrbücher und PDF-Skripte neben deinem linierten oder
                      karierten Collegeblock und exportiere ganze Hefte jederzeit als PDF
                      oder Word-Dokument.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateToLernOs('tablet')}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>Tablet-Modus</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Card 02 (col-span-1) */}
              <div className="coolzz-card-hover rounded-2xl bg-[#0d1017]/90 border border-slate-800 hover:border-cyan-500/40 overflow-hidden flex flex-col justify-between">
                <div className="aspect-4/3 w-full bg-[#090b10] overflow-hidden">
                  {!scannerImgError ? (
                    <img
                      src={SCANNER_IMG}
                      alt="Arbeitsblatt mit dem Smartphone abfotografieren"
                      referrerPolicy="no-referrer"
                      onError={() => setScannerImgError(true)}
                      className="w-full h-full object-cover transition-transform duration-300 hover:scale-[1.02]"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-500">
                      <ScanLine className="w-8 h-8" />
                    </div>
                  )}
                </div>
                <div className="p-6 space-y-4">
                  <div className="space-y-2">
                    <div className="text-xs text-yellow-300 font-medium">
                      Handy → Tablet &amp; Schulkalender
                    </div>
                    <h3 className="text-lg font-semibold text-white">
                      02. Arbeitsblatt- &amp; Hausaufgaben-Scanner
                    </h3>
                    <p className="text-sm text-slate-400 leading-relaxed">
                      Arbeitsblätter oder Hausaufgaben abfotografieren: die KI erstellt
                      fertige Lösungen als .DOC &amp; Bildvorschau, sendet sie live ans
                      Tablet und legt den Schulkalender-Termin an.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateToLernOs('scanner')}
                    className="w-full min-h-[44px] px-4 rounded-xl bg-[#07080c] hover:bg-slate-800 border border-slate-800 text-slate-200 hover:text-white text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <ScanLine className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Scanner direkt starten</span>
                  </button>
                </div>
              </div>

              {/* Card 03 (typographic card) */}
              <div className="coolzz-card-hover rounded-2xl bg-[#0d1017]/90 border border-slate-800 hover:border-cyan-500/40 p-6 sm:p-7 flex flex-col justify-between space-y-5">
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 text-xs text-cyan-300">
                    <CalendarDays className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Schulkalender · Mein Ordner · Stundenplan</span>
                  </div>
                  <h3 className="text-lg font-semibold text-white">
                    03. Schulkalender &amp; Live-Organisation
                  </h3>
                  <p className="text-sm text-slate-400 leading-relaxed">
                    Verwalte Hausaufgaben, Referate und Klausuren im Monatskalender —
                    live gekoppelt an das „Nächstes Ereignis“-Widget der Smartwatch,
                    Fächermappen und den Live-Stundenplan.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigateToLernOs('smartphone')}
                  className="min-h-[44px] px-4 rounded-xl bg-[#07080c] hover:bg-slate-800 border border-slate-800 text-slate-200 hover:text-white text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <span>Handy-Ansicht öffnen</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Card 04 (col-span-2 interactive preview switcher with live visual) */}
              <div
                id="geraete"
                className="coolzz-card-hover md:col-span-2 rounded-2xl bg-[#0d1017]/90 border border-slate-800 hover:border-cyan-500/40 p-6 sm:p-7 flex flex-col justify-between space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="text-xs font-medium text-cyan-400">
                    04. Passend für jedes Gerät
                  </div>

                  {/* Interactive Segmented Control */}
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-[#07080c] border border-slate-800 overflow-x-auto max-w-full">
                    {PREVIEW_TABS.map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActivePreview(tab.id)}
                        className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                          activePreview === tab.id
                            ? 'bg-cyan-400 text-slate-950 font-bold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  key={activePreviewData.id}
                  className="coolzz-enter grid grid-cols-1 sm:grid-cols-12 gap-5 items-center"
                >
                  <div className="sm:col-span-5">
                    <div className="relative aspect-16/10 w-full overflow-hidden rounded-xl border border-slate-800 bg-[#07080c]">
                      {!failedImages[activePreviewData.image] ? (
                        <img
                          src={activePreviewData.image}
                          alt={activePreviewData.imageAlt}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedImages((prev) => ({
                              ...prev,
                              [activePreviewData.image]: true,
                            }))
                          }
                          className="w-full h-full object-cover transition-transform duration-300 hover:scale-[1.03]"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-cyan-400">
                          <Tablet className="w-8 h-8" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-[#07080c]/45 via-transparent to-transparent pointer-events-none" />
                    </div>
                  </div>

                  <div className="sm:col-span-7 space-y-2.5">
                    <h3 className="text-xl font-semibold text-white">
                      {activePreviewData.headline}
                    </h3>
                    <p className="text-sm text-slate-400 leading-relaxed">
                      {activePreviewData.description}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-slate-800/80">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-300">
                    {activePreviewData.specs.map((spec, idx) => (
                      <React.Fragment key={spec}>
                        {idx > 0 && (
                          <span aria-hidden="true" className="text-slate-600">
                            ·
                          </span>
                        )}
                        <span>{spec}</span>
                      </React.Fragment>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => navigateToLernOs(activePreviewData.launchMode)}
                    className="min-h-[40px] px-4 rounded-xl bg-slate-800 hover:bg-cyan-400 hover:text-slate-950 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <span>{activePreviewData.launchLabel}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* 4-Card Feature Showcase Strip: KI-Tutor, Gmail, Gruppenarbeit & Schulkalender */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {[
                {
                  num: '05',
                  tag: 'KI-Assistent & Spicker',
                  title: 'Sofort-Erklärungen & Uhr-Spickzettel',
                  desc: 'Stelle Fragen zu Unterricht oder Hausaufgaben und sende Spickzettel live auf die Watch.',
                  img: KI_TUTOR_IMG,
                  alt: 'KI-Lernassistent mit visuellen Erklärungen und Spickzetteln',
                  mode: 'auto' as LernOsMode,
                  app: 'ki' as AppId,
                },
                {
                  num: '06',
                  tag: 'Gmail für Lehrkräfte',
                  title: 'Lehrer-Mails & Abgaben direkt senden',
                  desc: 'Lies Lehrer-Mails in der App und verschicke Arbeitsblätter oder PowerPoints mit einem Klick.',
                  img: GMAIL_IMG,
                  alt: 'Gmail-Postfach für Lehrkräfte und Aufgabenversand',
                  mode: 'auto' as LernOsMode,
                  app: 'gmail' as AppId,
                },
                {
                  num: '07',
                  tag: 'Gruppenarbeit KI',
                  title: 'PowerPoint teilen & Referat eintragen',
                  desc: 'Folien farbig aufteilen, .pptx/.pdf exportieren und am Ende direkt den Referat-Termin im Kalender sichern.',
                  img: GRUPPENARBEIT_IMG,
                  alt: 'KI-Gruppenarbeit mit farblich aufgeteilter PowerPoint-Präsentation',
                  mode: 'auto' as LernOsMode,
                  app: 'gruppenarbeit' as AppId,
                },
                {
                  num: '08',
                  tag: 'Schulkalender & .DOC',
                  title: 'Hausaufgaben-Scan & Watch-Widget',
                  desc: 'Hausaufgaben per KI als .DOC + Bild lösen, live ans Tablet senden und als „Nächstes Ereignis“ auf der Uhr sehen.',
                  img: SCHULKALENDER_IMG,
                  alt: 'Schulkalender für Hausaufgaben, Referate und Klausuren mit .DOC-Vorschau und Smartwatch-Widget',
                  mode: 'tablet' as LernOsMode,
                  app: 'schulkalender' as AppId,
                },
              ].map((item) => (
                <button
                  key={item.num}
                  type="button"
                  onClick={() => navigateToLernOs(item.mode, item.app)}
                  className="coolzz-card-hover group text-left rounded-2xl bg-[#0d1017]/90 border border-slate-800 hover:border-cyan-500/40 overflow-hidden flex flex-col justify-between cursor-pointer"
                >
                  <div className="relative aspect-16/9 w-full bg-[#090b10] overflow-hidden">
                    {!failedImages[item.img] ? (
                      <img
                        src={item.img}
                        alt={item.alt}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedImages((prev) => ({ ...prev, [item.img]: true }))
                        }
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-cyan-400">
                        <BookOpen className="w-8 h-8" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0d1017]/80 via-transparent to-transparent pointer-events-none" />
                  </div>
                  <div className="p-5 space-y-1.5 flex-1">
                    <div className="text-[11px] font-mono-tabular text-cyan-300">
                      {item.num} · {item.tag}
                    </div>
                    <h3 className="text-base font-semibold text-white group-hover:text-cyan-300 transition-colors">
                      {item.title}
                    </h3>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {item.desc}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* SECTION 3: PUBLIC SIMPLE ANDROID APPS & INSTALL GUIDE */}
        <ApkDownloadSection
          apkStatus={apkStatus}
          lernOsStatuses={lernOsStatuses}
          loadingStatus={loadingStatus}
          onStatusChanged={loadApkStatus}
          onOpenLernOsMode={(target) =>
            navigateToLernOs(target === 'handy' ? 'smartphone' : target)
          }
          staticHost={staticHost}
          isAdmin={false}
        />

        {/* SECTION 4: FAQ & UPDATE NOTIFICATION */}
        <section
          id="faq"
          className="py-20 sm:py-24 border-t border-slate-800/80"
        >
          <div className="max-w-6xl mx-auto px-5 sm:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
            {/* Left: FAQ Accordion */}
            <div className="lg:col-span-7 space-y-6">
              <div>
                <div className="text-xs font-medium text-cyan-400 mb-2">
                  Häufige Fragen
                </div>
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
                  Fragen zu $coolZz.HooD & den Apps
                </h2>
              </div>

              <div className="divide-y divide-slate-800 border-y border-slate-800">
                {FAQ_ITEMS.map((item, idx) => {
                  const isOpen = openFaqIdx === idx;
                  return (
                    <div key={item.q} className="py-4">
                      <button
                        type="button"
                        onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                        className="w-full flex items-center justify-between gap-4 text-left py-1 cursor-pointer"
                      >
                        <span className="text-sm sm:text-base font-medium text-white">
                          {item.q}
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                            isOpen ? 'rotate-180 text-white' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <p className="mt-2.5 text-sm text-slate-400 leading-relaxed pr-6">
                          {item.a}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Validated Release Notification Form or Direct Browser Info */}
            <div className="lg:col-span-5 rounded-2xl bg-[#0d1017]/90 border border-slate-800 p-6 sm:p-7 space-y-5">
              {staticHost ? (
                <>
                  <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>Direkt im Browser & als PWA nutzbar</span>
                  </div>
                  <p className="text-sm text-slate-400 leading-relaxed">
                    Alle 11 $coolZz.HooD-Module (Fachbuch, Collegeblock, Arbeitsblatt- &amp; Hausaufgaben-Scanner,
                    Schulkalender, Watch-Widget, Stundenplan, Gmail, Gruppenarbeit-KI, WhatsApp Stumm-Sync &amp; KI-Tutor)
                    laufen direkt auf dieser Web-App inklusive Offline-Speicher und Live-Sync.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigateToLernOs('auto')}
                    className="w-full min-h-[44px] px-5 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <span>$coolZz.HooD direkt öffnen</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
                    <Mail className="w-4 h-4 text-cyan-400" />
                    <span>Update-Benachrichtigung</span>
                  </div>
                  <p className="text-sm text-slate-400 leading-relaxed">
                    Erhalte eine kurze E-Mail, sobald ein neues $coolZz.HooD-Update mit neuen
                    Funktionen für Tablet, Handy oder Scanner erscheint.
                  </p>

                  <form onSubmit={handleNotifySubmit} className="space-y-3" noValidate>
                    <div>
                      <label htmlFor="notify-email" className="sr-only">
                        E-Mail-Adresse
                      </label>
                      <input
                        id="notify-email"
                        type="email"
                        required
                        value={notifyEmail}
                        onChange={(e) => setNotifyEmail(e.target.value)}
                        placeholder="name@beispiel.de"
                        className="w-full h-11 px-3.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                      />
                    </div>

                    {notifyError && (
                      <p className="text-xs text-rose-400">{notifyError}</p>
                    )}

                    {notifySuccess && (
                      <div className="rounded-xl bg-emerald-950/60 border border-emerald-800/70 px-3.5 py-2.5 text-xs text-emerald-200 flex items-start gap-2">
                        <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                        <span>{notifySuccess}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={notifySubmitting}
                      className="w-full min-h-[44px] px-5 rounded-xl bg-white hover:bg-slate-200 text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {notifySubmitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Wird eingetragen...</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-4 h-4" />
                          <span>Bei neuem Update informieren</span>
                        </>
                      )}
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        </section>
      </main>

      {/* QUIET FOOTER */}
      <footer className="border-t border-slate-800/80 py-10">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="flex items-center gap-2.5 text-sm text-slate-400">
            <LernOsLogo size={26} />
            <span className="font-display font-bold text-white">$coolZz.HooD</span>
            <span aria-hidden="true">·</span>
            <span>© 2026 $coolZz.HooD</span>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs text-slate-400">
            <a href="#apps" className="hover:text-white transition-colors">
              Apps
            </a>
            <a href="#geraete" className="hover:text-white transition-colors">
              Geräte
            </a>
            <a href="#installation" className="hover:text-white transition-colors">
              Android-Apps
            </a>
            <a
              href="/lernos"
              onClick={(e) => {
                e.preventDefault();
                navigateToLernOs('auto');
              }}
              className="hover:text-white transition-colors"
            >
              $coolZz.HooD öffnen
            </a>
            <a href="#faq" className="hover:text-white transition-colors">
              FAQ
            </a>
            <a
              href="/admin"
              onClick={(e) => {
                e.preventDefault();
                navigateToAdmin('overview');
              }}
              className="inline-flex items-center gap-1.5 text-slate-500 hover:text-slate-200 transition-colors"
            >
              <Lock className="w-3 h-3" />
              <span>Admin</span>
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default App;
