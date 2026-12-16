import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CalendarCheck,
  CalendarDays,
  Check,
  CheckSquare,
  Clock,
  Cloud,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  Nfc,
  Pause,
  Play,
  Presentation,
  RefreshCw,
  RotateCcw,
  Server,
  Smartphone,
  Sparkles,
  Square,
  Tablet,
  Timer,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import type { LiveSyncConnectionState } from './ArbeitsblattScannerApp';
import {
  getApiUrl,
  getCustomApiBase,
  isApiReachable,
  isEmbeddedApkHost,
  REMOTE_LERNOS_URL,
} from '../../lib/apiBase';
import type { CloudUser } from '../../lib/firebase';
import {
  getLiveScheduleStatus,
  getTodayScheduleDay,
  WEEKDAYS_FULL,
  WEEKDAYS_SHORT,
} from '../../lib/scheduleUtils';
import {
  loadDefaultPfaTimetable,
  saveHomework,
  setSyncChannelCode,
} from '../../lib/storage';
import {
  buildWatchApkDownloadUrl,
  buildWatchAutoInstallUrl,
  getStandaloneNfcUrl,
  isInIframeContext,
  isWebNfcSupported,
  writeWatchNfcTag,
} from '../../lib/watchNfc';
import { downloadProtectedArchive } from '../../lib/downloadHelper';
import type {
  CalendarEntryType,
  HomeworkItem,
  LivePairRequest,
  ScheduleDay,
  ScheduleEntry,
  SpickerCard,
} from '../../types/os';
import { LernOsLogo } from '../netffly/LernOsLogo';
import { ProgressRingSvg } from '../os/ProgressRingSvg';

type WatchTab = 'now' | 'plan' | 'kalender' | 'spicker' | 'tools' | 'sync';

function getWatchEntryType(hw: HomeworkItem): CalendarEntryType {
  if (hw.entryType === 'referat' || hw.entryType === 'klausur') return hw.entryType;
  return 'hausaufgabe';
}

function getWatchEntryBadge(type: CalendarEntryType): {
  label: string;
  pillClass: string;
  accentHex: string;
} {
  if (type === 'referat') {
    return {
      label: 'Referat',
      pillClass: 'bg-indigo-500/20 text-indigo-300 border border-indigo-400/35',
      accentHex: '#818cf8',
    };
  }
  if (type === 'klausur') {
    return {
      label: 'Klausur',
      pillClass: 'bg-rose-500/20 text-rose-300 border border-rose-400/35',
      accentHex: '#fb7185',
    };
  }
  return {
    label: 'Aufgabe',
    pillClass: 'bg-sky-500/20 text-sky-300 border border-sky-400/35',
    accentHex: '#38bdf8',
  };
}

function getWatchCountdownLabel(dueDate: string | undefined, now: Date): {
  text: string;
  urgent: boolean;
} {
  if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return { text: 'Termin', urgent: false };
  }
  const targetTs = new Date(`${dueDate}T00:00:00`).getTime();
  if (Number.isNaN(targetTs)) {
    return { text: 'Termin', urgent: false };
  }
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(now.getDate()).padStart(2, '0')}`;
  const todayTs = new Date(`${todayIso}T00:00:00`).getTime();
  const diffDays = Math.round((targetTs - todayTs) / 86400000);
  if (!Number.isFinite(diffDays)) {
    return { text: 'Termin', urgent: false };
  }
  if (diffDays < 0) {
    return { text: `${Math.abs(diffDays)}T überfällig`, urgent: true };
  }
  if (diffDays === 0) return { text: 'Heute', urgent: true };
  if (diffDays === 1) return { text: 'Morgen', urgent: true };
  return { text: `in ${diffDays} Tg.`, urgent: false };
}

function formatWatchDueDate(dueDate: string | undefined): string {
  if (!dueDate || typeof dueDate !== 'string') return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return dueDate.split('-').reverse().join('.');
  }
  return dueDate;
}

function formatWatchCardTime(ts?: number): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

interface LernOsWatchAppProps {
  scheduleEntries: ScheduleEntry[];
  homeworks: HomeworkItem[];
  spickers?: SpickerCard[];
  syncChannel: string;
  liveSyncState: LiveSyncConnectionState;
  googleUser: CloudUser | null;
  isSigningIn: boolean;
  authError: string | null;
  pairRequests: LivePairRequest[];
  pairedDeviceLabel: string | null;
  onSyncChannelChange: (channel: string) => void;
  onGoogleLogin: () => Promise<void>;
  onGoogleLogout: () => Promise<void>;
  onClearAuthError: () => void;
  onTimetableChanged: () => Promise<void>;
  onHomeworksChanged: () => Promise<void>;
  onCloudSyncHomework?: (hw: HomeworkItem) => Promise<void>;
  onRespondPairRequest?: (req: LivePairRequest, accepted: boolean) => Promise<void>;
  onForceSyncPoll?: () => Promise<void>;
  onRecheckServer?: (customUrl?: string) => Promise<boolean>;
  onExitToPortal?: () => void;
}

function toMins(hhmm?: string): number {
  if (!hhmm || typeof hhmm !== 'string') return 0;
  const [h, m] = hhmm.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function formatTimerClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const LernOsWatchApp: React.FC<LernOsWatchAppProps> = ({
  scheduleEntries,
  homeworks,
  spickers = [],
  syncChannel,
  liveSyncState,
  googleUser,
  isSigningIn,
  authError,
  pairRequests,
  pairedDeviceLabel,
  onSyncChannelChange,
  onGoogleLogin,
  onGoogleLogout,
  onClearAuthError,
  onTimetableChanged,
  onHomeworksChanged,
  onCloudSyncHomework,
  onRespondPairRequest,
  onForceSyncPoll,
  onRecheckServer,
  onExitToPortal,
}) => {
  const [activeTab, setActiveTab] = useState<WatchTab>('now');
  const [kalenderFilter, setKalenderFilter] = useState<'all' | CalendarEntryType>('all');
  const [selectedDay, setSelectedDay] = useState<ScheduleDay>(() => getTodayScheduleDay());
  const [selectedSpickerId, setSelectedSpickerId] = useState<string | null>(null);
  const [spickerLargeText, setSpickerLargeText] = useState<boolean>(false);
  const [watchNow, setWatchNow] = useState<Date>(() => new Date());
  const [compactWatch, setCompactWatch] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.innerWidth <= 360 || window.innerHeight <= 420;
  });

  // Timer state (Pomodoro / Focus Timer on Wrist)
  const [timerPresetMins, setTimerPresetMins] = useState<number>(25);
  const [timerRemainingSec, setTimerRemainingSec] = useState<number>(25 * 60);
  const [timerRunning, setTimerRunning] = useState<boolean>(false);

  // Sync & Pairing state
  const [channelInput, setChannelInput] = useState(syncChannel);
  const [pairingBusy, setPairingBusy] = useState<null | 'tablet' | 'smartphone'>(null);
  const [syncingNow, setSyncingNow] = useState<boolean>(false);
  const [seedingPlan, setSeedingPlan] = useState<boolean>(false);
  const [showServerUrlBox, setShowServerUrlBox] = useState<boolean>(false);
  const [serverUrlInput, setServerUrlInput] = useState<string>(
    () => getCustomApiBase() || REMOTE_LERNOS_URL || ''
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // NFC Auto-Install & Watch App installation state
  const { isInstallable, isInstalled, install: installPwa } = usePWAInstall();
  const [autoInstallPromptOpen, setAutoInstallPromptOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('autoinstall') === '1' || params.get('install') === '1';
  });
  const [installingWatch, setInstallingWatch] = useState<boolean>(false);
  const [nfcSharing, setNfcSharing] = useState<boolean>(false);

  const serverInputRef = useRef<HTMLInputElement>(null);
  const nfcAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setChannelInput(syncChannel);
  }, [syncChannel]);

  // Apply ?channel= from NFC tap URL on initial load
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const paramChannel = params.get('channel');
    if (paramChannel && paramChannel.trim() && !googleUser) {
      const cleaned = setSyncChannelCode(paramChannel);
      setChannelInput(cleaned);
      onSyncChannelChange(cleaned);
      if (onForceSyncPoll) {
        void onForceSyncPoll();
      }
    }
    return () => {
      nfcAbortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onResize = () => {
      setCompactWatch(window.innerWidth <= 360 || window.innerHeight <= 420);
    };
    window.addEventListener('resize', onResize);
    const id = window.setInterval(() => {
      setWatchNow(new Date());
    }, 1000);
    return () => {
      window.removeEventListener('resize', onResize);
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setTimerRemainingSec((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  const effectiveChannel = googleUser?.email
    ? googleUser.email.toLowerCase()
    : syncChannel;
  const embeddedApk = useMemo(() => isEmbeddedApkHost(), []);
  const liveStatus = useMemo(
    () => getLiveScheduleStatus(scheduleEntries, watchNow),
    [scheduleEntries, watchNow]
  );

  const nowTotalMins = watchNow.getHours() * 60 + watchNow.getMinutes();
  const todayDay = getTodayScheduleDay(watchNow);

  const currentLessonMetrics = useMemo(() => {
    const cur = liveStatus.currentLesson;
    if (!cur) return null;
    const start = toMins(cur.startTime);
    const end = toMins(cur.endTime);
    const duration = Math.max(1, end - start);
    const elapsed = Math.min(duration, Math.max(0, nowTotalMins - start));
    const remaining = Math.max(0, end - nowTotalMins);
    const pct = Math.min(100, Math.max(0, Math.round((elapsed / duration) * 100)));
    return { remaining, pct };
  }, [liveStatus.currentLesson, nowTotalMins]);

  const nextLessonMinutesUntil = useMemo(() => {
    if (!liveStatus.nextLesson || liveStatus.isWeekend) return null;
    const start = toMins(liveStatus.nextLesson.startTime);
    const diff = start - nowTotalMins;
    return diff > 0 ? diff : null;
  }, [liveStatus.isWeekend, liveStatus.nextLesson, nowTotalMins]);

  const dayEntries = useMemo(
    () =>
      scheduleEntries
        .filter((e) => e.day === selectedDay)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [scheduleEntries, selectedDay]
  );

  const openHomeworks = useMemo(
    () =>
      [...homeworks].sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        const da = a.dueDate || '';
        const db = b.dueDate || '';
        if (da !== db) return da.localeCompare(db);
        const ta = a.dueTime || '23:59';
        const tb = b.dueTime || '23:59';
        if (ta !== tb) return ta.localeCompare(tb);
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      }),
    [homeworks]
  );

  const openCount = useMemo(
    () => homeworks.filter((h) => !h.completed).length,
    [homeworks]
  );

  const nextUpcomingEvent = useMemo(() => {
    const todayIso = `${watchNow.getFullYear()}-${String(watchNow.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(watchNow.getDate()).padStart(2, '0')}`;
    const onlyOpen = openHomeworks.filter((h) => !h.completed);
    if (onlyOpen.length === 0) return null;
    const upcoming = onlyOpen.find((h) => h.dueDate >= todayIso);
    return upcoming ?? onlyOpen[0];
  }, [openHomeworks, watchNow]);

  const filteredKalenderItems = useMemo(() => {
    if (kalenderFilter === 'all') return openHomeworks;
    return openHomeworks.filter((h) => getWatchEntryType(h) === kalenderFilter);
  }, [kalenderFilter, openHomeworks]);

  const sortedSpickers = useMemo(
    () =>
      [...spickers].sort(
        (a, b) => (b.sentToWatchAt || b.updatedAt) - (a.sentToWatchAt || a.updatedAt)
      ),
    [spickers]
  );

  const activeSpicker = useMemo(
    () => sortedSpickers.find((s) => s.id === selectedSpickerId) ?? null,
    [selectedSpickerId, sortedSpickers]
  );

  const pendingIncomingPair = useMemo(
    () =>
      pairRequests.find(
        (r) =>
          r.status === 'pending' &&
          r.fromDevice !== 'watch' &&
          (r.targetDevice === 'watch' || r.targetDevice === 'smartphone')
      ) ?? null,
    [pairRequests]
  );

  const outgoingPendingPair = useMemo(
    () => pairRequests.find((r) => r.status === 'pending' && r.fromDevice === 'watch') ?? null,
    [pairRequests]
  );

  const formattedTime = useMemo(
    () =>
      new Intl.DateTimeFormat('de-DE', {
        hour: '2-digit',
        minute: '2-digit',
      }).format(watchNow),
    [watchNow]
  );

  const formattedSeconds = useMemo(
    () => String(watchNow.getSeconds()).padStart(2, '0'),
    [watchNow]
  );

  const formattedDate = useMemo(
    () =>
      new Intl.DateTimeFormat('de-DE', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
      }).format(watchNow),
    [watchNow]
  );

  const handleToggleHomework = async (item: HomeworkItem) => {
    const updated: HomeworkItem = {
      ...item,
      completed: !item.completed,
      updatedAt: Date.now(),
    };
    await saveHomework(updated);
    await onHomeworksChanged();
    if (onCloudSyncHomework) {
      void onCloudSyncHomework(updated);
    }
  };

  const handleApplyChannel = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    const cleaned = setSyncChannelCode(channelInput);
    setChannelInput(cleaned);
    onSyncChannelChange(cleaned);
    if (onForceSyncPoll) {
      setSyncingNow(true);
      await onForceSyncPoll();
      setSyncingNow(false);
    }
    setStatusMessage(`Sync-Code ${cleaned} aktiv.`);
  };

  const handlePairWith = async (target: 'tablet' | 'smartphone') => {
    setErrorMessage(null);
    setStatusMessage(null);

    if (!isApiReachable()) {
      if (googleUser?.emailVerified) {
        setStatusMessage(`Über Google Cloud (${googleUser.email}) verbunden.`);
        return;
      }
      setShowServerUrlBox(true);
      window.setTimeout(() => serverInputRef.current?.focus(), 60);
      setErrorMessage(
        'Live-Server nicht erreichbar. Server-URL prüfen und auf „Speichern & testen“ tippen.'
      );
      return;
    }

    setPairingBusy(target);
    try {
      const nextCode = googleUser ? effectiveChannel : setSyncChannelCode(channelInput);
      if (!googleUser) {
        setChannelInput(nextCode);
        onSyncChannelChange(nextCode);
      }

      const res = await fetch(getApiUrl('/api/live-sync/pair'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: nextCode,
          fromDevice: 'watch',
          targetDevice: target,
          deviceLabel: '$coolZz.HooD Watch',
        }),
      });
      if (!res.ok) {
        throw new Error('Kopplungsanfrage konnte nicht gesendet werden.');
      }
      setStatusMessage(
        `Anfrage an ${target === 'tablet' ? 'Tablet' : 'Handy'} gesendet — dort bestätigen.`
      );
      if (onForceSyncPoll) {
        void onForceSyncPoll();
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Verbindung fehlgeschlagen.'
      );
    } finally {
      setPairingBusy(null);
    }
  };

  const handleManualSync = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setSyncingNow(true);
    try {
      if (onForceSyncPoll) {
        await onForceSyncPoll();
      }
      setStatusMessage('Stundenplan, Aufgaben & Spicker aktualisiert.');
    } catch {
      setErrorMessage('Abgleich fehlgeschlagen.');
    } finally {
      setSyncingNow(false);
    }
  };

  const handleSaveServerUrl = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    if (!onRecheckServer) return;
    setSyncingNow(true);
    const ok = await onRecheckServer(serverUrlInput);
    setSyncingNow(false);
    if (ok) {
      setShowServerUrlBox(false);
      setStatusMessage('Live-Server verbunden.');
    } else {
      setErrorMessage(
        embeddedApk
          ? `Server-URL nicht erreichbar. Standard ist ${REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app'}`
          : 'Live-Server derzeit nicht erreichbar.'
      );
    }
  };

  const handleSeedDefaultPlan = async () => {
    setSeedingPlan(true);
    try {
      await loadDefaultPfaTimetable();
      await onTimetableChanged();
      setStatusMessage('PFA-Stundenplan geladen & synchronisiert.');
    } finally {
      setSeedingPlan(false);
    }
  };

  const triggerWatchApkDownload = async (): Promise<boolean> => {
    const apkUrl = buildWatchApkDownloadUrl();
    const res = await downloadProtectedArchive(apkUrl, 'LernOS-Watch.apk');
    if (!res.ok) {
      setErrorMessage(
        res.error || 'LernOS-Watch.apk konnte nicht heruntergeladen werden.'
      );
      return false;
    }
    return true;
  };

  const handleConfirmWatchInstall = async (preferApk = false) => {
    setErrorMessage(null);
    setStatusMessage(null);
    setInstallingWatch(true);
    try {
      // Sync channel & notify paired devices immediately
      if (isApiReachable()) {
        const nextCode = googleUser ? effectiveChannel : setSyncChannelCode(channelInput);
        void fetch(getApiUrl('/api/live-sync/pair'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channel: nextCode,
            fromDevice: 'watch',
            targetDevice: 'smartphone',
            deviceLabel: '$coolZz.HooD Watch',
          }),
        }).catch(() => undefined);
      }
      if (onForceSyncPoll) {
        void onForceSyncPoll();
      }

      if (!preferApk && isInstallable) {
        const accepted = await installPwa();
        if (accepted) {
          setAutoInstallPromptOpen(false);
          setStatusMessage('$coolZz.HooD Watch wurde installiert und verbunden.');
          return;
        }
      }

      const downloaded = await triggerWatchApkDownload();
      if (downloaded) {
        setAutoInstallPromptOpen(false);
        setStatusMessage(
          'LernOS-Watch.apk wurde geladen — jetzt den System-Dialog „Installieren“ bestätigen.'
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Installation konnte nicht gestartet werden.'
      );
    } finally {
      setInstallingWatch(false);
    }
  };

  const handleShareWatchNfc = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    if (nfcSharing) {
      nfcAbortRef.current?.abort();
      setNfcSharing(false);
      return;
    }
    const controller = new AbortController();
    nfcAbortRef.current = controller;
    setNfcSharing(true);
    try {
      const nfcUrl = buildWatchAutoInstallUrl(effectiveChannel);
      await writeWatchNfcTag(nfcUrl, controller.signal);
      setStatusMessage('Watch-Installationslink per NFC übertragen.');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'NFC-Übertragung fehlgeschlagen.'
      );
    } finally {
      setNfcSharing(false);
      nfcAbortRef.current = null;
    }
  };

  const selectTimerPreset = (mins: number) => {
    setTimerRunning(false);
    setTimerPresetMins(mins);
    setTimerRemainingSec(mins * 60);
  };

  const timerProgress =
    timerPresetMins > 0
      ? Math.min(100, Math.max(0, (timerRemainingSec / (timerPresetMins * 60)) * 100))
      : 0;

  const syncLabel =
    liveSyncState === 'connected'
      ? pairedDeviceLabel
        ? `Verbunden · ${pairedDeviceLabel}`
        : `Live · ${effectiveChannel.toUpperCase()}`
      : liveSyncState === 'offline'
      ? 'Offline · Lokal gespeichert'
      : liveSyncState === 'unreachable'
      ? 'Server prüfen'
      : `Lokal · ${effectiveChannel.toUpperCase()}`;

  return (
    <div
      className="h-full min-h-screen sm:min-h-0 w-full bg-[#07080c] text-slate-100 flex items-center justify-center sm:p-6 overflow-hidden select-none"
      style={{ height: '100%', minHeight: '100%', width: '100%', backgroundColor: '#07080c', color: '#f1f5f9' }}
    >
      {/* Watch Bezel Container: fills small watch screens completely; centers neatly as compact watch shell on tablet/desktop */}
      <div
        className="w-full h-full sm:w-[390px] sm:h-[520px] sm:max-h-[92vh] sm:rounded-[46px] sm:border-[6px] sm:border-[#1c2333] bg-black flex flex-col overflow-hidden shadow-2xl"
        style={{ backgroundColor: '#000000' }}
      >
        {/* Compact Watch Status Strip with Photo Logo */}
        <header className="px-3 sm:px-4 pt-2.5 pb-2 border-b border-cyan-400/15 bg-[#090b11] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            {!embeddedApk && onExitToPortal && (
              <button
                type="button"
                onClick={onExitToPortal}
                aria-label="Zurück zum Portal"
                className="p-1 -ml-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            )}
            <LernOsLogo size={20} />
            <span className="text-xs font-display font-bold tracking-tight text-white truncate">
              $coolZz.HooD Watch
            </span>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('sync')}
            className="text-[11px] font-mono-tabular text-slate-400 hover:text-cyan-300 flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            {liveSyncState === 'connected' ? (
              <Wifi className="w-3 h-3 text-emerald-400" />
            ) : liveSyncState === 'offline' ? (
              <WifiOff className="w-3 h-3 text-amber-400" />
            ) : (
              <Cloud className="w-3 h-3 text-slate-500" />
            )}
            <span>{liveSyncState === 'connected' ? 'Sync' : 'Lokal'}</span>
          </button>
        </header>

        {/* Scrollable Watch Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-3.5 py-2.5 sm:py-3 space-y-2.5 sm:space-y-3 os-scroll">
          {statusMessage && (
            <div className="rounded-xl bg-emerald-950/75 border border-emerald-800/80 px-3 py-2 text-xs text-emerald-200 flex items-start justify-between gap-2">
              <span className="min-w-0 break-words">{statusMessage}</span>
              <button
                type="button"
                aria-label="Hinweis schließen"
                onClick={() => setStatusMessage(null)}
                className="text-emerald-300 text-[11px] shrink-0 cursor-pointer"
              >
                OK
              </button>
            </div>
          )}

          {(errorMessage || authError) && (
            <div className="rounded-xl bg-rose-950/75 border border-rose-800/80 px-3 py-2 text-xs text-rose-200 flex items-start justify-between gap-2">
              <span className="min-w-0 break-words">{errorMessage || authError}</span>
              <button
                type="button"
                onClick={() => {
                  setErrorMessage(null);
                  onClearAuthError();
                }}
                className="text-rose-300 text-[11px] shrink-0 cursor-pointer"
              >
                OK
              </button>
            </div>
          )}

          {autoInstallPromptOpen && !embeddedApk && !isInstalled && (
            <div className="rounded-2xl bg-sky-950/75 border border-sky-600/70 p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Nfc className="w-4 h-4 text-sky-400 shrink-0" />
                  <span>$coolZz.HooD Watch installieren</span>
                </div>
                <button
                  type="button"
                  aria-label="Schließen"
                  onClick={() => setAutoInstallPromptOpen(false)}
                  className="p-1 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[11px] text-slate-200 leading-relaxed">
                Per NFC empfangen · Sync-Code{' '}
                <span className="font-mono-tabular font-semibold text-sky-300">
                  {effectiveChannel.toUpperCase()}
                </span>
                . Zustimmen, um die Watch-App zu installieren und zu verbinden.
              </p>
              <button
                type="button"
                disabled={installingWatch}
                onClick={() => void handleConfirmWatchInstall(false)}
                className="w-full min-h-[44px] rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {installingWatch ? 'Startet…' : 'Zustimmen & installieren'}
                </span>
              </button>
              {isInstallable && (
                <button
                  type="button"
                  disabled={installingWatch}
                  onClick={() => void handleConfirmWatchInstall(true)}
                  className="w-full min-h-[36px] rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300 text-[11px] font-medium cursor-pointer"
                >
                  Stattdessen LernOS-Watch.apk laden
                </button>
              )}
            </div>
          )}

          {pendingIncomingPair && onRespondPairRequest && (
            <div className="rounded-2xl bg-teal-950/60 border border-teal-800/80 p-3 space-y-2">
              <div className="text-xs text-teal-100">
                Kopplung von <strong>{pendingIncomingPair.deviceLabel}</strong>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void onRespondPairRequest(pendingIncomingPair, true)}
                  className="min-h-[40px] rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold cursor-pointer"
                >
                  Annehmen
                </button>
                <button
                  type="button"
                  onClick={() => void onRespondPairRequest(pendingIncomingPair, false)}
                  className="min-h-[40px] rounded-xl bg-slate-900 text-slate-300 text-xs cursor-pointer"
                >
                  Ablehnen
                </button>
              </div>
            </div>
          )}

          {/* TAB 1: JETZT (Watchface + Live Lesson) */}
          {activeTab === 'now' && (
            <div key="tab-now" className="coolzz-enter space-y-3">
              {/* Digital Watchface with Live Ring */}
              <div
                className={`rounded-3xl bg-[#0b0e15] border border-cyan-400/25 px-3 sm:px-4 flex flex-col items-center text-center ${
                  compactWatch ? 'py-2.5 space-y-1' : 'py-4 space-y-1.5'
                }`}
              >
                <ProgressRingSvg
                  progress={
                    currentLessonMetrics
                      ? currentLessonMetrics.pct
                      : (watchNow.getSeconds() / 60) * 100
                  }
                  size={compactWatch ? 114 : 146}
                  strokeWidth={compactWatch ? 5 : 6}
                  color={currentLessonMetrics ? '#22d3ee' : '#facc15'}
                  trackColor="rgba(34, 211, 238, 0.12)"
                >
                  <div className="flex flex-col items-center justify-center px-2">
                    <div className="text-[10px] text-slate-400">{formattedDate}</div>
                    <div className="flex items-baseline justify-center gap-0.5 font-mono-tabular mt-0.5">
                      <span
                        className={`font-bold tracking-tight text-white ${
                          compactWatch ? 'text-2xl' : 'text-3xl'
                        }`}
                      >
                        {formattedTime}
                      </span>
                      <span className="text-xs text-cyan-400 font-semibold">
                        :{formattedSeconds}
                      </span>
                    </div>
                  </div>
                </ProgressRingSvg>
                <button
                  type="button"
                  onClick={() => setActiveTab('sync')}
                  className="text-[11px] text-slate-400 hover:text-cyan-300 truncate max-w-full inline-block cursor-pointer"
                >
                  {syncLabel}
                </button>
              </div>

              {/* Active or Next Lesson Card */}
              {liveStatus.currentLesson && currentLessonMetrics ? (
                <div className="rounded-2xl bg-[#0b0e15] border border-cyan-400/40 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-cyan-300">Läuft gerade</span>
                    <span className="font-mono-tabular text-yellow-300 font-medium">
                      noch {currentLessonMetrics.remaining} Min
                    </span>
                  </div>

                  <div>
                    {liveStatus.currentLesson.ce && (
                      <div className="text-[11px] font-mono-tabular text-slate-400">
                        {liveStatus.currentLesson.ce}
                      </div>
                    )}
                    <div className="text-base font-semibold text-white leading-snug">
                      {liveStatus.currentLesson.subject}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-xs text-slate-300 font-mono-tabular">
                    <span>
                      {liveStatus.currentLesson.startTime}–{liveStatus.currentLesson.endTime}
                    </span>
                    {liveStatus.currentLesson.room && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{liveStatus.currentLesson.room}</span>
                      </>
                    )}
                  </div>

                  {liveStatus.currentLesson.teacher && (
                    <div className="text-[11px] text-slate-400 truncate">
                      {liveStatus.currentLesson.teacher}
                    </div>
                  )}

                  <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-yellow-400 to-cyan-400 rounded-full transition-all"
                      style={{ width: `${currentLessonMetrics.pct}%` }}
                    />
                  </div>
                </div>
              ) : liveStatus.nextLesson ? (
                <div className="rounded-2xl bg-slate-900/70 border border-slate-800 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-400">
                      {liveStatus.isWeekend ? 'Nächster Schultag (Mo)' : 'Nächste Stunde'}
                    </span>
                    {nextLessonMinutesUntil !== null && (
                      <span className="font-mono-tabular text-sky-400">
                        in {nextLessonMinutesUntil} Min
                      </span>
                    )}
                  </div>

                  <div>
                    {liveStatus.nextLesson.ce && (
                      <div className="text-[11px] font-mono-tabular text-slate-400">
                        {liveStatus.nextLesson.ce}
                      </div>
                    )}
                    <div className="text-base font-semibold text-white leading-snug">
                      {liveStatus.nextLesson.subject}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-xs text-slate-300 font-mono-tabular">
                    <span>
                      {liveStatus.nextLesson.startTime}–{liveStatus.nextLesson.endTime}
                    </span>
                    {liveStatus.nextLesson.room && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{liveStatus.nextLesson.room}</span>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl bg-slate-900/70 border border-slate-800 p-4 text-center space-y-2.5">
                  <div className="text-xs text-slate-300">
                    {scheduleEntries.length === 0
                      ? 'Noch kein Stundenplan synchronisiert.'
                      : 'Heute kein weiterer Unterricht.'}
                  </div>
                  {scheduleEntries.length === 0 && (
                    <button
                      type="button"
                      disabled={seedingPlan}
                      onClick={() => void handleSeedDefaultPlan()}
                      className="min-h-[42px] w-full rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {seedingPlan ? 'Lädt…' : 'PFA-Plan laden'}
                    </button>
                  )}
                </div>
              )}

              {/* Nächstes Ereignis Widget (Schulkalender: Referat, Klausur, Hausaufgabe) */}
              <button
                type="button"
                onClick={() => setActiveTab('kalender')}
                className="w-full text-left rounded-2xl bg-[#0b0e15] hover:bg-[#101420] border border-indigo-400/35 p-3.5 space-y-1.5 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-indigo-300 flex items-center gap-1.5">
                    <CalendarCheck className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                    <span>Nächstes Ereignis</span>
                  </span>
                  {nextUpcomingEvent && (
                    <span
                      className={`text-[10px] font-mono-tabular font-semibold px-2 py-0.5 rounded-full ${
                        getWatchCountdownLabel(nextUpcomingEvent.dueDate, watchNow).urgent
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {getWatchCountdownLabel(nextUpcomingEvent.dueDate, watchNow).text}
                    </span>
                  )}
                </div>

                {nextUpcomingEvent ? (
                  (() => {
                    const type = getWatchEntryType(nextUpcomingEvent);
                    const badge = getWatchEntryBadge(type);
                    return (
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${badge.pillClass}`}
                          >
                            {badge.label}
                          </span>
                          <span className="text-[11px] text-slate-400 truncate">
                            {nextUpcomingEvent.subject}
                          </span>
                        </div>
                        <div className="text-sm font-semibold text-white leading-snug truncate">
                          {nextUpcomingEvent.title}
                        </div>
                        <div className="text-[11px] font-mono-tabular text-slate-300">
                          {formatWatchDueDate(nextUpcomingEvent.dueDate)}
                          {nextUpcomingEvent.dueTime
                            ? ` · ${nextUpcomingEvent.dueTime} Uhr`
                            : ''}
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div className="text-xs text-slate-400">
                    Kein offener Termin im Schulkalender
                  </div>
                )}
              </button>

              {/* Quick Glance Row: Plan, Schulkalender & Spicker */}
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDay(todayDay);
                    setActiveTab('plan');
                  }}
                  className="min-h-[52px] rounded-2xl bg-slate-900/70 hover:bg-slate-900 border border-slate-800 p-2 text-left transition-colors cursor-pointer"
                >
                  <div className="text-[10px] text-slate-400">Heute</div>
                  <div className="text-xs font-semibold font-mono-tabular text-white truncate">
                    {liveStatus.todayEntries.length} Blöcke
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('kalender')}
                  className="min-h-[52px] rounded-2xl bg-slate-900/70 hover:bg-slate-900 border border-indigo-800/50 p-2 text-left transition-colors cursor-pointer"
                >
                  <div className="text-[10px] text-indigo-300">Kalender</div>
                  <div className="text-xs font-semibold font-mono-tabular text-white truncate">
                    {openCount} offen
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('spicker')}
                  className="min-h-[52px] rounded-2xl bg-slate-900/70 hover:bg-slate-900 border border-amber-800/50 p-2 text-left transition-colors cursor-pointer"
                >
                  <div className="text-[10px] text-amber-400">Spicker</div>
                  <div className="text-xs font-semibold font-mono-tabular text-white truncate">
                    {sortedSpickers.length} bereit
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: PLAN (Kompakter Watch Stundenplan Mo-Fr) */}
          {activeTab === 'plan' && (
            <div key="tab-plan" className="coolzz-enter space-y-2.5">
              {/* Weekday Switcher */}
              <div className="grid grid-cols-5 gap-1 p-1 rounded-2xl bg-slate-900 border border-slate-800">
                {WEEKDAYS_SHORT.map((label, idx) => {
                  const day = idx as ScheduleDay;
                  const active = selectedDay === day;
                  const isToday = day === todayDay && !liveStatus.isWeekend;
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setSelectedDay(day)}
                      className={`min-h-[40px] rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-sky-600 text-white'
                          : isToday
                          ? 'text-sky-400 hover:bg-slate-800'
                          : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between px-1 text-xs text-slate-400">
                <span className="font-medium text-slate-200">
                  {WEEKDAYS_FULL[selectedDay]}
                </span>
                <span className="font-mono-tabular">{dayEntries.length} Einheiten</span>
              </div>

              {dayEntries.length === 0 ? (
                <div className="rounded-2xl bg-slate-900/70 border border-slate-800 p-4 text-center space-y-2.5">
                  <div className="text-xs text-slate-400">
                    Kein Unterricht am {WEEKDAYS_FULL[selectedDay]}.
                  </div>
                  {scheduleEntries.length === 0 && (
                    <button
                      type="button"
                      disabled={seedingPlan}
                      onClick={() => void handleSeedDefaultPlan()}
                      className="min-h-[42px] w-full rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {seedingPlan ? 'Lädt…' : 'PFA-Stundenplan laden'}
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {dayEntries.map((entry, idx) => {
                    const isCurrent =
                      liveStatus.currentLesson?.id === entry.id &&
                      selectedDay === todayDay &&
                      !liveStatus.isWeekend;
                    const prev = idx > 0 ? dayEntries[idx - 1] : null;
                    const gapMins = prev
                      ? toMins(entry.startTime) - toMins(prev.endTime)
                      : 0;

                    return (
                      <React.Fragment key={entry.id}>
                        {gapMins >= 10 && (
                          <div className="flex items-center gap-2 px-2 py-0.5 text-[11px] text-slate-500 font-mono-tabular">
                            <span className="h-px flex-1 bg-slate-800" />
                            <span>Pause · {gapMins} Min</span>
                            <span className="h-px flex-1 bg-slate-800" />
                          </div>
                        )}
                        <div
                          className={`rounded-2xl p-3 border ${
                            isCurrent
                              ? 'bg-sky-950/60 border-sky-600/70'
                              : 'bg-slate-900/70 border-slate-800/90'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tabular">
                            <span
                              className={
                                isCurrent ? 'text-sky-300 font-semibold' : 'text-slate-400'
                              }
                            >
                              {entry.startTime}–{entry.endTime}
                            </span>
                            {entry.ce && (
                              <span className="text-slate-400 truncate max-w-[110px]">
                                {entry.ce}
                              </span>
                            )}
                          </div>
                          <div className="text-sm font-semibold text-white mt-0.5 leading-snug">
                            {entry.subject}
                          </div>
                          {(entry.room || entry.teacher) && (
                            <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mt-1 truncate">
                              {entry.room && <span>{entry.room}</span>}
                              {entry.room && entry.teacher && (
                                <span aria-hidden="true">·</span>
                              )}
                              {entry.teacher && (
                                <span className="truncate">{entry.teacher}</span>
                              )}
                            </div>
                          )}
                        </div>
                      </React.Fragment>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2B: SCHULKALENDER (Hausaufgaben, Referate & Klausuren vom Tablet/Handy) */}
          {activeTab === 'kalender' && (
            <div key="tab-kalender" className="coolzz-enter space-y-2.5">
              <div className="flex items-center justify-between px-1 text-xs">
                <span className="font-semibold text-white flex items-center gap-1.5">
                  <CalendarCheck className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Schulkalender</span>
                </span>
                <span className="font-mono-tabular text-[11px] text-slate-400">
                  {openCount} offen
                </span>
              </div>

              <div className="grid grid-cols-4 gap-1 p-1 rounded-2xl bg-slate-900 border border-slate-800">
                {(
                  [
                    { id: 'all', label: 'Alle' },
                    { id: 'hausaufgabe', label: 'Aufg.' },
                    { id: 'referat', label: 'Referat' },
                    { id: 'klausur', label: 'Klausur' },
                  ] as const
                ).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setKalenderFilter(cat.id)}
                    className={`min-h-[36px] rounded-xl text-[11px] font-semibold transition-colors cursor-pointer ${
                      kalenderFilter === cat.id
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              {filteredKalenderItems.length === 0 ? (
                <div className="rounded-2xl bg-slate-900/70 border border-slate-800 p-4 text-center space-y-2.5">
                  <CalendarCheck className="w-6 h-6 text-indigo-400 mx-auto" />
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Keine passenden Termine. Neue gescannte Hausaufgaben, Referate & Klausuren erscheinen hier automatisch.
                  </p>
                  <button
                    type="button"
                    disabled={syncingNow}
                    onClick={() => void handleManualSync()}
                    className="min-h-[40px] w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                    <span>Synchronisieren</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredKalenderItems.map((hw) => {
                    const type = getWatchEntryType(hw);
                    const badge = getWatchEntryBadge(type);
                    const cd = getWatchCountdownLabel(hw.dueDate, watchNow);
                    return (
                      <button
                        key={hw.id}
                        type="button"
                        onClick={() => void handleToggleHomework(hw)}
                        className="w-full min-h-[54px] rounded-2xl bg-slate-900/80 hover:bg-slate-900 border border-slate-800 p-3 flex items-start gap-2.5 text-left transition-colors cursor-pointer"
                      >
                        {hw.completed ? (
                          <Check className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-500 mt-0.5 shrink-0" />
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold inline-flex items-center gap-1 ${badge.pillClass}`}
                            >
                              {type === 'referat' ? (
                                <Presentation className="w-2.5 h-2.5" />
                              ) : type === 'klausur' ? (
                                <GraduationCap className="w-2.5 h-2.5" />
                              ) : null}
                              <span>{badge.label}</span>
                            </span>
                            {!hw.completed && (
                              <span
                                className={`text-[10px] font-mono-tabular ${
                                  cd.urgent ? 'text-amber-300 font-semibold' : 'text-slate-400'
                                }`}
                              >
                                {cd.text}
                              </span>
                            )}
                          </div>
                          <div
                            className={`text-xs font-semibold leading-snug ${
                              hw.completed ? 'line-through text-slate-500' : 'text-white'
                            }`}
                          >
                            {hw.title}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono-tabular truncate">
                            {hw.subject}
                            {hw.dueDate ? ` · ${formatWatchDueDate(hw.dueDate)}` : ''}
                            {hw.dueTime ? ` · ${hw.dueTime}` : ''}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: SPICKER (KI-Spickzettel OLED Watch-Reader) */}
          {activeTab === 'spicker' && (
            <div key="tab-spicker" className="coolzz-enter space-y-2.5">
              {activeSpicker ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedSpickerId(null)}
                      className="min-h-[44px] px-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Alle</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setSpickerLargeText((v) => !v)}
                      aria-label="Schriftgröße umschalten"
                      className={`min-h-[44px] px-3 rounded-xl border text-xs font-mono-tabular font-semibold cursor-pointer ${
                        spickerLargeText
                          ? 'bg-sky-600 border-sky-500 text-white'
                          : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      {spickerLargeText ? 'A+' : 'A'}
                    </button>
                  </div>

                  <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-3 space-y-2">
                    <div
                      className="h-1 w-12 rounded-full"
                      style={{ backgroundColor: activeSpicker.accentColor || '#0EA5E9' }}
                    />
                    <div className="text-[11px] font-medium text-slate-400 truncate">
                      {activeSpicker.subject}
                    </div>
                    <h2
                      className={`font-semibold text-white leading-snug ${
                        spickerLargeText ? 'text-base' : 'text-sm'
                      }`}
                    >
                      {activeSpicker.title}
                    </h2>
                  </div>

                  {activeSpicker.keyFormulaOrMnemonic && (
                    <div
                      className="rounded-2xl p-3 border"
                      style={{
                        borderColor: `${activeSpicker.accentColor || '#0EA5E9'}55`,
                        backgroundColor: `${activeSpicker.accentColor || '#0EA5E9'}18`,
                      }}
                    >
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-300 mb-1">
                        Merksatz / Formel
                      </div>
                      <div
                        className={`font-medium text-white leading-snug ${
                          spickerLargeText ? 'text-sm' : 'text-xs'
                        }`}
                      >
                        {activeSpicker.keyFormulaOrMnemonic}
                      </div>
                    </div>
                  )}

                  {Array.isArray(activeSpicker.quickFacts) && activeSpicker.quickFacts.length > 0 && (
                    <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-3 space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Kurz-Fakten
                      </div>
                      <ul className="space-y-1.5">
                        {activeSpicker.quickFacts.map((fact, idx) => (
                          <li
                            key={`${idx}_${String(fact).slice(0, 12)}`}
                            className={`text-slate-100 leading-snug flex items-start gap-2 ${
                              spickerLargeText ? 'text-sm' : 'text-xs'
                            }`}
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full mt-1.5 shrink-0"
                              style={{ backgroundColor: activeSpicker.accentColor || '#0EA5E9' }}
                            />
                            <span className="min-w-0 break-words">{fact}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {(Array.isArray(activeSpicker.sections) ? activeSpicker.sections : []).map((sec, secIdx) => (
                    <div
                      key={`${secIdx}_${String(sec.heading || '').slice(0, 12)}`}
                      className="rounded-2xl bg-slate-900/75 border border-slate-800 p-3 space-y-1.5"
                    >
                      <div className="text-[11px] font-semibold text-sky-300">
                        {sec.heading}
                      </div>
                      <ul className="space-y-1">
                        {(Array.isArray(sec.points) ? sec.points : []).map((pt, ptIdx) => (
                          <li
                            key={`${ptIdx}_${String(pt).slice(0, 12)}`}
                            className={`text-slate-200 leading-snug flex items-start gap-2 ${
                              spickerLargeText ? 'text-sm' : 'text-xs'
                            }`}
                          >
                            <span className="text-slate-500 shrink-0">•</span>
                            <span className="min-w-0 break-words">{pt}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between px-1 text-xs text-slate-400">
                    <span className="font-medium text-slate-200 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      <span>Spickzettel</span>
                    </span>
                    <span className="font-mono-tabular">{sortedSpickers.length}</span>
                  </div>

                  {sortedSpickers.length === 0 ? (
                    <div className="rounded-2xl bg-slate-900/70 border border-slate-800 p-4 text-center space-y-3">
                      <FileText className="w-6 h-6 text-amber-400 mx-auto" />
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Öffne auf Handy oder Tablet „Spicker hinzufügen“, um Spickzettel per KI hierher zu senden.
                      </p>
                      <button
                        type="button"
                        disabled={syncingNow}
                        onClick={() => void handleManualSync()}
                        className="min-h-[44px] w-full rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`}
                        />
                        <span>Jetzt synchronisieren</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {sortedSpickers.map((card) => (
                        <button
                          key={card.id}
                          type="button"
                          onClick={() => setSelectedSpickerId(card.id)}
                          className="w-full min-h-[60px] rounded-2xl bg-slate-900/80 hover:bg-slate-900 border border-slate-800 p-3 text-left transition-colors cursor-pointer space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: card.accentColor || '#0EA5E9' }}
                              />
                              <span className="text-[11px] font-medium text-slate-400 truncate">
                                {card.subject}
                              </span>
                            </div>
                            <span className="text-[10px] font-mono-tabular text-slate-500 shrink-0">
                              {formatWatchCardTime(card.sentToWatchAt || card.updatedAt)}
                            </span>
                          </div>
                          <div className="text-sm font-semibold text-white leading-snug truncate">
                            {card.title}
                          </div>
                          {Array.isArray(card.quickFacts) && card.quickFacts[0] && (
                            <div className="text-[11px] text-slate-300 truncate">
                              {card.quickFacts[0]}
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: TOOLS (Lern-Timer & Aufgaben — erweiterbar) */}
          {activeTab === 'tools' && (
            <div key="tab-tools" className="coolzz-enter space-y-3">
              {/* Compact Watch Focus Timer with Circular SVG Progress Ring */}
              <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-3.5 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-300 flex items-center gap-1.5">
                    <Timer className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Lern-Timer</span>
                  </span>
                  <span className="font-mono-tabular text-[11px] text-slate-400">
                    {timerPresetMins} Min
                  </span>
                </div>

                <div className="flex justify-center py-0.5">
                  <ProgressRingSvg
                    progress={timerProgress}
                    size={compactWatch ? 104 : 128}
                    strokeWidth={compactWatch ? 6 : 7}
                    color={timerRunning ? '#22d3ee' : '#38bdf8'}
                    trackColor="rgba(148, 163, 184, 0.16)"
                  >
                    <span
                      className={`font-mono-tabular font-bold text-white ${
                        compactWatch ? 'text-xl' : 'text-2xl'
                      }`}
                    >
                      {formatTimerClock(timerRemainingSec)}
                    </span>
                  </ProgressRingSvg>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {[15, 25, 45].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => selectTimerPreset(mins)}
                      className={`min-h-[36px] rounded-xl text-xs font-mono-tabular font-medium cursor-pointer ${
                        timerPresetMins === mins
                          ? 'bg-slate-800 text-white border border-slate-700'
                          : 'bg-slate-950 text-slate-400 hover:text-white'
                      }`}
                    >
                      {mins}m
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (timerRemainingSec === 0) {
                        setTimerRemainingSec(timerPresetMins * 60);
                      }
                      setTimerRunning((r) => !r);
                    }}
                    className="min-h-[42px] rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {timerRunning ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        <span>Start</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTimerRunning(false);
                      setTimerRemainingSec(timerPresetMins * 60);
                    }}
                    className="min-h-[42px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                </div>
              </div>

              {/* Synced Homework Checklist */}
              <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-300 flex items-center gap-1.5">
                    <CheckSquare className="w-3.5 h-3.5 text-teal-400" />
                    <span>Aufgaben</span>
                  </span>
                  <span className="font-mono-tabular text-[11px] text-slate-400">
                    {openCount} offen
                  </span>
                </div>

                {openHomeworks.length === 0 ? (
                  <div className="text-xs text-slate-400 py-2">
                    Keine Aufgaben von Tablet oder Handy synchronisiert.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {openHomeworks.slice(0, 8).map((hw) => (
                      <button
                        key={hw.id}
                        type="button"
                        onClick={() => void handleToggleHomework(hw)}
                        className="w-full min-h-[44px] rounded-xl bg-slate-950/90 hover:bg-slate-900 border border-slate-800/80 px-3 py-2 flex items-center gap-2.5 text-left transition-colors cursor-pointer"
                      >
                        {hw.completed ? (
                          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-500 shrink-0" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div
                            className={`text-xs font-medium truncate ${
                              hw.completed
                                ? 'line-through text-slate-500'
                                : 'text-slate-100'
                            }`}
                          >
                            {hw.title}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {hw.subject}
                            {hw.dueDate ? ` · ${hw.dueDate}` : ''}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setActiveTab('sync')}
                className="w-full min-h-[44px] rounded-2xl bg-slate-900/75 hover:bg-slate-900 border border-slate-800 px-3.5 py-2.5 flex items-center justify-between text-xs text-slate-200 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Wifi className="w-4 h-4 text-cyan-400" />
                  <span>Sync, Kopplung & NFC öffnen</span>
                </span>
                <span className="text-[11px] font-mono-tabular text-slate-400">
                  {liveSyncState === 'connected' ? 'Verbunden' : 'Lokal'}
                </span>
              </button>
            </div>
          )}

          {/* TAB 4: SYNC (Verbindung mit Tablet & Handy) */}
          {activeTab === 'sync' && (
            <div key="tab-sync" className="coolzz-enter space-y-3">

              <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-white">Status</span>
                  <span className="text-slate-400 font-mono-tabular truncate">
                    {liveSyncState === 'connected' ? 'Verbunden' : 'Lokal'}
                  </span>
                </div>

                {pairedDeviceLabel && (
                  <div className="text-xs text-emerald-400 truncate">
                    Gekoppelt: {pairedDeviceLabel}
                  </div>
                )}

                {outgoingPendingPair && (
                  <div className="text-[11px] text-amber-300">
                    Warte auf Bestätigung ({outgoingPendingPair.targetDevice})…
                  </div>
                )}

                <button
                  type="button"
                  disabled={syncingNow}
                  onClick={() => void handleManualSync()}
                  className="w-full min-h-[42px] rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`}
                  />
                  <span>{syncingNow ? 'Synchronisiert…' : 'Jetzt synchronisieren'}</span>
                </button>
              </div>

              {/* Sync Code & Pairing Buttons */}
              <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-3.5 space-y-2.5">
                <label className="block text-[11px] text-slate-400">
                  Gemeinsamer Sync-Code (Tablet & Handy)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={googleUser ? effectiveChannel.toUpperCase() : channelInput}
                    disabled={Boolean(googleUser)}
                    onChange={(e) => setChannelInput(e.target.value.toUpperCase())}
                    placeholder="PFA-26-27B"
                    className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono-tabular text-white focus:outline-none focus:border-sky-500 disabled:opacity-60"
                  />
                  {!googleUser && (
                    <button
                      type="button"
                      onClick={() => void handleApplyChannel()}
                      className="min-h-[40px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white cursor-pointer"
                    >
                      OK
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={pairingBusy !== null}
                    onClick={() => void handlePairWith('tablet')}
                    className="min-h-[42px] px-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-100 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Tablet className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <span>{pairingBusy === 'tablet' ? 'Sendet…' : 'Tablet'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={pairingBusy !== null}
                    onClick={() => void handlePairWith('smartphone')}
                    className="min-h-[42px] px-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-100 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Smartphone className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                    <span>{pairingBusy === 'smartphone' ? 'Sendet…' : 'Handy'}</span>
                  </button>
                </div>
              </div>

              {/* Google Cloud & Live Server Settings */}
              <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-3.5 space-y-2.5">
                {googleUser ? (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-slate-300">{googleUser.email}</span>
                    <button
                      type="button"
                      onClick={() => void onGoogleLogout()}
                      className="min-h-[36px] px-2.5 rounded-lg bg-slate-800 text-slate-200 text-[11px] shrink-0 cursor-pointer"
                    >
                      Abmelden
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isSigningIn}
                    onClick={() => void onGoogleLogin()}
                    className="w-full min-h-[40px] rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Cloud className="w-3.5 h-3.5 text-sky-400" />
                    <span>{isSigningIn ? 'Anmelden…' : 'Mit Google Cloud verbinden'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setShowServerUrlBox((v) => !v);
                    if (!serverUrlInput.trim()) {
                      setServerUrlInput(
                        getCustomApiBase() || REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app'
                      );
                    }
                  }}
                  className="w-full min-h-[36px] rounded-xl text-[11px] text-slate-400 hover:text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Server className="w-3 h-3" />
                  <span>{showServerUrlBox ? 'Server-URL ausblenden' : 'Server-URL einstellen'}</span>
                </button>

                {showServerUrlBox && (
                  <div className="space-y-2 pt-1">
                    <input
                      ref={serverInputRef}
                      type="url"
                      value={serverUrlInput}
                      onChange={(e) => setServerUrlInput(e.target.value)}
                      placeholder={REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app'}
                      className="w-full h-10 px-3 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono-tabular text-white focus:outline-none focus:border-sky-500"
                    />
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={syncingNow}
                        onClick={() => void handleSaveServerUrl()}
                        className="flex-1 min-h-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        Speichern &amp; testen
                      </button>
                      {getCustomApiBase() && onRecheckServer && (
                        <button
                          type="button"
                          disabled={syncingNow}
                          onClick={() => {
                            setServerUrlInput(REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app');
                            setSyncingNow(true);
                            void onRecheckServer('').finally(() => {
                              setSyncingNow(false);
                              setStatusMessage('Standard-Server wiederhergestellt.');
                            });
                          }}
                          className="min-h-[40px] px-3 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 text-xs cursor-pointer disabled:opacity-50"
                        >
                          Standard
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {!embeddedApk && !isInstalled && (
                  <button
                    type="button"
                    disabled={installingWatch}
                    onClick={() => void handleConfirmWatchInstall(false)}
                    className="w-full min-h-[40px] rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-sky-300 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{installingWatch ? 'Lädt…' : 'Watch-App installieren'}</span>
                  </button>
                )}

                {!embeddedApk && (
                  <button
                    type="button"
                    disabled={installingWatch}
                    onClick={() => void handleConfirmWatchInstall(true)}
                    className="w-full min-h-[38px] rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] font-medium text-slate-300 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5 text-cyan-400" />
                    <span>LernOS-Watch.apk laden</span>
                  </button>
                )}

                {isWebNfcSupported() ? (
                  <button
                    type="button"
                    onClick={() => void handleShareWatchNfc()}
                    className="w-full min-h-[40px] rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Nfc className="w-3.5 h-3.5 text-indigo-400" />
                    <span>
                      {nfcSharing
                        ? 'NFC wartet… (tippen zum Abbruch)'
                        : 'Per NFC teilen'}
                    </span>
                  </button>
                ) : isInIframeContext() ? (
                  <a
                    href={getStandaloneNfcUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[40px] rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-indigo-300 flex items-center justify-center gap-2"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>In Chrome für NFC öffnen</span>
                  </a>
                ) : null}
              </div>
            </div>
          )}
        </div>

        {/* Watch Bottom Navigation (5 concise items, >=44px tap targets; Sync via header & Tools) */}
        <nav
          aria-label="Watch Navigation"
          className="h-14 px-1 sm:px-1.5 bg-[#090b11] border-t border-cyan-400/15 grid grid-cols-5 items-center shrink-0"
        >
          <button
            type="button"
            onClick={() => setActiveTab('now')}
            className={`min-h-[44px] min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              activeTab === 'now' ? 'text-cyan-300 font-semibold' : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            <Clock className="w-4 h-4 shrink-0" />
            <span className="text-[9px] sm:text-[10px] leading-none font-medium truncate max-w-full">
              Jetzt
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('plan')}
            className={`min-h-[44px] min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              activeTab === 'plan' ? 'text-cyan-300 font-semibold' : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            <CalendarDays className="w-4 h-4 shrink-0" />
            <span className="text-[9px] sm:text-[10px] leading-none font-medium truncate max-w-full">
              Plan
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('kalender')}
            className={`relative min-h-[44px] min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              activeTab === 'kalender' ? 'text-indigo-300 font-semibold' : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            <CalendarCheck className="w-4 h-4 shrink-0" />
            <span className="text-[9px] sm:text-[10px] leading-none font-medium truncate max-w-full">
              Kalender
            </span>
            {openCount > 0 && (
              <span className="absolute top-1.5 right-2 sm:right-3 w-1.5 h-1.5 rounded-full bg-indigo-400" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('spicker')}
            className={`relative min-h-[44px] min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              activeTab === 'spicker' ? 'text-yellow-300 font-semibold' : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span className="text-[9px] sm:text-[10px] leading-none font-medium truncate max-w-full">
              Spicker
            </span>
            {sortedSpickers.length > 0 && (
              <span className="absolute top-1.5 right-2 sm:right-3 w-1.5 h-1.5 rounded-full bg-yellow-400" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('tools')}
            className={`min-h-[44px] min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              activeTab === 'tools' || activeTab === 'sync'
                ? 'text-cyan-300 font-semibold'
                : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            <Timer className="w-4 h-4 shrink-0" />
            <span className="text-[9px] sm:text-[10px] leading-none font-medium truncate max-w-full">
              Tools
            </span>
          </button>
        </nav>
      </div>
    </div>
  );
};
