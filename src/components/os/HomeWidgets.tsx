import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  Camera,
  Check,
  CheckSquare,
  Clock,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  FileUp,
  Folder,
  Loader2,
  LogOut,
  Mail,
  Maximize2,
  MessageCircle,
  Nfc,
  PenTool,
  Plus,
  RotateCcw,
  ScanLine,
  Send,
  Server,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Users,
  VolumeX,
  Watch,
  X,
} from 'lucide-react';
import {
  askAiTutor,
  buildAiTutorContextPayload,
  loadAiTutorHistory,
  saveAiTutorHistory,
} from '../../lib/aiTutorClient';
import { normalizeHexColor } from '../../lib/colors';
import { renderNotebookPageToDataUrl } from '../../lib/collegeblockRenderer';
import { loadOrRenderPageImage } from '../../lib/pdfRenderer';
import { getLiveScheduleStatus, WEEKDAYS_FULL } from '../../lib/scheduleUtils';
import {
  getActiveRemoteBase,
  getCustomApiBase,
  isEmbeddedApkHost,
  REMOTE_LERNOS_URL,
  SHARED_LERNOS_URL,
} from '../../lib/apiBase';
import {
  type BackupImportSummary,
  getBookPageImage,
  getDismissedMappeSuggestions,
  getSyncChannelCode,
  saveHomework,
  setSyncChannelCode,
} from '../../lib/storage';
import {
  buildWatchAutoInstallUrl,
  getStandaloneNfcUrl,
  isInIframeContext,
  isWebNfcSupported,
  writeWatchNfcTag,
} from '../../lib/watchNfc';
import type {
  AiTutorMessage,
  AppId,
  BookRecord,
  GroupPresentation,
  HomeworkItem,
  Notebook,
  NotebookPage,
  OrdnerMappe,
  ScannedDocRecord,
  ScheduleEntry,
  WhatsAppChatThread,
} from '../../types/os';
import { addDaysIsoDate, formatDueDateLabel } from '../apps/HausaufgabenApp';
import { computeMissingScheduleMappen, formatMappeTitle } from '../apps/MeinOrdnerApp';
import { getCalendarEntryType, getEntryTypeMeta } from '../apps/SchulkalenderApp';
import { LernOsLogo } from '../netffly/LernOsLogo';
import { GoogleSignInButton } from './GoogleSignInButton';
import { ProgressRingSvg, SilentWavesSvg, ThinkingWaveSvg } from './ProgressRingSvg';
import { PWAInstallButton } from './PWAInstallButton';
import { WatchQrCodeBox } from './WatchQrCodeBox';

const SCANNER_HERO_IMG = '/src/assets/images/worksheet_scanner_hero_1796931379995.jpg';
const KI_TUTOR_IMG = '/src/assets/images/feature_ki_tutor_study_1797374820069.jpg';
const GMAIL_IMG = '/src/assets/images/feature_gmail_teacher_1797374819815.jpg';
const GRUPPENARBEIT_IMG = '/src/assets/images/feature_gruppenarbeit_slides_1797374819098.jpg';
const WHATSAPP_IMG = '/src/assets/images/feature_whatsapp_silent_1797374819703.jpg';

interface HomeWidgetsProps {
  books: BookRecord[];
  activeBookId: string | null;
  notebooks: Notebook[];
  activeNotebookId: string | null;
  latestPages: NotebookPage[];
  scheduleEntries: ScheduleEntry[];
  mappen: OrdnerMappe[];
  scannedDocs: ScannedDocRecord[];
  homeworks: HomeworkItem[];
  now: Date;
  isPhoneLayout: boolean;
  liveSyncState?: 'connected' | 'local' | 'reconnecting' | 'offline' | 'unreachable';
  cloudUserEmail?: string | null;
  syncChannel?: string;
  pairedDeviceLabel?: string | null;
  spickersCount?: number;
  groupPresentations?: GroupPresentation[];
  whatsappChats?: WhatsAppChatThread[];
  hasGmailToken?: boolean;
  isSigningIn?: boolean;
  authError?: string | null;
  onGoogleLogin?: () => Promise<void> | void;
  onGoogleLogout?: () => Promise<void> | void;
  onClearAuthError?: () => void;
  onSyncChannelChange?: (next: string) => void;
  onRecheckServer?: (customUrl?: string) => Promise<boolean>;
  onOpenSpicker?: () => void;
  onOpenApp: (app: AppId) => void;
  onOpenWatch?: () => void;
  onOpenSplitStudy: () => void;
  onHomeworksChanged: () => Promise<void>;
  onCloudSyncHomework?: (item: HomeworkItem) => Promise<void>;
  onResetAllStorage?: () => Promise<void>;
  onExportBackup?: () => Promise<void>;
  onImportBackup?: (file: File) => Promise<BackupImportSummary>;
}

function toSecondsOfDay(date: Date): number {
  return date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds();
}

function hhmmToSeconds(hhmm: string): number {
  if (typeof hhmm !== 'string' || !hhmm.includes(':')) return 0;
  const [h, m] = hhmm.split(':').map(Number);
  return ((Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0)) * 60;
}

function safeFormatDateDe(date: Date, withTime = false): string {
  try {
    if (withTime) {
      return new Intl.DateTimeFormat('de-DE', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(date);
    }
    return new Intl.DateTimeFormat('de-DE').format(date);
  } catch {
    if (withTime) {
      return `${String(date.getHours()).padStart(2, '0')}:${String(
        date.getMinutes()
      ).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`;
    }
    return `${String(date.getDate()).padStart(2, '0')}.${String(
      date.getMonth() + 1
    ).padStart(2, '0')}.${date.getFullYear()}`;
  }
}

function formatShortDueDate(dueDate: string | undefined): string {
  if (typeof dueDate !== 'string' || !dueDate.trim()) return '—';
  const clean = dueDate.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(clean)) {
    return clean.slice(5, 10).split('-').reverse().join('.');
  }
  return clean;
}

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const HomeWidgets: React.FC<HomeWidgetsProps> = ({
  books,
  activeBookId,
  notebooks,
  activeNotebookId,
  latestPages,
  scheduleEntries,
  mappen,
  scannedDocs,
  homeworks,
  now,
  isPhoneLayout,
  liveSyncState = 'local',
  cloudUserEmail = null,
  syncChannel,
  pairedDeviceLabel,
  spickersCount = 0,
  groupPresentations = [],
  whatsappChats = [],
  hasGmailToken = false,
  isSigningIn = false,
  authError = null,
  onGoogleLogin,
  onGoogleLogout,
  onClearAuthError,
  onSyncChannelChange,
  onRecheckServer,
  onOpenSpicker,
  onOpenApp,
  onOpenWatch,
  onOpenSplitStudy,
  onHomeworksChanged,
  onCloudSyncHomework,
  onResetAllStorage,
  onExportBackup,
  onImportBackup,
}) => {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [failedFeatureImgs, setFailedFeatureImgs] = useState<Record<string, boolean>>({});
  const [quickSyncInput, setQuickSyncInput] = useState<string>(
    () => syncChannel || getSyncChannelCode()
  );
  const [quickServerInput, setQuickServerInput] = useState<string>(
    () => getCustomApiBase() || REMOTE_LERNOS_URL || ''
  );
  const [checkingServer, setCheckingServer] = useState(false);
  const [serverCheckNote, setServerCheckNote] = useState<string | null>(null);

  // Hidden utility drawer ("verstecken" from top bar)
  const [showOptionsMenu, setShowOptionsMenu] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const optionsMenuRef = useRef<HTMLDivElement>(null);
  const [showWatchNfcModal, setShowWatchNfcModal] = useState(false);
  const [showServerUrlModal, setShowServerUrlModal] = useState(false);
  const [watchNfcBusy, setWatchNfcBusy] = useState(false);
  const [watchNfcFeedback, setWatchNfcFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [watchLinkCopied, setWatchLinkCopied] = useState(false);
  const watchNfcAbortRef = useRef<AbortController | null>(null);

  // Live 1-second clock for running timeline ("Zeitleiste die Abläuft")
  const [liveNow, setLiveNow] = useState<Date>(() => now);
  useEffect(() => {
    setLiveNow(new Date());
    const id = window.setInterval(() => setLiveNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Close options popover on outside click
  useEffect(() => {
    if (!showOptionsMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        optionsMenuRef.current &&
        !optionsMenuRef.current.contains(e.target as Node)
      ) {
        setShowOptionsMenu(false);
        setConfirmReset(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [showOptionsMenu]);

  const activeBook = books.find((b) => b.id === activeBookId) ?? books[0] ?? null;
  const activeNotebook =
    notebooks.find((n) => n.id === activeNotebookId) ?? notebooks[0] ?? null;
  const latestScan = scannedDocs[0] ?? null;

  // Actual last opened page image for Fachbuch ("Letzte Seite als Bild")
  const [bookLastPageUrl, setBookLastPageUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    if (!activeBook) {
      setBookLastPageUrl(null);
      return;
    }

    const loadLastPage = async () => {
      try {
        let blob = await getBookPageImage(activeBook.id, activeBook.lastPage);
        if (!blob) {
          blob = await loadOrRenderPageImage(activeBook.id, activeBook.lastPage);
        }
        if (!active) return;
        if (blob) {
          objectUrl = URL.createObjectURL(blob);
          setBookLastPageUrl(objectUrl);
        } else {
          setBookLastPageUrl(activeBook.coverDataUrl ?? null);
        }
      } catch {
        if (active) setBookLastPageUrl(activeBook.coverDataUrl ?? null);
      }
    };

    void loadLastPage();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [activeBook]);

  // Latest Collegeblock page + guaranteed rendered image preview ("Letzte Seite als Bild")
  const latestNotebookPage = useMemo(() => {
    if (!activeNotebook) return latestPages[0] ?? null;
    const forActive = latestPages.filter((p) => p.notebookId === activeNotebook.id);
    return forActive[0] ?? latestPages[0] ?? null;
  }, [activeNotebook, latestPages]);

  const notebookPreviewImageUrl = useMemo(() => {
    if (latestNotebookPage?.thumbnailDataUrl) {
      return latestNotebookPage.thumbnailDataUrl;
    }
    if (typeof document === 'undefined') return null;
    const fallbackPage: NotebookPage = latestNotebookPage ?? {
      id: 'preview_blank',
      notebookId: activeNotebook?.id || 'nb',
      pageNumber: 1,
      title: activeNotebook?.name || 'Linierte Mitschrift',
      dateLabel: safeFormatDateDe(now, false),
      paperType: 'liniert',
      paperTone: 'weiss',
      strokes: [],
      updatedAt: Date.now(),
    };
    try {
      return renderNotebookPageToDataUrl(fallbackPage, {
        mimeType: 'image/jpeg',
        quality: 0.85,
        scale: 0.45,
      });
    } catch {
      return null;
    }
  }, [activeNotebook?.id, activeNotebook?.name, latestNotebookPage, now]);

  const liveSchedule = useMemo(
    () => getLiveScheduleStatus(scheduleEntries, liveNow),
    [scheduleEntries, liveNow]
  );

  // Compute running timeline state ("Zeitleiste die Abläuft")
  const timelineState = useMemo(() => {
    const entries = liveSchedule.todayEntries;
    if (entries.length === 0) return null;

    const nowSec = toSecondsOfDay(liveNow);
    const dayStartSec = hhmmToSeconds(entries[0].startTime);
    const dayEndSec = Math.max(
      dayStartSec + 60,
      hhmmToSeconds(entries[entries.length - 1].endTime)
    );
    const totalDaySpan = dayEndSec - dayStartSec;
    const dayProgressPct = liveSchedule.isWeekend
      ? 0
      : Math.min(100, Math.max(0, ((nowSec - dayStartSec) / totalDaySpan) * 100));

    const current = liveSchedule.currentLesson;
    let currentProgressPct = 0;
    let currentRemainingSec = 0;
    let currentElapsedMin = 0;
    if (current && !liveSchedule.isWeekend) {
      const s = hhmmToSeconds(current.startTime);
      const e = Math.max(s + 60, hhmmToSeconds(current.endTime));
      currentProgressPct = Math.min(100, Math.max(0, ((nowSec - s) / (e - s)) * 100));
      currentRemainingSec = Math.max(0, e - nowSec);
      currentElapsedMin = Math.max(0, Math.floor((nowSec - s) / 60));
    }

    const next = liveSchedule.nextLesson;
    let nextStartsInSec = 0;
    if (next && !liveSchedule.isWeekend) {
      nextStartsInSec = Math.max(0, hhmmToSeconds(next.startTime) - nowSec);
    }

    return {
      entries,
      nowSec,
      dayStartSec,
      dayEndSec,
      totalDaySpan,
      dayProgressPct,
      currentProgressPct,
      currentRemainingSec,
      currentElapsedMin,
      nextStartsInSec,
    };
  }, [liveNow, liveSchedule]);

  const missingMappen = useMemo(
    () =>
      computeMissingScheduleMappen(
        scheduleEntries,
        mappen,
        getDismissedMappeSuggestions()
      ),
    [scheduleEntries, mappen]
  );

  // KI-Lernassistent inline widget state
  const [aiMessages, setAiMessages] = useState<AiTutorMessage[]>(() =>
    loadAiTutorHistory()
  );
  const [aiInput, setAiInput] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const aiListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (aiListRef.current) {
      aiListRef.current.scrollTop = aiListRef.current.scrollHeight;
    }
  }, [aiMessages.length, aiLoading]);

  const aiContextPayload = useMemo(
    () =>
      buildAiTutorContextPayload({
        scheduleEntries,
        homeworks,
        mappen,
        activeBook,
        now: liveNow,
      }),
    [activeBook, homeworks, liveNow, mappen, scheduleEntries]
  );

  const aiQuickPrompts = useMemo(() => {
    const list: string[] = [];
    if (liveSchedule.currentLesson) {
      list.push(`Erkläre mir kurz: ${liveSchedule.currentLesson.subject}`);
    } else if (liveSchedule.nextLesson) {
      list.push(`Worum geht es in ${liveSchedule.nextLesson.subject}?`);
    }
    const openHw = homeworks.find((h) => !h.completed);
    if (openHw) {
      list.push(`Hilfe zu: ${openHw.title}`);
    }
    if (list.length < 2) {
      list.push('Vitalzeichen-Normwerte kurz erklären');
      list.push('Pflegeplanung 6 Schritte merken');
    }
    return list.slice(0, 3);
  }, [homeworks, liveSchedule.currentLesson, liveSchedule.nextLesson]);

  const handleSendAiQuestion = async (rawQ: string) => {
    const q = rawQ.trim();
    if (!q || aiLoading) return;
    setAiError(null);
    const userMsg: AiTutorMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: q,
      createdAt: Date.now(),
    };
    const nextWithUser = [...aiMessages, userMsg];
    setAiMessages(nextWithUser);
    saveAiTutorHistory(nextWithUser);
    setAiInput('');
    setAiLoading(true);

    try {
      const answer = await askAiTutor({
        question: q,
        history: aiMessages,
        context: aiContextPayload,
      });
      const aiMsg: AiTutorMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text: answer,
        createdAt: Date.now(),
      };
      const nextAll = [...nextWithUser, aiMsg];
      setAiMessages(nextAll);
      saveAiTutorHistory(nextAll);
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : 'KI-Antwort konnte nicht geladen werden.'
      );
    } finally {
      setAiLoading(false);
    }
  };

  // Hausaufgaben quick-add & toggle state
  const [quickHwTitle, setQuickHwTitle] = useState('');
  const [quickHwSaving, setQuickHwSaving] = useState(false);

  const openHomeworks = useMemo(
    () => homeworks.filter((h) => !h.completed),
    [homeworks]
  );

  const handleQuickAddHomework = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickHwTitle.trim();
    if (!title || quickHwSaving) return;
    setQuickHwSaving(true);
    try {
      const currentSubj =
        liveSchedule.currentLesson?.subject ||
        liveSchedule.nextLesson?.subject ||
        mappen[0]?.subject ||
        'Allgemein';
      const currentCe = liveSchedule.currentLesson?.ce || liveSchedule.nextLesson?.ce;
      const color =
        liveSchedule.currentLesson?.color ||
        liveSchedule.nextLesson?.color ||
        mappen[0]?.color ||
        '#0284C7';
      const nowTs = Date.now();
      const item: HomeworkItem = {
        id: `hw_${nowTs}_${Math.random().toString(36).slice(2, 6)}`,
        title: title.slice(0, 200),
        subject: currentSubj.slice(0, 120),
        ce: currentCe ? currentCe.slice(0, 60) : undefined,
        dueDate: addDaysIsoDate(1, liveNow),
        priority: 'normal',
        completed: false,
        color: normalizeHexColor(color),
        createdAt: nowTs,
        updatedAt: nowTs,
      };
      await saveHomework(item);
      await onHomeworksChanged();
      setQuickHwTitle('');
      if (onCloudSyncHomework) {
        void onCloudSyncHomework(item);
      }
    } finally {
      setQuickHwSaving(false);
    }
  };

  const handleToggleHomework = async (hw: HomeworkItem) => {
    const updated: HomeworkItem = {
      ...hw,
      completed: !hw.completed,
      updatedAt: Date.now(),
    };
    await saveHomework(updated);
    await onHomeworksChanged();
    if (onCloudSyncHomework) {
      void onCloudSyncHomework(updated);
    }
  };

  const dayIndex = liveNow.getDay();
  const todayLabel =
    dayIndex >= 1 && dayIndex <= 5 ? WEEKDAYS_FULL[dayIndex - 1] : 'Wochenende';

  return (
    <div className={isPhoneLayout ? 'p-4 space-y-4 pb-20' : 'p-6 lg:p-10 max-w-6xl mx-auto pb-28'}>
      {/* Quiet Greeting Header + $coolZz.HooD Brand Logo + Collapsible "Optionen" Menu */}
      <div className="mb-5 sm:mb-7 flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <LernOsLogo size={isPhoneLayout ? 40 : 46} className="mt-0.5 border-cyan-400/40 shrink-0" />
          <div className="min-w-0 flex-1">
            <h1 className="text-xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white text-balance">
              Dein Lern-Arbeitsplatz
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1">
              Fachbuch, Collegeblock, Zeitleiste, KI-Assistent, Hausaufgaben und Scanner direkt griffbereit.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenSpicker && (
            <button
              type="button"
              onClick={onOpenSpicker}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Spicker hinzufügen</span>
            </button>
          )}

          <div className="relative" ref={optionsMenuRef}>
            <input
              ref={backupInputRef}
              type="file"
              accept="application/json,*/*"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.currentTarget.value = '';
                if (!f || !onImportBackup) return;
                setBackupBusy(true);
                setBackupFeedback(null);
                try {
                  const res = await onImportBackup(f);
                  setBackupFeedback({
                    ok: true,
                    text: `Backup geladen: ${res.mappenCount} Mappen, ${res.pagesCount} Blockseiten, ${res.timetableCount} Stunden, ${res.docsCount} Scans${res.homeworksCount ? `, ${res.homeworksCount} Aufgaben` : ''}.`,
                  });
                  setShowOptionsMenu(false);
                } catch (err) {
                  setBackupFeedback({
                    ok: false,
                    text:
                      err instanceof Error
                        ? err.message
                        : 'Backup konnte nicht eingelesen werden.',
                  });
                } finally {
                  setBackupBusy(false);
                }
              }}
            />

            <button
              type="button"
              onClick={() => setShowOptionsMenu((v) => !v)}
              aria-expanded={showOptionsMenu}
              aria-label="Optionen, Backup & Installation"
              className="min-h-[40px] px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900/85 hover:bg-white dark:hover:bg-slate-800 border border-slate-200/90 dark:border-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Optionen</span>
            </button>

          {showOptionsMenu && (
            <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-3 z-50 space-y-2">
              <div className="flex items-center justify-between px-1 pb-1 border-b border-slate-100 dark:border-slate-800">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Werkzeuge & Sicherung
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowOptionsMenu(false);
                    setConfirmReset(false);
                  }}
                  aria-label="Menü schließen"
                  className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex flex-col gap-1.5">
                <PWAInstallButton compact={false} />

                <button
                  type="button"
                  onClick={() => {
                    setShowOptionsMenu(false);
                    setWatchNfcFeedback(null);
                    setShowWatchNfcModal(true);
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200 dark:border-indigo-800/80 text-indigo-700 dark:text-indigo-200 text-xs font-medium flex items-center gap-2 cursor-pointer"
                >
                  <Nfc className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>Watch per NFC einrichten</span>
                </button>

                {onRecheckServer && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowOptionsMenu(false);
                      setServerCheckNote(null);
                      setQuickServerInput(
                        getCustomApiBase() ||
                          getActiveRemoteBase() ||
                          REMOTE_LERNOS_URL ||
                          'https://schoolzzhood.netlify.app'
                      );
                      setShowServerUrlModal(true);
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium flex items-center gap-2 cursor-pointer"
                  >
                    <Server className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                    <span>Server-URL einstellen</span>
                  </button>
                )}

                {!isPhoneLayout && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowOptionsMenu(false);
                      onOpenSplitStudy();
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium flex items-center gap-2 cursor-pointer"
                  >
                    <Columns2 className="w-4 h-4" />
                    <span>Split-Screen: Buch + Block</span>
                  </button>
                )}

                {onExportBackup && (
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={async () => {
                      setBackupBusy(true);
                      setBackupFeedback(null);
                      try {
                        await onExportBackup();
                        setBackupFeedback({
                          ok: true,
                          text: 'Lernpaket-Backup heruntergeladen.',
                        });
                        setShowOptionsMenu(false);
                      } catch {
                        setBackupFeedback({
                          ok: false,
                          text: 'Backup konnte nicht erstellt werden.',
                        });
                      } finally {
                        setBackupBusy(false);
                      }
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    <span>Backup sichern</span>
                  </button>
                )}

                {onImportBackup && (
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={() => backupInputRef.current?.click()}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Backup laden</span>
                  </button>
                )}

                {onResetAllStorage &&
                  (confirmReset ? (
                    <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 space-y-2">
                      <div className="text-xs text-rose-700 dark:text-rose-200 font-medium">
                        Wirklich alle lokalen Daten auf 0 setzen?
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isResetting}
                          onClick={async () => {
                            setIsResetting(true);
                            try {
                              await onResetAllStorage();
                            } finally {
                              setIsResetting(false);
                              setConfirmReset(false);
                              setShowOptionsMenu(false);
                            }
                          }}
                          className="flex-1 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {isResetting ? 'Löscht…' : 'Ja, löschen'}
                        </button>
                        <button
                          type="button"
                          disabled={isResetting}
                          onClick={() => setConfirmReset(false)}
                          className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs cursor-pointer"
                        >
                          Nein
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmReset(true)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:text-rose-600 dark:hover:text-rose-400 text-xs font-medium flex items-center gap-2 cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>Auf 0 zurücksetzen</span>
                    </button>
                  ))}
              </div>
            </div>
          )}
          </div>
        </div>
      </div>

      {/* Prominent Google Account & Cloud Sync Bar for Tablet & Handy */}
      <div className="mb-4 sm:mb-5 rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-3.5 sm:px-5 sm:py-3.5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        {cloudUserEmail ? (
          <>
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
              <div className="text-xs text-slate-700 dark:text-slate-200 truncate">
                Google-Konto verbunden: <strong className="text-slate-900 dark:text-white">{cloudUserEmail}</strong>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {!hasGmailToken && onGoogleLogin && (
                <GoogleSignInButton
                  onClick={() => void onGoogleLogin()}
                  loading={isSigningIn}
                  label="Docs & Gmail aktivieren"
                />
              )}
              {onGoogleLogout && (
                <button
                  type="button"
                  onClick={() => void onGoogleLogout()}
                  className="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Abmelden</span>
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Google Cloud, Docs &amp; Gmail
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Melde dich an, um Scans, Stundenplan, Mappen &amp; Hausaufgaben zu sichern.
              </div>
            </div>
            {onGoogleLogin && (
              <GoogleSignInButton
                onClick={() => void onGoogleLogin()}
                loading={isSigningIn}
                label="Mit Google anmelden"
              />
            )}
          </>
        )}
      </div>

      {/* Direct 1-Tap Launcher for all 11 Apps + Watch + Server-URL */}
      <div className="mb-4 sm:mb-5 rounded-2xl bg-white/88 dark:bg-[#0d1017]/90 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-3 sm:p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <span className="text-xs font-semibold text-slate-900 dark:text-white">
            Alle Apps direkt öffnen
          </span>
          {onRecheckServer && (
            <button
              type="button"
              onClick={() => {
                setServerCheckNote(null);
                setQuickServerInput(
                  getCustomApiBase() ||
                    getActiveRemoteBase() ||
                    REMOTE_LERNOS_URL ||
                    'https://schoolzzhood.netlify.app'
                );
                setShowServerUrlModal(true);
              }}
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-cyan-500/15 text-[11px] font-medium text-slate-700 dark:text-cyan-300 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Server className="w-3.5 h-3.5" />
              <span>Server-URL einstellen</span>
            </button>
          )}
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
          {(
            [
              { id: 'fachbuch' as AppId, label: 'Fachbuch', icon: BookOpen, color: 'text-cyan-600 dark:text-cyan-400' },
              { id: 'collegeblock' as AppId, label: 'Collegeblock', icon: PenTool, color: 'text-amber-600 dark:text-amber-400' },
              { id: 'scanner' as AppId, label: 'Scanner', icon: ScanLine, color: 'text-teal-600 dark:text-teal-400' },
              { id: 'ordner' as AppId, label: 'Mein Ordner', icon: Folder, color: 'text-indigo-600 dark:text-indigo-400' },
              { id: 'stundenplan' as AppId, label: 'Stundenplan', icon: CalendarDays, color: 'text-emerald-600 dark:text-emerald-400' },
              { id: 'hausaufgaben' as AppId, label: 'Hausaufgaben', icon: CheckSquare, color: 'text-sky-600 dark:text-sky-400' },
              { id: 'schulkalender' as AppId, label: 'Schulkalender', icon: CalendarCheck, color: 'text-indigo-600 dark:text-indigo-300' },
              { id: 'ki' as AppId, label: 'KI-Assistent', icon: Sparkles, color: 'text-violet-600 dark:text-violet-400' },
              { id: 'gmail' as AppId, label: 'Gmail', icon: Mail, color: 'text-rose-600 dark:text-rose-400' },
              { id: 'gruppenarbeit' as AppId, label: 'Gruppenarbeit', icon: Users, color: 'text-indigo-600 dark:text-indigo-400' },
              { id: 'whatsapp' as AppId, label: 'WhatsApp', icon: MessageCircle, color: 'text-emerald-600 dark:text-emerald-400' },
            ] as const
          ).map((item) => {
            const IconComp = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenApp(item.id)}
                className="min-h-[54px] px-2 py-2 rounded-xl bg-slate-50/90 dark:bg-slate-800/75 hover:bg-cyan-50 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 hover:border-cyan-400/60 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer"
              >
                <IconComp className={`w-4 h-4 ${item.color}`} />
                <span className="text-[11px] font-medium text-slate-800 dark:text-slate-100 truncate max-w-full">
                  {item.label}
                </span>
              </button>
            );
          })}
          {onOpenWatch && (
            <button
              type="button"
              onClick={onOpenWatch}
              className="min-h-[54px] px-2 py-2 rounded-xl bg-slate-50/90 dark:bg-slate-800/75 hover:bg-cyan-50 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 hover:border-cyan-400/60 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer"
            >
              <Watch className="w-4 h-4 text-pink-500 dark:text-pink-400" />
              <span className="text-[11px] font-medium text-slate-800 dark:text-slate-100 truncate max-w-full">
                Watch-App
              </span>
            </button>
          )}
        </div>
      </div>

      {authError && (
        <div className="mb-4 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-3.5 py-3 text-xs text-rose-700 dark:text-rose-200 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <span className="leading-relaxed">{authError}</span>
            {onClearAuthError && (
              <button
                type="button"
                onClick={onClearAuthError}
                aria-label="Hinweis schließen"
                className="p-1 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {isEmbeddedApkHost() && (onSyncChannelChange || onRecheckServer) && (
            <div className="pt-2 border-t border-rose-200/70 dark:border-rose-800/70 space-y-2">
              {onSyncChannelChange && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-rose-800 dark:text-rose-100">
                    Sync-Code:
                  </span>
                  <input
                    type="text"
                    value={quickSyncInput}
                    onChange={(e) => setQuickSyncInput(e.target.value.toUpperCase())}
                    placeholder="PFA-26-27B"
                    className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-slate-700 text-xs font-mono-tabular text-slate-900 dark:text-white w-32"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const cleaned = setSyncChannelCode(quickSyncInput);
                      setQuickSyncInput(cleaned);
                      onSyncChannelChange(cleaned);
                      setServerCheckNote(`Sync-Code ${cleaned} aktiv.`);
                    }}
                    className="h-8 px-2.5 rounded-lg bg-slate-900 dark:bg-cyan-400 text-white dark:text-slate-950 text-[11px] font-semibold cursor-pointer"
                  >
                    Sync setzen
                  </button>
                </div>
              )}

              {onRecheckServer && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="url"
                    value={quickServerInput}
                    onChange={(e) => setQuickServerInput(e.target.value)}
                    placeholder={REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app'}
                    className="flex-1 min-w-[180px] h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-slate-700 text-[11px] font-mono-tabular text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={checkingServer}
                    onClick={async () => {
                      setCheckingServer(true);
                      setServerCheckNote(null);
                      const ok = await onRecheckServer(quickServerInput);
                      setCheckingServer(false);
                      if (ok) {
                        setServerCheckNote('Live-Server verbunden! Tippe jetzt erneut auf „Mit Google anmelden“.');
                      } else {
                        setServerCheckNote(
                          `Server aktuell nicht erreichbar. Prüfe die Server-URL (Standard: ${REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app'}).`
                        );
                      }
                    }}
                    className="h-8 px-2.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {checkingServer ? 'Prüft…' : 'URL testen'}
                  </button>
                </div>
              )}

              {serverCheckNote && (
                <div className="text-[11px] font-medium text-slate-800 dark:text-slate-100">
                  {serverCheckNote}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {showServerUrlModal && onRecheckServer && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-cyan-500/12 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
                  <Server className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    Server-URL einstellen
                  </h3>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular truncate max-w-[240px]">
                    Aktiv: {getCustomApiBase() || getActiveRemoteBase() || REMOTE_LERNOS_URL}
                  </div>
                </div>
              </div>
              <button
                type="button"
                aria-label="Dialog schließen"
                onClick={() => setShowServerUrlModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Lege die Adresse deines $coolZz.HooD Live-Servers fest (Standard:{' '}
              <span className="font-mono-tabular font-medium">
                {REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app'}
              </span>
              ).
            </p>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setQuickServerInput(REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app')
                }
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-cyan-500/15 text-[11px] font-mono-tabular text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                schoolzzhood.netlify.app
              </button>
              <button
                type="button"
                onClick={() => setQuickServerInput(SHARED_LERNOS_URL)}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-cyan-500/15 text-[11px] font-mono-tabular text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Live-Server (AI Studio)
              </button>
            </div>

            <input
              type="url"
              value={quickServerInput}
              onChange={(e) => setQuickServerInput(e.target.value)}
              placeholder={REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app'}
              className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-mono-tabular text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-500"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={checkingServer}
                onClick={async () => {
                  setCheckingServer(true);
                  setServerCheckNote(null);
                  const ok = await onRecheckServer(quickServerInput);
                  setCheckingServer(false);
                  if (ok) {
                    const active = getCustomApiBase() || getActiveRemoteBase() || REMOTE_LERNOS_URL;
                    setServerCheckNote(`Verbunden: ${active}`);
                  } else {
                    setServerCheckNote('Server-URL nicht erreichbar. Prüfe die Adresse.');
                  }
                }}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-slate-900 dark:bg-cyan-400 text-white dark:text-slate-950 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {checkingServer ? 'Prüfe…' : 'Speichern & testen'}
              </button>
              <button
                type="button"
                disabled={checkingServer}
                onClick={async () => {
                  const stdUrl = REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app';
                  setQuickServerInput(stdUrl);
                  setCheckingServer(true);
                  setServerCheckNote(null);
                  const ok = await onRecheckServer('');
                  setCheckingServer(false);
                  setServerCheckNote(
                    ok
                      ? `Standard-Server aktiv: ${getActiveRemoteBase() || stdUrl}`
                      : 'Auf Standard zurückgesetzt.'
                  );
                }}
                className="min-h-[42px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                Standard
              </button>
            </div>

            {serverCheckNote && (
              <div className="rounded-xl px-3 py-2 text-xs bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100">
                {serverCheckNote}
              </div>
            )}
          </div>
        </div>
      )}

      {showWatchNfcModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <Watch className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    Uhr per NFC einrichten
                  </h3>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    Sync-Code: {(syncChannel || getSyncChannelCode()).toUpperCase()}
                  </div>
                </div>
              </div>
              <button
                type="button"
                aria-label="Dialog schließen"
                onClick={() => {
                  watchNfcAbortRef.current?.abort();
                  setWatchNfcBusy(false);
                  setShowWatchNfcModal(false);
                }}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Halte dein Android-Handy per NFC an deine Smartwatch und stimme dort einmalig der Installation zu. Deine Stundenpläne und Aufgaben werden automatisch über deinen Sync-Code verbunden.
            </p>

            {isWebNfcSupported() ? (
              <button
                type="button"
                onClick={async () => {
                  if (watchNfcBusy) {
                    watchNfcAbortRef.current?.abort();
                    setWatchNfcBusy(false);
                    setWatchNfcFeedback(null);
                    return;
                  }
                  const controller = new AbortController();
                  watchNfcAbortRef.current = controller;
                  setWatchNfcBusy(true);
                  setWatchNfcFeedback({
                    ok: true,
                    text: 'Halte dein Handy jetzt 1–2 Sekunden ruhig an die Uhr…',
                  });
                  try {
                    const url = buildWatchAutoInstallUrl(syncChannel || getSyncChannelCode());
                    await writeWatchNfcTag(url, controller.signal);
                    setWatchNfcFeedback({
                      ok: true,
                      text: 'NFC übertragen! Jetzt einmal auf der Uhr zustimmen.',
                    });
                  } catch (err) {
                    setWatchNfcFeedback({
                      ok: false,
                      text:
                        err instanceof Error
                          ? err.message
                          : 'NFC-Übertragung fehlgeschlagen.',
                    });
                  } finally {
                    setWatchNfcBusy(false);
                    watchNfcAbortRef.current = null;
                  }
                }}
                className="w-full min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                {watchNfcBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Warte auf Uhr… (Abbrechen)</span>
                  </>
                ) : (
                  <>
                    <Nfc className="w-4 h-4" />
                    <span>Handy per NFC an Uhr halten</span>
                  </>
                )}
              </button>
            ) : (
              <div className="space-y-2">
                <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                  {isInIframeContext()
                    ? 'NFC funktioniert aus Sicherheitsgründen nur außerhalb des Vorschaufensters. Öffne $coolZz.HooD kurz direkt in Chrome:'
                    : 'Direktes NFC-Schreiben funktioniert in Android Chrome (HTTPS). Tippe auf „In Chrome für NFC öffnen“ oder kopiere den Watch-Link:'}
                </div>
                <a
                  href={getStandaloneNfcUrl('#installation')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center justify-center gap-2"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>In Chrome für NFC öffnen</span>
                </a>
                <WatchQrCodeBox
                  url={buildWatchAutoInstallUrl(syncChannel || getSyncChannelCode())}
                />
              </div>
            )}

            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(
                    buildWatchAutoInstallUrl(syncChannel || getSyncChannelCode())
                  );
                  setWatchLinkCopied(true);
                  window.setTimeout(() => setWatchLinkCopied(false), 2000);
                } catch {
                  // ignore
                }
              }}
              className="w-full min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium flex items-center justify-center gap-2 cursor-pointer"
            >
              {watchLinkCopied ? (
                <>
                  <Check className="w-4 h-4 text-emerald-500" />
                  <span>Watch-Installationslink kopiert</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  <span>Watch-Installationslink kopieren</span>
                </>
              )}
            </button>

            {watchNfcFeedback && (
              <div
                className={`rounded-xl px-3 py-2 text-xs border ${
                  watchNfcFeedback.ok
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200'
                }`}
              >
                {watchNfcFeedback.text}
              </div>
            )}
          </div>
        </div>
      )}

      {backupFeedback && (
        <div
          className={`mb-4 rounded-xl px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 border ${
            backupFeedback.ok
              ? 'bg-emerald-50/95 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50/95 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200'
          }`}
        >
          <span className="flex items-center gap-2">
            {backupFeedback.ok ? (
              <Check className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{backupFeedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setBackupFeedback(null)}
            className="text-xs font-medium underline cursor-pointer shrink-0"
          >
            OK
          </button>
        </div>
      )}

      {/* Core OS Dashboard Grid */}
      <div
        className={
          isPhoneLayout
            ? 'grid grid-cols-1 gap-4'
            : 'grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch'
        }
      >
        {/* WIDGET 1: FACHBUCH ("Letzte Seite als Bild") */}
        <div className="rounded-2xl bg-white/90 dark:bg-[#0d1017]/90 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Fachbuch
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {activeBook
                      ? `${activeBook.title} · Seite ${activeBook.lastPage}/${activeBook.pageCount}`
                      : '0 Bücher · PDF dauerhaft sichern'}
                  </div>
                </div>
              </div>
              {activeBook && (
                <span className="text-xs font-mono-tabular font-semibold text-cyan-600 dark:text-cyan-400 shrink-0">
                  S. {activeBook.lastPage}
                </span>
              )}
            </div>

            {activeBook ? (
              <button
                type="button"
                onClick={() => onOpenApp('fachbuch')}
                className="w-full text-left group mb-4 cursor-pointer"
              >
                <div className="relative aspect-16/10 w-full overflow-hidden rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center">
                  {bookLastPageUrl ? (
                    <img
                      src={bookLastPageUrl}
                      alt={`${activeBook.title} — Seite ${activeBook.lastPage}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                  ) : (
                    <BookOpen className="w-8 h-8 text-slate-400" />
                  )}
                </div>
                <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                  <span>Letzte Seite: {activeBook.lastPage} von {activeBook.pageCount}</span>
                  <span>
                    {Math.round(
                      (activeBook.lastPage / Math.max(1, activeBook.pageCount)) * 100
                    )}%
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full mt-1.5 overflow-hidden">
                  <div
                    className="h-full bg-cyan-500 rounded-full transition-all"
                    style={{
                      width: `${Math.round(
                        (activeBook.lastPage / Math.max(1, activeBook.pageCount)) * 100
                      )}%`,
                    }}
                  />
                </div>
              </button>
            ) : (
              <div className="aspect-16/10 w-full rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center p-5 text-center mb-4">
                <FileUp className="w-7 h-7 text-cyan-600 dark:text-cyan-400 mb-2" />
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-w-xs">
                  Lade dein Fachbuch einmalig als PDF hoch. Die zuletzt gelesene Seite erscheint hier direkt als großes Vorschaubild.
                </p>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onOpenApp('fachbuch')}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>{activeBook ? 'Weiterlesen' : 'PDF hochladen & öffnen'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* WIDGET 2: COLLEGEBLOCK ("Letzte Seite als Bild") */}
        <div className="rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <PenTool className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Collegeblock
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {activeNotebook?.name || 'Liniert'} · {latestNotebookPage ? `Seite ${latestNotebookPage.pageNumber}` : 'Neue Seite'}
                  </div>
                </div>
              </div>
              <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400 capitalize shrink-0">
                {latestNotebookPage?.paperType || 'liniert'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => onOpenApp('collegeblock')}
              className="w-full text-left group mb-4 cursor-pointer"
            >
              <div className="relative aspect-16/10 w-full overflow-hidden rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center">
                {notebookPreviewImageUrl ? (
                  <img
                    src={notebookPreviewImageUrl}
                    alt={latestNotebookPage?.title || 'Letzte Collegeblock-Seite'}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain transition-transform duration-300 group-hover:scale-[1.02]"
                  />
                ) : (
                  <PenTool className="w-8 h-8 text-slate-400" />
                )}
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                <span className="font-medium truncate">
                  {latestNotebookPage?.title || 'Linierte Mitschrift'}
                </span>
                <span className="text-slate-500 dark:text-slate-400 font-mono-tabular shrink-0">
                  {Array.isArray(latestNotebookPage?.strokes) && latestNotebookPage.strokes.length > 0
                    ? `${latestNotebookPage.strokes.length} Stiftzüge`
                    : 'Bereit für Stift'}
                </span>
              </div>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onOpenApp('collegeblock')}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>Schreiben & Zeichnen</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* WIDGET 3: STUNDENPLAN ("Zeitleiste die Abläuft") */}
        <div className="rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <CalendarDays className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Stundenplan · Zeitleiste
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {todayLabel} · {liveSchedule.todayEntries.length} Stunden
                  </div>
                </div>
              </div>
              <span className="text-xs font-mono-tabular font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                {safeFormatDateDe(liveNow, true)}
              </span>
            </div>

            {!timelineState ? (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400 text-center mb-4">
                Keine Stunden eingetragen.
              </div>
            ) : (
              <div className="space-y-3 mb-4">
                {/* Live Running Status Header */}
                {liveSchedule.currentLesson ? (
                  <div className="p-3 rounded-xl bg-sky-50/85 dark:bg-sky-950/35 border border-sky-200/90 dark:border-sky-800/70">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-700 dark:text-cyan-300 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-emerald-500/30" />
                          <span>Läuft gerade</span>
                        </div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate mt-0.5">
                          {liveSchedule.currentLesson.ce
                            ? `${liveSchedule.currentLesson.ce} · ${liveSchedule.currentLesson.subject}`
                            : liveSchedule.currentLesson.subject}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular mt-0.5">
                          {liveSchedule.currentLesson.startTime}–{liveSchedule.currentLesson.endTime} · -{formatCountdown(timelineState.currentRemainingSec)}
                        </div>
                      </div>
                      <ProgressRingSvg
                        progress={timelineState.currentProgressPct}
                        size={52}
                        strokeWidth={4.5}
                        color="#06b6d4"
                      >
                        <span className="text-[11px] font-mono-tabular font-bold text-sky-700 dark:text-cyan-300">
                          {Math.round(timelineState.currentProgressPct)}%
                        </span>
                      </ProgressRingSvg>
                    </div>
                    <div className="w-full h-2 rounded-full bg-sky-200/70 dark:bg-slate-800 mt-2.5 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-cyan-500 to-sky-500 rounded-full transition-all duration-1000"
                        style={{ width: `${timelineState.currentProgressPct}%` }}
                      />
                    </div>
                  </div>
                ) : liveSchedule.nextLesson && !liveSchedule.isWeekend ? (
                  <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/60 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>Nächste Stunde</span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate mt-0.5">
                        {liveSchedule.nextLesson.ce
                          ? `${liveSchedule.nextLesson.ce} · ${liveSchedule.nextLesson.subject}`
                          : liveSchedule.nextLesson.subject}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-mono-tabular font-bold text-amber-700 dark:text-amber-300">
                        in {formatCountdown(timelineState.nextStartsInSec)}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                        ab {liveSchedule.nextLesson.startTime}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {liveSchedule.isWeekend
                        ? 'Wochenende · Vorschau auf Montag'
                        : 'Schultag beendet'}
                    </span>
                    <span className="font-mono-tabular text-slate-500 dark:text-slate-400">
                      {timelineState.entries[0]?.startTime}–
                      {timelineState.entries[timelineState.entries.length - 1]?.endTime}
                    </span>
                  </div>
                )}

                {/* Horizontal Day Timeline Bar */}
                <div>
                  <div className="relative h-3.5 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 overflow-hidden">
                    {timelineState.entries.map((entry) => {
                      const s = hhmmToSeconds(entry.startTime);
                      const e = Math.max(s + 60, hhmmToSeconds(entry.endTime));
                      const leftPct =
                        ((s - timelineState.dayStartSec) / timelineState.totalDaySpan) * 100;
                      const widthPct = ((e - s) / timelineState.totalDaySpan) * 100;
                      const isDone = !liveSchedule.isWeekend && timelineState.nowSec >= e;
                      return (
                        <div
                          key={entry.id}
                          title={`${entry.subject} (${entry.startTime}–${entry.endTime})`}
                          className="absolute top-0 bottom-0"
                          style={{
                            left: `${Math.max(0, leftPct)}%`,
                            width: `${Math.max(2, widthPct)}%`,
                            backgroundColor: entry.color,
                            opacity: isDone ? 0.35 : 0.9,
                          }}
                        />
                      );
                    })}
                    {!liveSchedule.isWeekend &&
                      timelineState.nowSec >= timelineState.dayStartSec &&
                      timelineState.nowSec <= timelineState.dayEndSec && (
                        <div
                          className="absolute top-0 bottom-0 w-0.5 bg-slate-950 dark:bg-white shadow-[0_0_6px_rgba(15,23,42,0.6)] z-10"
                          style={{ left: `${timelineState.dayProgressPct}%` }}
                        />
                      )}
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] font-mono-tabular text-slate-400 dark:text-slate-500">
                    <span>{timelineState.entries[0].startTime}</span>
                    <span>
                      {timelineState.entries[timelineState.entries.length - 1].endTime}
                    </span>
                  </div>
                </div>

                {/* Vertical Lesson Steps along Timeline */}
                <div className="space-y-1.5">
                  {timelineState.entries.slice(0, 4).map((entry) => {
                    const s = hhmmToSeconds(entry.startTime);
                    const e = hhmmToSeconds(entry.endTime);
                    const isCurrent = liveSchedule.currentLesson?.id === entry.id;
                    const isPast = !liveSchedule.isWeekend && timelineState.nowSec >= e;
                    const startsInMin = Math.max(1, Math.ceil((s - timelineState.nowSec) / 60));

                    return (
                      <div
                        key={entry.id}
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                          isCurrent
                            ? 'bg-sky-50/90 dark:bg-sky-950/35 text-slate-900 dark:text-white font-semibold'
                            : isPast
                            ? 'text-slate-400 dark:text-slate-500'
                            : 'text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isCurrent ? 'ring-2 ring-cyan-400/50' : ''
                            }`}
                            style={{
                              backgroundColor: entry.color,
                              opacity: isPast ? 0.45 : 1,
                            }}
                          />
                          <span className={`truncate ${isPast ? 'line-through' : ''}`}>
                            {entry.ce ? `${entry.ce} · ${entry.subject}` : entry.subject}
                          </span>
                        </div>
                        <span className="font-mono-tabular shrink-0 text-[11px]">
                          {isCurrent
                            ? `${Math.round(timelineState.currentProgressPct)}%`
                            : isPast
                            ? 'Vorbei'
                            : !liveSchedule.isWeekend && s > timelineState.nowSec && startsInMin <= 180
                            ? `in ${startsInMin} Min`
                            : entry.startTime}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onOpenApp('stundenplan')}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>Stundenplan öffnen</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* WIDGET 4: KI-LERNASSISTENT ("KI für alle möglichen Fragen") */}
        <div className="rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-violet-500/12 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    KI-Assistent
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    Für alle Fragen · Fach, Pflege, Schule & Aufgaben
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenApp('ki')}
                title="KI-Assistent im Vollbild öffnen"
                aria-label="KI-Assistent vergrößern"
                className="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center justify-center cursor-pointer shrink-0"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>

            {/* Compact Chat Output / Starter Prompts */}
            <div
              ref={aiListRef}
              className="h-44 overflow-y-auto os-scroll rounded-xl bg-slate-50/90 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 p-3 space-y-2 mb-3"
            >
              {aiMessages.length === 0 ? (
                <div className="space-y-2.5">
                  {!failedFeatureImgs[KI_TUTOR_IMG] && (
                    <div className="relative h-20 w-full overflow-hidden rounded-lg border border-slate-200/70 dark:border-slate-700/70 bg-slate-900">
                      <img
                        src={KI_TUTOR_IMG}
                        alt="KI-Lernassistent mit Erklärungen"
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedFeatureImgs((prev) => ({ ...prev, [KI_TUTOR_IMG]: true }))
                        }
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-r from-slate-950/75 via-slate-950/35 to-transparent flex items-end p-2.5">
                        <span className="text-[11px] font-medium text-white">
                          Erklärungen zu jedem Fach & Plan
                        </span>
                      </div>
                    </div>
                  )}
                  <div className="flex flex-col gap-1.5">
                    {aiQuickPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void handleSendAiQuestion(prompt)}
                        className="text-left px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-violet-400 text-xs text-slate-700 dark:text-slate-200 truncate cursor-pointer transition-colors"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                aiMessages.slice(-6).map((m) => (
                  <div
                    key={m.id}
                    className={`coolzz-enter flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[90%] rounded-xl px-3 py-1.5 text-xs leading-relaxed whitespace-pre-wrap select-text ${
                        m.role === 'user'
                          ? 'bg-slate-900 dark:bg-violet-600 text-white'
                          : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700'
                      }`}
                    >
                      {m.text}
                    </div>
                  </div>
                ))
              )}

              {aiLoading && (
                <div className="coolzz-enter flex items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
                  <ThinkingWaveSvg />
                  <span>Antwort wird erstellt…</span>
                </div>
              )}

              {aiError && (
                <div className="text-xs text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{aiError}</span>
                </div>
              )}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendAiQuestion(aiInput);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={aiInput}
              onChange={(e) => setAiInput(e.target.value)}
              placeholder="Frage an die KI eingeben…"
              className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500"
            />
            <button
              type="submit"
              disabled={aiLoading || !aiInput.trim()}
              aria-label="Frage absenden"
              className="min-h-[44px] px-4 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Fragen</span>
            </button>
          </form>

          {onOpenSpicker && (
            <button
              type="button"
              onClick={onOpenSpicker}
              className="mt-2.5 w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Watch className="w-4 h-4 shrink-0" />
                <span className="truncate">Spicker hinzufügen (KI → Smartwatch)</span>
              </span>
              <span className="font-mono-tabular text-[11px] shrink-0">
                {spickersCount} auf Uhr
              </span>
            </button>
          )}
        </div>

        {/* WIDGET 5: HAUSAUFGABEN ("+ Hausaufgaben") */}
        <div className="rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                  <CheckSquare className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Hausaufgaben
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    {openHomeworks.length} offen · {homeworks.length - openHomeworks.length} erledigt
                  </div>
                </div>
              </div>
            </div>

            {/* Inline Quick-Add */}
            <form onSubmit={handleQuickAddHomework} className="flex items-center gap-2 mb-3">
              <input
                type="text"
                value={quickHwTitle}
                onChange={(e) => setQuickHwTitle(e.target.value)}
                placeholder="Schnell hinzufügen (z. B. S. 42 lesen)…"
                className="flex-1 h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <button
                type="submit"
                disabled={!quickHwTitle.trim() || quickHwSaving}
                aria-label="Hausaufgabe schnell hinzufügen"
                className="h-9 px-3 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </form>

            <div className="space-y-2 mb-4">
              {openHomeworks.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400 text-center">
                  {homeworks.length === 0
                    ? 'Noch keine Hausaufgaben offen.'
                    : 'Alle Hausaufgaben erledigt.'}
                </div>
              ) : (
                openHomeworks.slice(0, 3).map((hw) => {
                  const due = formatDueDateLabel(hw.dueDate, liveNow);
                  return (
                    <div
                      key={hw.id}
                      className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl border border-slate-200/70 dark:border-slate-700/60 bg-slate-50 dark:bg-slate-800/60 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => void handleToggleHomework(hw)}
                        aria-label={`${hw.title} abhaken`}
                        className="w-5 h-5 rounded-md border-2 border-slate-300 dark:border-slate-600 hover:border-sky-600 bg-white dark:bg-slate-900 flex items-center justify-center shrink-0 cursor-pointer"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {hw.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {hw.ce ? `${hw.ce} · ${hw.subject}` : hw.subject}
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-mono-tabular shrink-0 ${
                          due.urgency === 'overdue'
                            ? 'text-rose-600 dark:text-rose-400 font-semibold'
                            : due.urgency === 'today'
                            ? 'text-amber-600 dark:text-amber-400 font-semibold'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {due.urgency === 'today'
                          ? 'Heute'
                          : due.urgency === 'soon'
                          ? 'Morgen'
                          : formatShortDueDate(hw.dueDate)}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenApp('hausaufgaben')}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>Alle Hausaufgaben verwalten</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* WIDGET 5B: SCHULKALENDER (Hausaufgaben, Referate & Klausuren) */}
        <div className="coolzz-card-hover rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <CalendarCheck className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Schulkalender
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Hausaufgaben · Referate · Klausuren
                  </div>
                </div>
              </div>
            </div>

            {(() => {
              const haCount = openHomeworks.filter(
                (h) => getCalendarEntryType(h) === 'hausaufgabe'
              ).length;
              const refCount = openHomeworks.filter(
                (h) => getCalendarEntryType(h) === 'referat'
              ).length;
              const klCount = openHomeworks.filter(
                (h) => getCalendarEntryType(h) === 'klausur'
              ).length;

              return (
                <>
                  <div className="grid grid-cols-3 gap-1.5 mb-3">
                    <div className="px-2.5 py-2 rounded-xl bg-sky-50/80 dark:bg-sky-950/30 border border-sky-200/70 dark:border-sky-800/50 text-center">
                      <div className="text-sm font-bold font-mono-tabular text-sky-700 dark:text-sky-300">
                        {haCount}
                      </div>
                      <div className="text-[10px] font-medium text-sky-700/80 dark:text-sky-300/80">
                        Aufgaben
                      </div>
                    </div>
                    <div className="px-2.5 py-2 rounded-xl bg-indigo-50/80 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-800/50 text-center">
                      <div className="text-sm font-bold font-mono-tabular text-indigo-700 dark:text-indigo-300">
                        {refCount}
                      </div>
                      <div className="text-[10px] font-medium text-indigo-700/80 dark:text-indigo-300/80">
                        Referate
                      </div>
                    </div>
                    <div className="px-2.5 py-2 rounded-xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200/70 dark:border-rose-800/50 text-center">
                      <div className="text-sm font-bold font-mono-tabular text-rose-700 dark:text-rose-300">
                        {klCount}
                      </div>
                      <div className="text-[10px] font-medium text-rose-700/80 dark:text-rose-300/80">
                        Klausuren
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 mb-4">
                    {openHomeworks.length === 0 ? (
                      <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400 text-center">
                        Noch keine Termine eingetragen — scanne Hausaufgaben oder lege Referate & Klausuren an.
                      </div>
                    ) : (
                      openHomeworks.slice(0, 3).map((hw) => {
                        const type = getCalendarEntryType(hw);
                        const meta = getEntryTypeMeta(type);
                        return (
                          <button
                            key={hw.id}
                            type="button"
                            onClick={() => onOpenApp('schulkalender')}
                            className="w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200/70 dark:border-slate-700/60 bg-slate-50 dark:bg-slate-800/60 hover:border-indigo-400 text-xs cursor-pointer transition-colors"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 mb-0.5">
                                <span
                                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold ${meta.badgeClass}`}
                                >
                                  {meta.label}
                                </span>
                                <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {hw.subject}
                                </span>
                              </div>
                              <div className="font-semibold text-slate-900 dark:text-white truncate">
                                {hw.title}
                              </div>
                            </div>
                            <div className="text-right font-mono-tabular text-[11px] text-slate-600 dark:text-slate-300 shrink-0">
                              <div>{formatShortDueDate(hw.dueDate)}</div>
                              {hw.dueTime && (
                                <div className="text-[10px] text-slate-400">{hw.dueTime}</div>
                              )}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </>
              );
            })()}
          </div>

          <button
            type="button"
            onClick={() => onOpenApp('schulkalender')}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>Schulkalender öffnen</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* WIDGET 6: MEIN ORDNER (CE-Mappen) */}
        <div className="rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <Folder className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Mein Ordner
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {mappen.length} {mappen.length === 1 ? 'CE-Mappe' : 'CE-Mappen'}
                    {missingMappen.length > 0 && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span className="text-sky-600 dark:text-sky-400 font-medium">
                          {missingMappen.length} Stundenplan-Vorschlag
                          {missingMappen.length > 1 ? 'e' : ''}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-2 mb-4">
              {missingMappen.length > 0 && (
                <div className="px-3 py-2 rounded-xl bg-sky-50/90 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/80 text-xs text-sky-900 dark:text-sky-100">
                  Neues Fach im Stundenplan: <strong>{missingMappen[0].subject}</strong> (
                  {missingMappen[0].teacher}) — Mappe anlegen?
                </div>
              )}

              {mappen.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400 text-center">
                  Mappen im Format „CE - Lehrer“ anlegen.
                </div>
              ) : (
                mappen.slice(0, 3).map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200/70 dark:border-slate-700/60 bg-slate-50 dark:bg-slate-800/60 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-sm shrink-0"
                        style={{ backgroundColor: m.color }}
                      />
                      <span className="font-semibold text-slate-900 dark:text-white truncate">
                        {formatMappeTitle(m.ce, m.teacher)}
                      </span>
                    </div>
                    <span className="text-slate-500 dark:text-slate-400 font-mono-tabular shrink-0">
                      {Array.isArray(m.notes) ? m.notes.length : 0} Eintr.
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenApp('ordner')}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>Mein Ordner öffnen</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* WIDGET 7: ARBEITSBLATT SCANNEN & GOOGLE DOCS LIVE-SPIEGEL */}
        <div
          className={`rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 shadow-sm ${
            isPhoneLayout ? '' : 'md:col-span-2'
          }`}
        >
          <div
            className={
              isPhoneLayout
                ? 'flex flex-col gap-4'
                : 'grid grid-cols-1 md:grid-cols-12 gap-5 items-center'
            }
          >
            <div className={isPhoneLayout ? '' : 'md:col-span-5'}>
              <div className="relative aspect-16/10 w-full overflow-hidden rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-800">
                {!heroImgFailed ? (
                  <img
                    src={SCANNER_HERO_IMG}
                    alt="Arbeitsblatt scannen und auf Tablet als Google Docs bearbeiten"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-400">
                    <Camera className="w-8 h-8" />
                    <span className="text-xs">Arbeitsblatt-Scanner</span>
                  </div>
                )}
              </div>
            </div>

            <div className={isPhoneLayout ? 'space-y-3' : 'md:col-span-7 flex flex-col justify-between gap-4'}>
              <div>
                <div className="flex items-center gap-2.5 mb-2.5">
                  <div className="w-9 h-9 rounded-xl bg-teal-500/12 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                    <ScanLine className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                      Arbeitsblatt & Hausaufgaben scannen
                    </h2>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {scannedDocs.length > 0
                        ? `${scannedDocs.length} ${scannedDocs.length === 1 ? 'Dokument' : 'Dokumente'} · KI-.DOC, Bild & Live-Spiegel`
                        : '0 Dokumente · Foto → KI-.DOC & Bild → Tablet & Schulkalender'}
                    </div>
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Scanne ein Arbeitsblatt oder deine Hausaufgaben: Die KI erstellt bei Hausaufgaben automatisch das fertige Word-Dokument (.doc), zeigt es direkt als Bild in der App an, überträgt alles live aufs Tablet und trägt es in deinen Schulkalender ein.
                </p>

                <div className="mt-3 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        liveSyncState === 'connected'
                          ? 'bg-emerald-500'
                          : liveSyncState === 'local'
                          ? 'bg-sky-500'
                          : liveSyncState === 'reconnecting'
                          ? 'bg-amber-500'
                          : 'bg-rose-500'
                      }`}
                    />
                    <span className="font-mono-tabular text-slate-700 dark:text-slate-200 truncate">
                      {cloudUserEmail
                        ? `Firebase Cloud: ${cloudUserEmail}`
                        : `Live-Kanal: ${syncChannel || 'PFA-26-27B'}`}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {pairedDeviceLabel
                      ? `Gekoppelt: ${pairedDeviceLabel}`
                      : liveSyncState === 'connected'
                      ? 'Cloud & Live bereit'
                      : liveSyncState === 'local'
                      ? 'Lokal bereit'
                      : liveSyncState === 'unreachable'
                      ? 'Server nicht erreichbar'
                      : liveSyncState === 'offline'
                      ? 'Offline'
                      : 'Verbinde…'}
                  </span>
                </div>

                {latestScan && (
                  <div className="mt-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-900 dark:text-white truncate">
                      Zuletzt: {latestScan.title}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 shrink-0">
                      {latestScan.googleDocUrl ? 'Google Docs verknüpft' : latestScan.subject}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onOpenApp('scanner')}
                  className="flex-1 min-w-[180px] min-h-[44px] px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  <span>Arbeitsblatt scannen & öffnen</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                {!cloudUserEmail && (
                  <button
                    type="button"
                    onClick={() => {
                      if (onGoogleLogin) void onGoogleLogin();
                      else onOpenApp('scanner');
                    }}
                    className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-medium cursor-pointer shrink-0"
                  >
                    Mit Google anmelden
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* WIDGET 8: GMAIL (Lehrer-Mails & Aufgaben senden) */}
        <div className="coolzz-card-hover rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-rose-500/12 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                  <Mail className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Gmail
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {hasGmailToken && cloudUserEmail
                      ? `Verbunden · ${cloudUserEmail}`
                      : 'Lehrer-Mails lesen & Aufgaben senden'}
                  </div>
                </div>
              </div>
            </div>

            {!failedFeatureImgs[GMAIL_IMG] && (
              <button
                type="button"
                onClick={() => onOpenApp('gmail')}
                className="w-full text-left group mb-3 cursor-pointer"
              >
                <div className="relative h-28 w-full overflow-hidden rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-900">
                  <img
                    src={GMAIL_IMG}
                    alt="Lehrer-Mails empfangen und Aufgaben abgeben"
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedFeatureImgs((prev) => ({ ...prev, [GMAIL_IMG]: true }))
                    }
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-transparent to-transparent pointer-events-none" />
                </div>
              </button>
            )}

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 text-xs text-slate-600 dark:text-slate-300 leading-relaxed mb-4">
              Empfange Nachrichten direkt von Lehrkräften und verschicke ausgefüllte Arbeitsblätter, Notizen oder PowerPoints direkt per E-Mail.
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenApp('gmail')}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>{hasGmailToken ? 'Posteingang öffnen' : 'Gmail verbinden & öffnen'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* WIDGET 9: GRUPPENARBEIT (KI PowerPoint & Farb-Aufteilung) */}
        <div className="coolzz-card-hover rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <Users className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Gruppenarbeit
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    {groupPresentations.length}{' '}
                    {groupPresentations.length === 1 ? 'PowerPoint' : 'PowerPoints'} ·
                    Farblich aufgeteilt
                  </div>
                </div>
              </div>
            </div>

            {groupPresentations.length === 0 ? (
              <div className="space-y-2.5 mb-4">
                {!failedFeatureImgs[GRUPPENARBEIT_IMG] && (
                  <button
                    type="button"
                    onClick={() => onOpenApp('gruppenarbeit')}
                    className="w-full text-left group cursor-pointer"
                  >
                    <div className="relative h-28 w-full overflow-hidden rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-900">
                      <img
                        src={GRUPPENARBEIT_IMG}
                        alt="KI PowerPoint farblich für Gruppenarbeit aufgeteilt"
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedFeatureImgs((prev) => ({
                            ...prev,
                            [GRUPPENARBEIT_IMG]: true,
                          }))
                        }
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-transparent to-transparent pointer-events-none" />
                    </div>
                  </button>
                )}
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Gib ein Themenfeld ein oder scanne Material — die KI erstellt eine komplette PowerPoint-Präsentation, teilt sie farbig auf eure Gruppengröße auf und schreibt Beispieltexte zum Vorlesen dazu.
                </div>
              </div>
            ) : (
              <div className="space-y-2 mb-4">
                {groupPresentations.slice(0, 2).map((gp) => (
                  <button
                    key={gp.id}
                    type="button"
                    onClick={() => onOpenApp('gruppenarbeit')}
                    className="w-full text-left flex flex-col gap-2 px-3 py-2.5 rounded-xl border border-slate-200/70 dark:border-slate-700/60 bg-slate-50 dark:bg-slate-800/60 hover:border-indigo-400 text-xs cursor-pointer transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white truncate">
                        {gp.title}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </div>
                    <div className="flex h-1.5 w-full rounded-full overflow-hidden gap-0.5 bg-slate-200 dark:bg-slate-700">
                      {(Array.isArray(gp.members) ? gp.members : []).map((m) => (
                        <span
                          key={m.id}
                          title={m.name}
                          className="h-full flex-1"
                          style={{ backgroundColor: m.color }}
                        />
                      ))}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                      {Array.isArray(gp.members) ? gp.members.length : 0} Personen ·{' '}
                      {Array.isArray(gp.slides) ? gp.slides.length : 0} Folien
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onOpenApp('gruppenarbeit')}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>PowerPoint für Gruppe erstellen</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* WIDGET 10: WHATSAPP (Ausgewählte Chats · Benachrichtigungstöne deaktiviert) */}
        <div className="coolzz-card-hover rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <SilentWavesSvg />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    WhatsApp
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <VolumeX className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="truncate">Benachrichtigungstöne deaktiviert</span>
                  </div>
                </div>
              </div>
              {(() => {
                const selectedUnread = whatsappChats
                  .filter((c) => c.selected)
                  .reduce((sum, c) => sum + (c.unreadCount || 0), 0);
                return selectedUnread > 0 ? (
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold font-mono-tabular shrink-0">
                    {selectedUnread} neu
                  </span>
                ) : null;
              })()}
            </div>

            {(() => {
              const selectedList = whatsappChats.filter((c) => c.selected);
              if (selectedList.length === 0) {
                return (
                  <div className="space-y-2.5 mb-4">
                    {!failedFeatureImgs[WHATSAPP_IMG] && (
                      <button
                        type="button"
                        onClick={() => onOpenApp('whatsapp')}
                        className="w-full text-left group cursor-pointer"
                      >
                        <div className="relative h-28 w-full overflow-hidden rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-900">
                          <img
                            src={WHATSAPP_IMG}
                            alt="WhatsApp lautlos per QR-Code verknüpfen"
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedFeatureImgs((prev) => ({
                                ...prev,
                                [WHATSAPP_IMG]: true,
                              }))
                            }
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-transparent to-transparent pointer-events-none" />
                        </div>
                      </button>
                    )}
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      Lies, öffne und beantworte gezielt nur deine ausgewählten Schul- und Gruppenchats — komplett lautlos ohne Benachrichtigungstöne.
                    </div>
                  </div>
                );
              }
              return (
                <div className="space-y-2 mb-4">
                  {selectedList.slice(0, 2).map((chat) => (
                    <button
                      key={chat.id}
                      type="button"
                      onClick={() => onOpenApp('whatsapp')}
                      className="w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200/70 dark:border-slate-700/60 bg-slate-50 dark:bg-slate-800/60 hover:border-emerald-400 text-xs cursor-pointer transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {chat.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {(() => {
                            const msgs = Array.isArray(chat.messages) ? chat.messages : [];
                            return msgs[msgs.length - 1]?.text || `${msgs.length} Nachrichten`;
                          })()}
                        </div>
                      </div>
                      {chat.unreadCount > 0 ? (
                        <span className="px-1.5 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-mono-tabular shrink-0">
                          {chat.unreadCount}
                        </span>
                      ) : (
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                    </button>
                  ))}
                </div>
              );
            })()}
          </div>

          <button
            type="button"
            onClick={() => onOpenApp('whatsapp')}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>Ausgewählte Chats öffnen</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
