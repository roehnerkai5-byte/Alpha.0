import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  CheckSquare,
  Columns2,
  Folder,
  Home,
  LogOut,
  Mail,
  MessageCircle,
  Monitor,
  Moon,
  PenTool,
  ScanLine,
  Server,
  Smartphone,
  Sparkles,
  Sun,
  Tablet,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ArbeitsblattScannerApp,
  type LiveSyncConnectionState,
} from '../apps/ArbeitsblattScannerApp';
import { CollegeblockApp } from '../apps/CollegeblockApp';
import { FachbuchApp } from '../apps/FachbuchApp';
import { GmailApp } from '../apps/GmailApp';
import { GruppenarbeitApp } from '../apps/GruppenarbeitApp';
import { HausaufgabenApp, addDaysIsoDate } from '../apps/HausaufgabenApp';
import { KiTutorApp } from '../apps/KiTutorApp';
import { MeinOrdnerApp } from '../apps/MeinOrdnerApp';
import { SchulkalenderApp } from '../apps/SchulkalenderApp';
import { SpickerDesignerModal } from '../apps/SpickerDesignerModal';
import { StundenplanApp } from '../apps/StundenplanApp';
import { LernOsWatchApp } from '../apps/LernOsWatchApp';
import { WhatsAppApp } from '../apps/WhatsAppApp';
import { HomeWidgets } from './HomeWidgets';
import { OsWindow } from './OsWindow';
import { LernOsLogo } from '../netffly/LernOsLogo';
import { useOnlineStatus } from '../../hooks/usePWAInstall';
import {
  buildChromeAuthUrl,
  getActiveRemoteBase,
  getApiTransport,
  getApiUrl,
  getCustomApiBase,
  isApiReachable,
  isEmbeddedApkHost,
  normalizeServerUrl,
  openExternalChromeUrl,
  probeActiveApiBase,
  REMOTE_LERNOS_URL,
  resolveExternalAppOrigin,
  SHARED_LERNOS_URL,
  setCustomApiBase,
  verifyExternalOriginReachable,
  verifyServerHealth,
} from '../../lib/apiBase';
import {
  renderHomeworkDocPreviewDataUrl,
  triggerBlobDownload,
} from '../../lib/docExport';
import {
  deleteHomeworkInCloud,
  deleteMappeInCloud,
  subscribeCloudHomeworks,
  subscribeCloudMappen,
  subscribeCloudScannedDocs,
  subscribeCloudSchedule,
  syncScheduleToCloud,
  upsertHomeworkToCloud,
  upsertMappeToCloud,
  upsertScannedDocToCloud,
  upsertUserProfile,
} from '../../lib/cloudSync';
import {
  type CloudUser,
  isFirebaseConfigured,
  testConnection,
} from '../../lib/firebase';
import {
  clearAccessToken,
  formatGoogleAuthError,
  googleSignIn,
  initAuth,
  logout,
} from '../../lib/googleAuth';
import { getLiveScheduleStatus } from '../../lib/scheduleUtils';
import {
  fetchSupabaseLiveSnapshot,
  isSupabaseConfigured,
  publishLiveDocToSupabase,
  publishLiveHomeworksToSupabase,
  publishLiveSpickersToSupabase,
  publishLiveTimetableToSupabase,
  subscribeSupabaseLiveChannel,
} from '../../lib/supabaseSync';
import {
  fetchWhatsAppIncoming,
  normalizeWhatsAppPhone,
  type IncomingWhatsAppEvent,
} from '../../lib/whatsappClient';
import {
  deleteScannedDoc,
  ensureCleanZeroStateMigration,
  exportLernPaketBackup,
  getAllBooks,
  getAllGroupPresentations,
  getAllHomeworks,
  getAllMappen,
  getAllNotebookPages,
  getAllNotebooks,
  getAllScannedDocs,
  getAllSpickerCards,
  getAllWhatsAppChats,
  getSyncChannelCode,
  getTimetable,
  importLernPaketBackup,
  loadOsSettings,
  replaceSpickerCards,
  replaceTimetableEntries,
  resetAllLernOsStorage,
  saveHomework,
  saveMappe,
  saveOsSettings,
  saveScannedDoc,
  saveWhatsAppChat,
  type BackupImportSummary,
} from '../../lib/storage';
import type {
  AppId,
  BookRecord,
  DeviceMode,
  GmailComposePrefill,
  GroupPresentation,
  HomeworkItem,
  LivePairRequest,
  Notebook,
  NotebookPage,
  OrdnerMappe,
  ScannedDocRecord,
  ScheduleEntry,
  SpickerCard,
  ThemeMode,
  WhatsAppChatThread,
  WhatsAppMessage,
} from '../../types/os';

const LIGHT_WALLPAPER = '/src/assets/images/os_wallpaper_light_1796930751277.jpg';
const DARK_WALLPAPER = '/src/assets/images/os_wallpaper_dark_1796930751911.jpg';
const TIMETABLE_UPDATED_AT_KEY = 'lernos_timetable_updated_at_v1';
const HOMEWORKS_UPDATED_AT_KEY = 'lernos_homeworks_updated_at_v1';
const SPICKERS_UPDATED_AT_KEY = 'lernos_spickers_updated_at_v1';
const CURRENT_APP_VERSION = '2.0.0-alpha';

interface LernOsWorkspaceProps {
  initialMode?: 'scanner' | 'watch' | 'tablet' | 'smartphone' | 'auto';
  initialApp?: AppId;
  onExitToPortal?: () => void;
}

export const LernOsWorkspace: React.FC<LernOsWorkspaceProps> = ({
  initialMode = 'auto',
  initialApp,
  onExitToPortal,
}) => {
  const initialSettings = useMemo(() => loadOsSettings(), []);

  const [theme, setTheme] = useState<ThemeMode>(initialSettings.theme);
  const [deviceMode, setDeviceMode] = useState<DeviceMode>(() => {
    if (initialMode === 'tablet') return 'tablet';
    if (initialMode === 'smartphone' || initialMode === 'scanner' || initialMode === 'watch') {
      return 'smartphone';
    }
    return initialSettings.deviceMode;
  });
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );

  const [dedicatedWatchMode, setDedicatedWatchMode] = useState<boolean>(
    initialMode === 'watch'
  );
  const [dedicatedMobileMode, setDedicatedMobileMode] = useState<boolean>(
    initialMode === 'scanner' && !initialApp
  );
  const [activeApp, setActiveApp] = useState<AppId | null>(
    initialApp ?? (initialMode === 'scanner' ? 'scanner' : null)
  );
  const [splitMode, setSplitMode] = useState<boolean>(false);
  const [showHeaderServerModal, setShowHeaderServerModal] = useState<boolean>(false);
  const [headerServerInput, setHeaderServerInput] = useState<string>(
    () => getCustomApiBase() || REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app'
  );
  const [headerServerChecking, setHeaderServerChecking] = useState<boolean>(false);
  const [headerServerNote, setHeaderServerNote] = useState<string | null>(null);

  const [books, setBooks] = useState<BookRecord[]>([]);
  const [activeBookId, setActiveBookId] = useState<string | null>(initialSettings.activeBookId);
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [activeNotebookId, setActiveNotebookId] = useState<string | null>(
    initialSettings.activeNotebookId
  );
  const [latestPages, setLatestPages] = useState<NotebookPage[]>([]);
  const [scheduleEntries, setScheduleEntries] = useState<ScheduleEntry[]>([]);
  const [mappen, setMappen] = useState<OrdnerMappe[]>([]);
  const [scannedDocs, setScannedDocs] = useState<ScannedDocRecord[]>([]);
  const [homeworks, setHomeworks] = useState<HomeworkItem[]>([]);
  const [spickers, setSpickers] = useState<SpickerCard[]>([]);
  const [groupPresentations, setGroupPresentations] = useState<GroupPresentation[]>([]);
  const [whatsappChats, setWhatsappChats] = useState<WhatsAppChatThread[]>([]);
  const [gmailComposePrefill, setGmailComposePrefill] =
    useState<GmailComposePrefill | null>(null);
  const [gruppenarbeitDraft, setGruppenarbeitDraft] = useState<{
    topic: string;
    description: string;
  } | null>(null);
  const [showSpickerModal, setShowSpickerModal] = useState<boolean>(false);
  const [aiPrefillQuestion, setAiPrefillQuestion] = useState<string | null>(null);
  const [activeScanDocId, setActiveScanDocId] = useState<string | null>(null);
  const [activePresentationId, setActivePresentationId] = useState<string | null>(null);
  const [syncChannel, setSyncChannel] = useState<string>(() => getSyncChannelCode());
  const [liveIncomingBanner, setLiveIncomingBanner] = useState<ScannedDocRecord | null>(null);
  const [pairRequests, setPairRequests] = useState<LivePairRequest[]>([]);
  const [pairedDeviceLabel, setPairedDeviceLabel] = useState<string | null>(() => {
    try {
      return localStorage.getItem(`lernos_paired_device_${getSyncChannelCode().toLowerCase()}`);
    } catch {
      return null;
    }
  });
  const [updateNotice, setUpdateNotice] = useState<{
    latestVersion: string;
    downloadUrl: string;
  } | null>(null);

  const [apiBaseReady, setApiBaseReady] = useState<boolean>(false);
  const [firebaseReady, setFirebaseReady] = useState<boolean>(() => isFirebaseConfigured());
  const [apiProbeVersion, setApiProbeVersion] = useState<number>(0);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [googleUser, setGoogleUser] = useState<CloudUser | null>(null);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authPromptFromUrl, setAuthPromptFromUrl] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('auth') === 'google';
  });

  const [now, setNow] = useState<Date>(() => new Date());
  const isOnline = useOnlineStatus();
  const [liveSyncState, setLiveSyncState] = useState<LiveSyncConnectionState>(() =>
    typeof navigator !== 'undefined' && navigator.onLine ? 'local' : 'offline'
  );

  const cloudPushedDocsUidRef = useRef<string | null>(null);
  const cloudPushedScheduleUidRef = useRef<string | null>(null);
  const cloudPushedMappenUidRef = useRef<string | null>(null);
  const cloudPushedHomeworksUidRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([probeActiveApiBase(), testConnection()])
      .then(async ([, fbOk]) => {
        if (!active) return;
        setFirebaseReady(isFirebaseConfigured() && fbOk);
        const reachable = isApiReachable();
        setApiBaseReady(true);

        if (!navigator.onLine) {
          setLiveSyncState('offline');
          return;
        }
        if (reachable) {
          setLiveSyncState('connected');
        } else if (isEmbeddedApkHost() && getCustomApiBase()) {
          setLiveSyncState('unreachable');
        } else {
          setLiveSyncState('local');
        }

        if (isEmbeddedApkHost() && reachable) {
          try {
            const res = await fetch(getApiUrl('/api/app/version'), { cache: 'no-store' });
            const ct = res.headers.get('content-type') || '';
            if (res.ok && ct.includes('application/json')) {
              const data = (await res.json()) as { webVersion?: string };
              const remoteBase = getActiveRemoteBase() || getCustomApiBase();
              if (active && data.webVersion && data.webVersion !== CURRENT_APP_VERSION && remoteBase) {
                setUpdateNotice({
                  latestVersion: data.webVersion,
                  downloadUrl: `${remoteBase}/#installation`,
                });
              }
            }
          } catch {
            // silent version check fallback
          }
        }
      })
      .finally(() => {
        if (active) setApiBaseReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    saveOsSettings({ theme });
  }, [theme]);

  useEffect(() => {
    saveOsSettings({ deviceMode });
  }, [deviceMode]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const refreshBooks = useCallback(async () => {
    const list = await getAllBooks();
    setBooks(list);
    setActiveBookId((prev) => {
      if (prev && list.some((b) => b.id === prev)) return prev;
      return list[0]?.id ?? null;
    });
  }, []);

  const refreshNotebooks = useCallback(async () => {
    const [nbList, allPages] = await Promise.all([getAllNotebooks(), getAllNotebookPages()]);
    setNotebooks(nbList);
    setLatestPages(allPages);
    setActiveNotebookId((prev) => {
      if (prev && nbList.some((n) => n.id === prev)) return prev;
      return nbList[0]?.id ?? null;
    });
  }, []);

  const refreshTimetable = useCallback(async () => {
    const list = await getTimetable();
    setScheduleEntries(list);
    return list;
  }, []);

  const refreshMappen = useCallback(async () => {
    const list = await getAllMappen();
    setMappen(list);
  }, []);

  const refreshScannedDocs = useCallback(async () => {
    const list = await getAllScannedDocs();
    setScannedDocs(list);
    setActiveScanDocId((prev) => {
      if (prev && list.some((d) => d.id === prev)) return prev;
      return list[0]?.id ?? null;
    });
  }, []);

  const refreshHomeworks = useCallback(async () => {
    const list = await getAllHomeworks();
    setHomeworks(list);
    return list;
  }, []);

  const refreshSpickers = useCallback(async () => {
    const list = await getAllSpickerCards();
    setSpickers(list);
    return list;
  }, []);

  const refreshGroupPresentations = useCallback(async () => {
    const list = await getAllGroupPresentations();
    setGroupPresentations(list);
    return list;
  }, []);

  const refreshWhatsAppChats = useCallback(async () => {
    const list = await getAllWhatsAppChats();
    setWhatsappChats(list);
    return list;
  }, []);

  useEffect(() => {
    let cancelled = false;
    const initAndLoad = async () => {
      try {
        await ensureCleanZeroStateMigration();
        if (cancelled) return;
        await Promise.all([
          refreshBooks(),
          refreshNotebooks(),
          refreshTimetable(),
          refreshMappen(),
          refreshScannedDocs(),
          refreshHomeworks(),
          refreshSpickers(),
          refreshGroupPresentations(),
          refreshWhatsAppChats(),
        ]);
      } catch (err) {
        console.error('LernOS initial load error:', err);
      }
    };
    void initAndLoad();
    return () => {
      cancelled = true;
    };
  }, [
    refreshBooks,
    refreshGroupPresentations,
    refreshHomeworks,
    refreshMappen,
    refreshNotebooks,
    refreshScannedDocs,
    refreshSpickers,
    refreshTimetable,
    refreshWhatsAppChats,
  ]);

  const handleResetAllStorage = useCallback(async () => {
    await resetAllLernOsStorage();
    try {
      localStorage.setItem(TIMETABLE_UPDATED_AT_KEY, String(Date.now()));
      localStorage.setItem(SPICKERS_UPDATED_AT_KEY, String(Date.now()));
    } catch {
      // ignore
    }
    setActiveBookId(null);
    setActiveNotebookId(null);
    setActiveScanDocId(null);
    setLiveIncomingBanner(null);
    await Promise.all([
      refreshBooks(),
      refreshNotebooks(),
      refreshTimetable(),
      refreshMappen(),
      refreshScannedDocs(),
      refreshHomeworks(),
      refreshSpickers(),
      refreshGroupPresentations(),
      refreshWhatsAppChats(),
    ]);
    if (googleUser?.uid && googleUser.emailVerified) {
      void syncScheduleToCloud(googleUser.uid, []).catch((err) => {
        console.error('Cloud schedule reset sync error:', err);
      });
    }
  }, [
    googleUser?.emailVerified,
    googleUser?.uid,
    refreshBooks,
    refreshGroupPresentations,
    refreshHomeworks,
    refreshMappen,
    refreshNotebooks,
    refreshScannedDocs,
    refreshSpickers,
    refreshTimetable,
    refreshWhatsAppChats,
  ]);

  useEffect(() => {
    const unsubscribe = initAuth(
      (user, token) => {
        setGoogleUser(user);
        setGoogleAccessToken(token);
        setAuthReady(true);
      },
      (user) => {
        setGoogleUser(user);
        setGoogleAccessToken(null);
        setAuthReady(true);
      }
    );
    return () => unsubscribe();
  }, []);

  const effectiveSyncChannel = googleUser?.email ? googleUser.email.toLowerCase() : syncChannel;

  useEffect(() => {
    if (googleUser && authPromptFromUrl) {
      setAuthPromptFromUrl(false);
    }
  }, [authPromptFromUrl, googleUser]);

  const handleGoogleLogin = useCallback(
    async (withDocsScopes = false) => {
      try {
        setAuthError(null);
        if (isEmbeddedApkHost()) {
          const role = dedicatedWatchMode
            ? 'watch'
            : dedicatedMobileMode
            ? 'scanner'
            : deviceMode === 'smartphone' || (deviceMode === 'auto' && viewportWidth < 768)
            ? 'smartphone'
            : 'tablet';
          const targetOrigin = resolveExternalAppOrigin();
          const chromeUrl = buildChromeAuthUrl(role, effectiveSyncChannel);
          setIsSigningIn(true);
          const reachable = chromeUrl ? await verifyExternalOriginReachable(targetOrigin) : false;
          setIsSigningIn(false);
          if (chromeUrl && reachable) {
            openExternalChromeUrl(chromeUrl);
            setAuthError(
              'Google-Anmeldung wurde im Browser geöffnet. Melde dich dort an — dein Sync-Kanal synchronisiert sich danach automatisch.'
            );
          } else {
            setAuthError(
              'Öffentliche Web-URL noch nicht freigegeben (bitte in AI Studio oben auf „Teilen / Share“ klicken oder eine eigene Server-URL eintragen). Du kannst direkt den Sync-Code (z. B. PFA-26-27B) ohne Google-Anmeldung nutzen.'
            );
          }
          return;
        }
        setIsSigningIn(true);
        const res = await googleSignIn(withDocsScopes);
        if (res) {
          setGoogleUser(res.user);
          setGoogleAccessToken(res.accessToken);
        }
      } catch (err) {
        setAuthError(formatGoogleAuthError(err));
      } finally {
        setIsSigningIn(false);
      }
    },
    [dedicatedMobileMode, dedicatedWatchMode, deviceMode, effectiveSyncChannel, viewportWidth]
  );

  const handleGoogleLogout = useCallback(async () => {
    setAuthError(null);
    await logout();
    cloudPushedDocsUidRef.current = null;
    cloudPushedScheduleUidRef.current = null;
    cloudPushedMappenUidRef.current = null;
    cloudPushedHomeworksUidRef.current = null;
    setGoogleUser(null);
    setGoogleAccessToken(null);
  }, []);

  const handleGoogleTokenExpired = useCallback(() => {
    clearAccessToken();
    setGoogleAccessToken(null);
    setAuthError(
      'Deine Google-Sitzung ist abgelaufen. Bitte melde dich erneut mit Google an.'
    );
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(`lernos_paired_device_${effectiveSyncChannel.toLowerCase()}`);
      setPairedDeviceLabel(saved);
    } catch {
      setPairedDeviceLabel(null);
    }
  }, [effectiveSyncChannel]);

  const applyPairUpdate = useCallback(
    (incoming: LivePairRequest) => {
      setPairRequests((prev) => {
        const rest = prev.filter((p) => p.requestId !== incoming.requestId);
        return [incoming, ...rest].slice(0, 10);
      });
      if (incoming.status === 'accepted') {
        const label =
          incoming.responderDevice && incoming.responderDevice !== incoming.fromDevice
            ? `${incoming.deviceLabel} ↔ ${incoming.responderDevice}`
            : incoming.deviceLabel;
        setPairedDeviceLabel(label);
        try {
          localStorage.setItem(
            `lernos_paired_device_${effectiveSyncChannel.toLowerCase()}`,
            label
          );
        } catch {
          // ignore
        }
      }
    },
    [effectiveSyncChannel]
  );

  const handleRespondPairRequest = useCallback(
    async (req: LivePairRequest, accepted: boolean) => {
      const responderDevice = dedicatedWatchMode
        ? 'watch'
        : dedicatedMobileMode
        ? 'scanner'
        : deviceMode === 'smartphone' || (deviceMode === 'auto' && viewportWidth < 768)
        ? 'smartphone'
        : 'tablet';
      let updated: LivePairRequest | null = null;
      if (isApiReachable()) {
        try {
          const res = await fetch(getApiUrl('/api/live-sync/pair/respond'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              channel: effectiveSyncChannel,
              requestId: req.requestId,
              accepted,
              responderDevice,
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as { request?: LivePairRequest };
            if (data.request) {
              updated = data.request;
            }
          }
        } catch {
          // best effort
        }
      }
      if (updated) {
        applyPairUpdate(updated);
      }
    },
    [
      applyPairUpdate,
      dedicatedMobileMode,
      dedicatedWatchMode,
      deviceMode,
      effectiveSyncChannel,
      viewportWidth,
    ]
  );

  const mergeIncomingDoc = useCallback(
    async (payload: Partial<ScannedDocRecord>, notify: boolean) => {
      if (!payload.id || !payload.title) return;
      const existingList = await getAllScannedDocs();
      const existing = existingList.find((d) => d.id === payload.id);
      const incomingUpdatedAt = payload.updatedAt ?? Date.now();
      const upgradingFromScanning =
        existing?.syncStatus === 'scanning' && payload.syncStatus !== 'scanning';

      if (existing && existing.updatedAt >= incomingUpdatedAt && !upgradingFromScanning) {
        return;
      }

      const nextScanMode = payload.scanMode ?? existing?.scanMode;
      const nextContent = payload.content ?? existing?.content ?? '';
      let nextSolutionImg = payload.solutionImageDataUrl ?? existing?.solutionImageDataUrl;
      if (nextScanMode === 'homework' && !nextSolutionImg && nextContent.trim()) {
        nextSolutionImg = renderHomeworkDocPreviewDataUrl({
          title: payload.title,
          subject: payload.subject || 'Allgemein',
          dueDate: payload.dueDate ?? existing?.dueDate,
          bodyText: nextContent,
        });
      }

      const nextRecord: ScannedDocRecord = {
        id: payload.id,
        title: payload.title,
        subject: payload.subject || 'Allgemein',
        content: nextContent,
        scanMode: nextScanMode,
        solutionImageDataUrl: nextSolutionImg,
        docFileName: payload.docFileName ?? existing?.docFileName,
        dueDate: payload.dueDate ?? existing?.dueDate,
        linkedHomeworkId: payload.linkedHomeworkId ?? existing?.linkedHomeworkId,
        googleDocId: payload.googleDocId ?? existing?.googleDocId,
        googleDocUrl: payload.googleDocUrl ?? existing?.googleDocUrl,
        imageDataUrl: payload.imageDataUrl ?? existing?.imageDataUrl,
        annotatedImageDataUrl: payload.annotatedImageDataUrl ?? existing?.annotatedImageDataUrl,
        worksheetStrokes: payload.worksheetStrokes ?? existing?.worksheetStrokes,
        worksheetNotes: payload.worksheetNotes ?? existing?.worksheetNotes,
        extraPages: payload.extraPages ?? existing?.extraPages,
        attachedPages: payload.attachedPages ?? existing?.attachedPages,
        attachmentType: payload.attachmentType ?? existing?.attachmentType,
        attachmentName: payload.attachmentName ?? existing?.attachmentName,
        attachmentDataUrl: payload.attachmentDataUrl ?? existing?.attachmentDataUrl,
        sourceDevice: payload.sourceDevice || existing?.sourceDevice || 'smartphone',
        syncStatus:
          payload.syncStatus ||
          (payload.googleDocId || existing?.googleDocId ? 'docs_linked' : 'synced'),
        createdAt: existing?.createdAt ?? incomingUpdatedAt,
        updatedAt: incomingUpdatedAt,
      };

      await saveScannedDoc(nextRecord);
      await refreshScannedDocs();

      const shouldBanner =
        notify &&
        !dedicatedMobileMode &&
        (!existing || existing.syncStatus !== 'scanning' || nextRecord.syncStatus !== 'scanning');
      if (shouldBanner) {
        setActiveScanDocId(nextRecord.id);
        setLiveIncomingBanner(nextRecord);
      }
    },
    [dedicatedMobileMode, refreshScannedDocs]
  );

  const mergeIncomingTimetable = useCallback(
    async (payload: { entries?: ScheduleEntry[]; updatedAt?: number }) => {
      if (!Array.isArray(payload.entries)) return;
      const incomingUpdatedAt = Number(payload.updatedAt) || 0;
      let localUpdatedAt = 0;
      try {
        localUpdatedAt = Number(localStorage.getItem(TIMETABLE_UPDATED_AT_KEY) || '0');
      } catch {
        localUpdatedAt = 0;
      }
      if (incomingUpdatedAt <= localUpdatedAt) return;

      await replaceTimetableEntries(payload.entries);
      try {
        localStorage.setItem(TIMETABLE_UPDATED_AT_KEY, String(incomingUpdatedAt));
      } catch {
        // ignore
      }
      await refreshTimetable();
    },
    [refreshTimetable]
  );

  const mergeIncomingHomeworks = useCallback(
    async (payload: { homeworks?: HomeworkItem[]; updatedAt?: number }) => {
      if (!Array.isArray(payload.homeworks)) return;
      const incomingUpdatedAt = Number(payload.updatedAt) || 0;
      let localUpdatedAt = 0;
      try {
        localUpdatedAt = Number(localStorage.getItem(HOMEWORKS_UPDATED_AT_KEY) || '0');
      } catch {
        localUpdatedAt = 0;
      }
      if (incomingUpdatedAt <= localUpdatedAt) return;

      const localList = await getAllHomeworks();
      const localById = new Map(localList.map((h) => [h.id, h]));
      for (const item of payload.homeworks) {
        if (!item || typeof item.id !== 'string' || typeof item.title !== 'string') {
          continue;
        }
        const localMatch = localById.get(item.id);
        if (!localMatch || localMatch.updatedAt <= (Number(item.updatedAt) || 0)) {
          await saveHomework(item);
        }
      }
      try {
        localStorage.setItem(HOMEWORKS_UPDATED_AT_KEY, String(incomingUpdatedAt));
      } catch {
        // ignore
      }
      await refreshHomeworks();
    },
    [refreshHomeworks]
  );

  const mergeIncomingSpicker = useCallback(
    async (payload: { spickers?: SpickerCard[]; updatedAt?: number }) => {
      if (!Array.isArray(payload.spickers)) return;
      const incomingUpdatedAt = Number(payload.updatedAt) || 0;
      let localUpdatedAt = 0;
      try {
        localUpdatedAt = Number(localStorage.getItem(SPICKERS_UPDATED_AT_KEY) || '0');
      } catch {
        localUpdatedAt = 0;
      }
      if (incomingUpdatedAt <= localUpdatedAt) return;

      await replaceSpickerCards(payload.spickers);
      try {
        localStorage.setItem(SPICKERS_UPDATED_AT_KEY, String(incomingUpdatedAt));
      } catch {
        // ignore
      }
      await refreshSpickers();
    },
    [refreshSpickers]
  );

  // Silent merge for selected WhatsApp chats ONLY — zero notification sound or vibration
  const mergeIncomingWhatsAppMessages = useCallback(
    async (events: IncomingWhatsAppEvent[]) => {
      if (!Array.isArray(events) || events.length === 0) return;
      const currentChats = await getAllWhatsAppChats();
      const selectedOnly = currentChats.filter((c) => c.selected);
      if (selectedOnly.length === 0) return;

      let updatedAny = false;
      for (const chat of selectedOnly) {
        const cleanChatPhone = normalizeWhatsAppPhone(chat.phoneNumber || '');
        const matching = events.filter((ev) => {
          if (!ev || !ev.text || !ev.chatTitle) return false;
          const jidMatch = Boolean(chat.jid && ev.jid && chat.jid === ev.jid);
          const phoneMatch =
            Boolean(cleanChatPhone) &&
            Boolean(ev.phoneNumber) &&
            normalizeWhatsAppPhone(ev.phoneNumber || '') === cleanChatPhone;
          const titleMatch =
            ev.chatTitle.toLowerCase().includes(chat.title.toLowerCase()) ||
            chat.title.toLowerCase().includes(ev.chatTitle.toLowerCase());
          return jidMatch || phoneMatch || titleMatch;
        });
        if (matching.length === 0) continue;

        const safeMsgs = Array.isArray(chat.messages) ? chat.messages : [];
        const existingIds = new Set(safeMsgs.map((m) => m.id));
        const newMsgs: WhatsAppMessage[] = matching
          .filter((ev) => !existingIds.has(ev.id))
          .map((ev) => ({
            id: ev.id,
            sender: ev.sender || chat.title,
            text: ev.text,
            fromMe: false,
            timestamp: ev.timestamp || Date.now(),
            source: ev.source || 'android_notification',
            deliveryStatus: 'received',
          }));

        if (newMsgs.length > 0) {
          const merged = [...safeMsgs, ...newMsgs].sort(
            (a, b) => a.timestamp - b.timestamp
          );
          await saveWhatsAppChat({
            ...chat,
            soundMuted: true,
            messages: merged,
            lastMessageAt: merged[merged.length - 1]?.timestamp || Date.now(),
            unreadCount:
              activeApp === 'whatsapp' ? 0 : (chat.unreadCount || 0) + newMsgs.length,
            updatedAt: Date.now(),
          });
          updatedAny = true;
        }
      }
      if (updatedAny) {
        await refreshWhatsAppChats();
      }
    },
    [activeApp, refreshWhatsAppChats]
  );

  // Listen for Android silent NotificationListenerService broadcasts
  useEffect(() => {
    const onNativeWhatsAppEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<IncomingWhatsAppEvent>).detail;
      if (detail && detail.text) {
        void mergeIncomingWhatsAppMessages([detail]);
      }
    };
    window.addEventListener('lernos-whatsapp-incoming', onNativeWhatsAppEvent);
    return () => {
      window.removeEventListener('lernos-whatsapp-incoming', onNativeWhatsAppEvent);
    };
  }, [mergeIncomingWhatsAppMessages]);

  const flushPendingLocalDocs = useCallback(async (): Promise<{
    synced: number;
    remaining: number;
  }> => {
    const list = await getAllScannedDocs();
    const pending = list.filter((d) => d.syncStatus === 'pending' || d.syncStatus === 'local');
    if (pending.length === 0) return { synced: 0, remaining: 0 };
    if (!effectiveSyncChannel || !isOnline) {
      return { synced: 0, remaining: pending.length };
    }

    const firebaseSignedIn = Boolean(googleUser?.uid && googleUser.emailVerified);
    const apiEnabled = isApiReachable();
    if (!firebaseSignedIn && !apiEnabled) {
      return { synced: 0, remaining: pending.length };
    }

    let synced = 0;
    for (const docItem of pending) {
      const updatedDoc: ScannedDocRecord = {
        ...docItem,
        syncStatus: docItem.googleDocId ? 'docs_linked' : 'synced',
        updatedAt: Date.now(),
      };
      let ok = false;

      if (firebaseSignedIn && googleUser?.uid) {
        try {
          await upsertScannedDocToCloud(googleUser.uid, updatedDoc);
          ok = true;
        } catch {
          // continue to express fallback
        }
      }

      if (apiEnabled) {
        try {
          const res = await fetch(getApiUrl('/api/live-docs/publish'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: updatedDoc.id,
                channel: effectiveSyncChannel,
                title: updatedDoc.title,
                subject: updatedDoc.subject,
                content: updatedDoc.content,
                scanMode: updatedDoc.scanMode,
                solutionImageDataUrl: updatedDoc.solutionImageDataUrl,
                docFileName: updatedDoc.docFileName,
                dueDate: updatedDoc.dueDate,
                linkedHomeworkId: updatedDoc.linkedHomeworkId,
                googleDocId: updatedDoc.googleDocId,
                googleDocUrl: updatedDoc.googleDocUrl,
                imageDataUrl: updatedDoc.imageDataUrl,
                annotatedImageDataUrl: updatedDoc.annotatedImageDataUrl,
                worksheetStrokes: updatedDoc.worksheetStrokes,
                worksheetNotes: updatedDoc.worksheetNotes,
                extraPages: updatedDoc.extraPages,
                attachedPages: updatedDoc.attachedPages,
                sourceDevice: updatedDoc.sourceDevice,
                syncStatus: updatedDoc.syncStatus,
                updatedAt: updatedDoc.updatedAt,
              }),
            });
          if (res.ok) ok = true;
        } catch {
          // keep pending if nothing succeeded
        }
      }

      if (isSupabaseConfigured()) {
        try {
          const sbOk = await publishLiveDocToSupabase(effectiveSyncChannel, updatedDoc);
          if (sbOk) ok = true;
        } catch {
          // best effort Supabase sync
        }
      }

      if (ok) {
        await saveScannedDoc(updatedDoc);
        synced += 1;
      }
    }
    await refreshScannedDocs();
    return { synced, remaining: pending.length - synced };
  }, [
    effectiveSyncChannel,
    googleUser?.emailVerified,
    googleUser?.uid,
    isOnline,
    refreshScannedDocs,
  ]);

  const publishLiveDoc = useCallback(
    async (docItem: ScannedDocRecord): Promise<boolean> => {
      await saveScannedDoc(docItem);
      await refreshScannedDocs();
      if (!effectiveSyncChannel || !isOnline) return false;
      const firebaseSignedIn = Boolean(googleUser?.uid && googleUser.emailVerified);
      const apiEnabled = isApiReachable();
      let ok = false;
      if (firebaseSignedIn && googleUser?.uid) {
        try {
          await upsertScannedDocToCloud(googleUser.uid, docItem);
          ok = true;
        } catch {
          // continue to live API
        }
      }
      if (apiEnabled) {
        try {
          const res = await fetch(getApiUrl('/api/live-docs/publish'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: docItem.id,
              channel: effectiveSyncChannel,
              title: docItem.title,
              subject: docItem.subject,
              content: docItem.content,
              scanMode: docItem.scanMode,
              solutionImageDataUrl: docItem.solutionImageDataUrl,
              docFileName: docItem.docFileName,
              dueDate: docItem.dueDate,
              linkedHomeworkId: docItem.linkedHomeworkId,
              googleDocId: docItem.googleDocId,
              googleDocUrl: docItem.googleDocUrl,
              imageDataUrl: docItem.imageDataUrl,
              annotatedImageDataUrl: docItem.annotatedImageDataUrl,
              worksheetStrokes: docItem.worksheetStrokes,
              worksheetNotes: docItem.worksheetNotes,
              extraPages: docItem.extraPages,
              attachedPages: docItem.attachedPages,
              sourceDevice: docItem.sourceDevice,
              syncStatus: docItem.syncStatus,
              updatedAt: docItem.updatedAt,
            }),
          });
          if (res.ok) ok = true;
        } catch {
          // keep local if unreachable
        }
      }
      if (isSupabaseConfigured()) {
        try {
          const sbOk = await publishLiveDocToSupabase(effectiveSyncChannel, docItem);
          if (sbOk) ok = true;
        } catch {
          // best effort Supabase sync
        }
      }
      return ok;
    },
    [
      effectiveSyncChannel,
      googleUser?.emailVerified,
      googleUser?.uid,
      isOnline,
      refreshScannedDocs,
    ]
  );

  const pollLiveSync = useCallback(async () => {
    if (!apiBaseReady || !effectiveSyncChannel) return;
    if (!isOnline) {
      setLiveSyncState('offline');
      return;
    }

    const firebaseSignedIn = Boolean(googleUser?.uid && googleUser.emailVerified);
    if (!isApiReachable()) {
      await probeActiveApiBase();
      if (isApiReachable()) {
        setApiProbeVersion((v) => v + 1);
      }
    }

    if (isApiReachable()) {
      try {
        const [docsRes, ttRes, hwRes, spRes, pairRes] = await Promise.all([
          fetch(
            getApiUrl(
              `/api/live-docs/list?channel=${encodeURIComponent(effectiveSyncChannel)}`
            )
          ),
          fetch(
            getApiUrl(
              `/api/live-timetable/list?channel=${encodeURIComponent(effectiveSyncChannel)}`
            )
          ),
          fetch(
            getApiUrl(
              `/api/live-homeworks/list?channel=${encodeURIComponent(effectiveSyncChannel)}`
            )
          ),
          fetch(
            getApiUrl(
              `/api/live-spicker/list?channel=${encodeURIComponent(effectiveSyncChannel)}`
            )
          ),
          fetch(
            getApiUrl(
              `/api/live-sync/pair/status?channel=${encodeURIComponent(effectiveSyncChannel)}`
            )
          ),
        ]);

        if (docsRes.ok || ttRes.ok || hwRes.ok || spRes.ok || pairRes.ok) {
          setLiveSyncState('connected');
        }

        if (docsRes.ok) {
          const docsJson = (await docsRes.json()) as { docs?: Partial<ScannedDocRecord>[] };
          if (Array.isArray(docsJson.docs)) {
            for (const d of docsJson.docs) {
              await mergeIncomingDoc(d, false);
            }
          }
        }

        if (ttRes.ok) {
          const ttJson = (await ttRes.json()) as {
            entries?: ScheduleEntry[] | null;
            updatedAt?: number;
          };
          if (Array.isArray(ttJson.entries)) {
            await mergeIncomingTimetable({
              entries: ttJson.entries,
              updatedAt: ttJson.updatedAt,
            });
          }
        }

        if (hwRes.ok) {
          const hwJson = (await hwRes.json()) as {
            homeworks?: HomeworkItem[] | null;
            updatedAt?: number;
          };
          if (Array.isArray(hwJson.homeworks)) {
            await mergeIncomingHomeworks({
              homeworks: hwJson.homeworks,
              updatedAt: hwJson.updatedAt,
            });
          }
        }

        if (spRes.ok) {
          const spJson = (await spRes.json()) as {
            spickers?: SpickerCard[] | null;
            updatedAt?: number;
          };
          if (Array.isArray(spJson.spickers)) {
            await mergeIncomingSpicker({
              spickers: spJson.spickers,
              updatedAt: spJson.updatedAt,
            });
          }
        }

        if (pairRes.ok) {
          const pairJson = (await pairRes.json()) as { requests?: LivePairRequest[] };
          if (Array.isArray(pairJson.requests)) {
            setPairRequests(pairJson.requests);
            const latestAccepted = pairJson.requests.find((r) => r.status === 'accepted');
            if (latestAccepted) {
              applyPairUpdate(latestAccepted);
            }
          }
        }

        const waIncoming = await fetchWhatsAppIncoming(effectiveSyncChannel);
        if (waIncoming.length > 0) {
          await mergeIncomingWhatsAppMessages(waIncoming);
        }
        return;
      } catch {
        // fallback below
      }
    }

    if (isSupabaseConfigured()) {
      const sbSnap = await fetchSupabaseLiveSnapshot(effectiveSyncChannel);
      if (sbSnap) {
        setLiveSyncState('connected');
        for (const d of sbSnap.docs) {
          await mergeIncomingDoc(d, false);
        }
        if (sbSnap.timetable) {
          await mergeIncomingTimetable(sbSnap.timetable);
        }
        if (sbSnap.homeworks) {
          await mergeIncomingHomeworks(sbSnap.homeworks);
        }
        if (sbSnap.spickers) {
          await mergeIncomingSpicker(sbSnap.spickers);
        }
        return;
      }
    }

    if (firebaseSignedIn) {
      setLiveSyncState('connected');
    } else if (isEmbeddedApkHost() && getCustomApiBase()) {
      setLiveSyncState('unreachable');
    } else {
      setLiveSyncState('local');
    }
  }, [
    apiBaseReady,
    applyPairUpdate,
    effectiveSyncChannel,
    googleUser?.emailVerified,
    googleUser?.uid,
    isOnline,
    mergeIncomingDoc,
    mergeIncomingHomeworks,
    mergeIncomingSpicker,
    mergeIncomingTimetable,
    mergeIncomingWhatsAppMessages,
  ]);

  const recheckServerConnection = useCallback(
    async (customUrl?: string): Promise<boolean> => {
      if (customUrl !== undefined) {
        const trimmed = customUrl.trim();
        if (!trimmed) {
          setCustomApiBase(null);
        } else {
          const normalized = normalizeServerUrl(trimmed);
          if (!normalized) {
            return false;
          }
          const customReachable = await verifyServerHealth(normalized);
          if (!customReachable) {
            return false;
          }
          setCustomApiBase(normalized);
        }
      }
      const [, fbOk] = await Promise.all([probeActiveApiBase(), testConnection()]);
      setFirebaseReady(isFirebaseConfigured() && fbOk);
      const reachable = isApiReachable();
      const firebaseSignedIn = Boolean(googleUser?.uid && googleUser.emailVerified);
      setApiProbeVersion((v) => v + 1);

      if (!navigator.onLine) {
        setLiveSyncState('offline');
        return false;
      }

      if (!reachable && !firebaseSignedIn) {
        if (isEmbeddedApkHost() && getCustomApiBase()) {
          setLiveSyncState('unreachable');
          return false;
        }
        setLiveSyncState('local');
        return false;
      }

      setLiveSyncState('reconnecting');
      await pollLiveSync();
      return true;
    },
    [googleUser?.emailVerified, googleUser?.uid, pollLiveSync]
  );

  // Persistent Express SSE (when Express server is reachable) + Firebase Cloud state + wake/visibility polling
  useEffect(() => {
    if (!apiBaseReady || !effectiveSyncChannel) return;
    if (!isOnline) {
      setLiveSyncState('offline');
      return;
    }

    const firebaseSignedIn = Boolean(googleUser?.uid && googleUser.emailVerified);
    const apiAvailable = isApiReachable();

    if (!apiAvailable) {
      if (isSupabaseConfigured()) {
        setLiveSyncState('connected');
        void flushPendingLocalDocs();
        void pollLiveSync();
        const unsubscribeSupabase = subscribeSupabaseLiveChannel(effectiveSyncChannel, {
          onDoc: (doc) => {
            void mergeIncomingDoc(doc, true);
          },
          onTimetable: (payload) => {
            void mergeIncomingTimetable(payload);
          },
          onHomeworks: (payload) => {
            void mergeIncomingHomeworks(payload);
          },
          onSpickers: (payload) => {
            void mergeIncomingSpicker(payload);
          },
        });
        const handleOnlineRetry = () => {
          void recheckServerConnection();
        };
        window.addEventListener('online', handleOnlineRetry);
        return () => {
          unsubscribeSupabase();
          window.removeEventListener('online', handleOnlineRetry);
        };
      }
      if (firebaseSignedIn) {
        setLiveSyncState('connected');
        void flushPendingLocalDocs();
      } else if (isEmbeddedApkHost() && getCustomApiBase()) {
        setLiveSyncState('unreachable');
      } else {
        setLiveSyncState('local');
      }
      const handleOnlineRetry = () => {
        void recheckServerConnection();
      };
      window.addEventListener('online', handleOnlineRetry);
      return () => {
        window.removeEventListener('online', handleOnlineRetry);
      };
    }

    if (getApiTransport() === 'poll') {
      setLiveSyncState('connected');
      void flushPendingLocalDocs();
      void pollLiveSync();

      const onWakeOrFocus = () => {
        void flushPendingLocalDocs();
        void pollLiveSync();
      };
      const onVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
          onWakeOrFocus();
        }
      };

      window.addEventListener('focus', onWakeOrFocus);
      window.addEventListener('online', onWakeOrFocus);
      document.addEventListener('visibilitychange', onVisibilityChange);

      const pollInterval = window.setInterval(() => {
        if (document.visibilityState === 'visible') {
          void pollLiveSync();
        }
      }, 2500);

      return () => {
        window.clearInterval(pollInterval);
        window.removeEventListener('focus', onWakeOrFocus);
        window.removeEventListener('online', onWakeOrFocus);
        document.removeEventListener('visibilitychange', onVisibilityChange);
      };
    }

    setLiveSyncState('reconnecting');

    const url = getApiUrl(
      `/api/live-docs/stream?channel=${encodeURIComponent(effectiveSyncChannel)}`
    );
    const es = new EventSource(url);

    es.onopen = () => {
      setLiveSyncState('connected');
      void flushPendingLocalDocs();
      void pollLiveSync();
    };

    es.onerror = () => {
      if (!navigator.onLine) {
        setLiveSyncState('offline');
      } else if (firebaseSignedIn) {
        setLiveSyncState('connected');
      } else if (isEmbeddedApkHost() && getCustomApiBase()) {
        setLiveSyncState('unreachable');
      } else {
        setLiveSyncState('reconnecting');
      }
    };

    es.addEventListener('init', (evt) => {
      setLiveSyncState('connected');
      try {
        const docs = JSON.parse((evt as MessageEvent<string>).data) as Partial<ScannedDocRecord>[];
        if (Array.isArray(docs)) {
          docs.forEach((d) => {
            void mergeIncomingDoc(d, false);
          });
        }
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('doc-synced', (evt) => {
      try {
        const doc = JSON.parse((evt as MessageEvent<string>).data) as Partial<ScannedDocRecord>;
        void mergeIncomingDoc(doc, true);
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('doc-deleted', (evt) => {
      try {
        const payload = JSON.parse((evt as MessageEvent<string>).data) as { id?: string };
        if (payload.id) {
          void deleteScannedDoc(payload.id).then(() => refreshScannedDocs());
        }
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('timetable-init', (evt) => {
      try {
        const payload = JSON.parse((evt as MessageEvent<string>).data) as {
          entries?: ScheduleEntry[];
          updatedAt?: number;
        };
        void mergeIncomingTimetable(payload);
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('timetable-synced', (evt) => {
      try {
        const payload = JSON.parse((evt as MessageEvent<string>).data) as {
          entries?: ScheduleEntry[];
          updatedAt?: number;
        };
        void mergeIncomingTimetable(payload);
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('homeworks-init', (evt) => {
      try {
        const payload = JSON.parse((evt as MessageEvent<string>).data) as {
          homeworks?: HomeworkItem[];
          updatedAt?: number;
        };
        void mergeIncomingHomeworks(payload);
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('homeworks-synced', (evt) => {
      try {
        const payload = JSON.parse((evt as MessageEvent<string>).data) as {
          homeworks?: HomeworkItem[];
          updatedAt?: number;
        };
        void mergeIncomingHomeworks(payload);
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('spicker-init', (evt) => {
      try {
        const payload = JSON.parse((evt as MessageEvent<string>).data) as {
          spickers?: SpickerCard[];
          updatedAt?: number;
        };
        void mergeIncomingSpicker(payload);
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('spicker-synced', (evt) => {
      try {
        const payload = JSON.parse((evt as MessageEvent<string>).data) as {
          spickers?: SpickerCard[];
          updatedAt?: number;
        };
        void mergeIncomingSpicker(payload);
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('pair-init', (evt) => {
      try {
        const requests = JSON.parse((evt as MessageEvent<string>).data) as LivePairRequest[];
        if (Array.isArray(requests)) {
          setPairRequests(requests);
          const accepted = requests.find((r) => r.status === 'accepted');
          if (accepted) applyPairUpdate(accepted);
        }
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('pair-request', (evt) => {
      try {
        const req = JSON.parse((evt as MessageEvent<string>).data) as LivePairRequest;
        if (req?.requestId) applyPairUpdate(req);
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('pair-response', (evt) => {
      try {
        const req = JSON.parse((evt as MessageEvent<string>).data) as LivePairRequest;
        if (req?.requestId) applyPairUpdate(req);
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('whatsapp-init', (evt) => {
      try {
        const items = JSON.parse((evt as MessageEvent<string>).data) as IncomingWhatsAppEvent[];
        if (Array.isArray(items) && items.length > 0) {
          void mergeIncomingWhatsAppMessages(items);
        }
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('whatsapp-message', (evt) => {
      try {
        const item = JSON.parse((evt as MessageEvent<string>).data) as IncomingWhatsAppEvent;
        if (item?.text) {
          void mergeIncomingWhatsAppMessages([item]);
        }
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('whatsapp-qr-state', (evt) => {
      try {
        const state = JSON.parse((evt as MessageEvent<string>).data);
        window.dispatchEvent(new CustomEvent('coolzz-whatsapp-qr-state', { detail: state }));
      } catch {
        // ignore malformed payload
      }
    });

    const onWakeOrFocus = () => {
      void flushPendingLocalDocs();
      void pollLiveSync();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        onWakeOrFocus();
      }
    };

    window.addEventListener('focus', onWakeOrFocus);
    window.addEventListener('online', onWakeOrFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);

    const pollInterval = window.setInterval(() => {
      if (es.readyState !== EventSource.OPEN || (!dedicatedMobileMode && !dedicatedWatchMode)) {
        void pollLiveSync();
      }
    }, 6000);

    return () => {
      window.clearInterval(pollInterval);
      window.removeEventListener('focus', onWakeOrFocus);
      window.removeEventListener('online', onWakeOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      es.close();
    };
  }, [
    apiBaseReady,
    apiProbeVersion,
    applyPairUpdate,
    dedicatedMobileMode,
    dedicatedWatchMode,
    effectiveSyncChannel,
    firebaseReady,
    flushPendingLocalDocs,
    googleUser?.emailVerified,
    googleUser?.uid,
    isOnline,
    mergeIncomingDoc,
    mergeIncomingHomeworks,
    mergeIncomingSpicker,
    mergeIncomingTimetable,
    mergeIncomingWhatsAppMessages,
    pollLiveSync,
    recheckServerConnection,
    refreshScannedDocs,
  ]);

  // Authenticated Firebase Cloud Real-Time Sync (strictly gated on authReady + verified user)
  useEffect(() => {
    if (!authReady || !googleUser?.uid || !googleUser.emailVerified) return;
    const uid = googleUser.uid;
    let active = true;

    void upsertUserProfile(googleUser).catch((err) => {
      console.error('Cloud profile sync error:', err);
    });

    const unsubDocs = subscribeCloudScannedDocs(uid, (cloudDocs) => {
      if (!active) return;
      void (async () => {
        try {
          const localDocs = await getAllScannedDocs();
          if (
            cloudDocs.length === 0 &&
            localDocs.length > 0 &&
            cloudPushedDocsUidRef.current !== uid
          ) {
            cloudPushedDocsUidRef.current = uid;
            for (const d of localDocs) {
              await upsertScannedDocToCloud(uid, d);
            }
            return;
          }
          cloudPushedDocsUidRef.current = uid;
          for (const cd of cloudDocs) {
            await mergeIncomingDoc(cd, false);
          }
        } catch (err) {
          console.error('Cloud docs sync error:', err);
        }
      })();
    });

    const unsubSchedule = subscribeCloudSchedule(uid, (cloudEntries) => {
      if (!active) return;
      void (async () => {
        try {
          const localEntries = await getTimetable();
          if (
            cloudEntries.length === 0 &&
            localEntries.length > 0 &&
            cloudPushedScheduleUidRef.current !== uid
          ) {
            cloudPushedScheduleUidRef.current = uid;
            await syncScheduleToCloud(uid, localEntries);
            return;
          }
          cloudPushedScheduleUidRef.current = uid;
          if (cloudEntries.length > 0) {
            await replaceTimetableEntries(cloudEntries);
            await refreshTimetable();
          }
        } catch (err) {
          console.error('Cloud schedule sync error:', err);
        }
      })();
    });

    const unsubMappen = subscribeCloudMappen(uid, (cloudMappen) => {
      if (!active) return;
      void (async () => {
        try {
          const localMappen = await getAllMappen();
          if (
            cloudMappen.length === 0 &&
            localMappen.length > 0 &&
            cloudPushedMappenUidRef.current !== uid
          ) {
            cloudPushedMappenUidRef.current = uid;
            for (const m of localMappen) {
              await upsertMappeToCloud(uid, m);
            }
            return;
          }
          cloudPushedMappenUidRef.current = uid;
          if (cloudMappen.length > 0) {
            const localById = new Map(localMappen.map((m) => [m.id, m]));
            let changed = false;
            for (const cm of cloudMappen) {
              const localMatch = localById.get(cm.id);
              const localNotesById = new Map(
                (localMatch?.notes ?? []).map((ln) => [ln.id, ln])
              );
              const incomingNotes = Array.isArray(cm?.notes) ? cm.notes : [];
              const mergedNotes = incomingNotes.map((cn) => {
                const ln = localNotesById.get(cn.id);
                return {
                  ...cn,
                  imageDataUrl: cn.imageDataUrl ?? ln?.imageDataUrl,
                  extraPageImages: cn.extraPageImages ?? ln?.extraPageImages,
                  attachmentDataUrl: cn.attachmentDataUrl ?? ln?.attachmentDataUrl,
                  attachmentType: cn.attachmentType ?? ln?.attachmentType,
                  notebookName: cn.notebookName ?? ln?.notebookName,
                  pageNumber: cn.pageNumber ?? ln?.pageNumber,
                  attachmentName: cn.attachmentName ?? ln?.attachmentName,
                  attachedPages: cn.attachedPages ?? ln?.attachedPages,
                };
              });
              const mergedMappe: OrdnerMappe = {
                ...cm,
                notes: mergedNotes,
              };
              const isSame =
                localMatch &&
                localMatch.updatedAt >= mergedMappe.updatedAt &&
                localMatch.notes.length === mergedMappe.notes.length;
              if (!isSame) {
                await saveMappe(mergedMappe);
                changed = true;
              }
            }
            if (changed) {
              await refreshMappen();
            }
          }
        } catch (err) {
          console.error('Cloud mappen sync error:', err);
        }
      })();
    });

    const unsubHomeworks = subscribeCloudHomeworks(uid, (cloudHomeworks) => {
      if (!active) return;
      void (async () => {
        try {
          const localHws = await getAllHomeworks();
          if (
            cloudHomeworks.length === 0 &&
            localHws.length > 0 &&
            cloudPushedHomeworksUidRef.current !== uid
          ) {
            cloudPushedHomeworksUidRef.current = uid;
            for (const hw of localHws) {
              await upsertHomeworkToCloud(uid, hw);
            }
            return;
          }
          cloudPushedHomeworksUidRef.current = uid;
          if (cloudHomeworks.length > 0) {
            const localById = new Map(localHws.map((h) => [h.id, h]));
            let changed = false;
            for (const ch of cloudHomeworks) {
              const lm = localById.get(ch.id);
              if (!lm || lm.updatedAt < ch.updatedAt) {
                await saveHomework(ch);
                changed = true;
              }
            }
            if (changed) {
              await refreshHomeworks();
            }
          }
        } catch (err) {
          console.error('Cloud homeworks sync error:', err);
        }
      })();
    });

    return () => {
      active = false;
      unsubDocs();
      unsubSchedule();
      unsubMappen();
      unsubHomeworks();
    };
  }, [
    authReady,
    googleUser,
    mergeIncomingDoc,
    refreshHomeworks,
    refreshMappen,
    refreshTimetable,
  ]);

  const handleTimetableEntriesChanged = useCallback(async () => {
    const latest = await refreshTimetable();
    const updatedAt = Date.now();
    try {
      localStorage.setItem(TIMETABLE_UPDATED_AT_KEY, String(updatedAt));
    } catch {
      // ignore
    }

    if (effectiveSyncChannel && isOnline && isApiReachable()) {
      try {
        await fetch(getApiUrl('/api/live-timetable/publish'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channel: effectiveSyncChannel,
            entries: latest,
            sourceDevice: dedicatedWatchMode
              ? 'watch'
              : dedicatedMobileMode
              ? 'smartphone'
              : 'tablet',
            updatedAt,
          }),
        });
      } catch {
        // best effort live timetable broadcast
      }
    }

    if (effectiveSyncChannel && isOnline && isSupabaseConfigured()) {
      void publishLiveTimetableToSupabase(
        effectiveSyncChannel,
        latest,
        dedicatedWatchMode ? 'watch' : dedicatedMobileMode ? 'smartphone' : 'tablet',
        updatedAt
      );
    }

    if (googleUser?.uid && googleUser.emailVerified) {
      try {
        await syncScheduleToCloud(googleUser.uid, latest);
      } catch (err) {
        console.error('Cloud schedule sync error:', err);
      }
    }
  }, [
    dedicatedMobileMode,
    dedicatedWatchMode,
    effectiveSyncChannel,
    googleUser?.emailVerified,
    googleUser?.uid,
    isOnline,
    refreshTimetable,
  ]);

  const handleHomeworksEntriesChanged = useCallback(async () => {
    const latest = await refreshHomeworks();
    const updatedAt = Date.now();
    try {
      localStorage.setItem(HOMEWORKS_UPDATED_AT_KEY, String(updatedAt));
    } catch {
      // ignore
    }

    if (effectiveSyncChannel && isOnline && isApiReachable()) {
      try {
        await fetch(getApiUrl('/api/live-homeworks/publish'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channel: effectiveSyncChannel,
            homeworks: latest,
            sourceDevice: dedicatedWatchMode
              ? 'watch'
              : dedicatedMobileMode
              ? 'smartphone'
              : 'tablet',
            updatedAt,
          }),
        });
      } catch {
        // best effort live homeworks broadcast
      }
    }

    if (effectiveSyncChannel && isOnline && isSupabaseConfigured()) {
      void publishLiveHomeworksToSupabase(
        effectiveSyncChannel,
        latest,
        dedicatedWatchMode ? 'watch' : dedicatedMobileMode ? 'smartphone' : 'tablet',
        updatedAt
      );
    }
  }, [
    dedicatedMobileMode,
    dedicatedWatchMode,
    effectiveSyncChannel,
    isOnline,
    refreshHomeworks,
  ]);

  const handleSpickersChanged = useCallback(async () => {
    const latest = await refreshSpickers();
    const updatedAt = Date.now();
    try {
      localStorage.setItem(SPICKERS_UPDATED_AT_KEY, String(updatedAt));
    } catch {
      // ignore
    }

    if (effectiveSyncChannel && isOnline && isApiReachable()) {
      try {
        await fetch(getApiUrl('/api/live-spicker/publish'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channel: effectiveSyncChannel,
            spickers: latest,
            sourceDevice: dedicatedWatchMode
              ? 'watch'
              : dedicatedMobileMode
              ? 'smartphone'
              : 'tablet',
            updatedAt,
          }),
        });
      } catch {
        // best effort live spicker broadcast
      }
    }

    if (effectiveSyncChannel && isOnline && isSupabaseConfigured()) {
      void publishLiveSpickersToSupabase(
        effectiveSyncChannel,
        latest,
        dedicatedWatchMode ? 'watch' : dedicatedMobileMode ? 'smartphone' : 'tablet',
        updatedAt
      );
    }
  }, [
    dedicatedMobileMode,
    dedicatedWatchMode,
    effectiveSyncChannel,
    isOnline,
    refreshSpickers,
  ]);

  const handleCloudSyncMappe = useCallback(
    async (mappe: OrdnerMappe) => {
      if (!googleUser?.uid || !googleUser.emailVerified) return;
      try {
        await upsertMappeToCloud(googleUser.uid, mappe);
      } catch (err) {
        console.error('Cloud mappe sync error:', err);
      }
    },
    [googleUser?.emailVerified, googleUser?.uid]
  );

  const handleCloudDeleteMappe = useCallback(
    async (id: string) => {
      if (!googleUser?.uid || !googleUser.emailVerified) return;
      try {
        await deleteMappeInCloud(googleUser.uid, id);
      } catch (err) {
        console.error('Cloud mappe delete error:', err);
      }
    },
    [googleUser?.emailVerified, googleUser?.uid]
  );

  const handleCloudSyncHomework = useCallback(
    async (hw: HomeworkItem) => {
      if (!googleUser?.uid || !googleUser.emailVerified) return;
      try {
        await upsertHomeworkToCloud(googleUser.uid, hw);
      } catch (err) {
        console.error('Cloud homework sync error:', err);
      }
    },
    [googleUser?.emailVerified, googleUser?.uid]
  );

  const handleCloudDeleteHomework = useCallback(
    async (id: string) => {
      if (!googleUser?.uid || !googleUser.emailVerified) return;
      try {
        await deleteHomeworkInCloud(googleUser.uid, id);
      } catch (err) {
        console.error('Cloud homework delete error:', err);
      }
    },
    [googleUser?.emailVerified, googleUser?.uid]
  );

  const handleExportBackup = useCallback(async () => {
    const payload = await exportLernPaketBackup();
    const dateStamp = new Date().toISOString().slice(0, 10);
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    await triggerBlobDownload(blob, `lernos-lernpaket-${dateStamp}.lernos-backup.json`);
  }, []);

  const handleImportBackup = useCallback(
    async (file: File): Promise<BackupImportSummary> => {
      const raw = await file.text();
      const summary = await importLernPaketBackup(raw);
      const nextSettings = loadOsSettings();
      setTheme(nextSettings.theme);
      setDeviceMode(nextSettings.deviceMode);
      setSyncChannel(getSyncChannelCode());

      await Promise.all([
        refreshNotebooks(),
        refreshTimetable(),
        refreshMappen(),
        refreshScannedDocs(),
        refreshHomeworks(),
        refreshSpickers(),
        refreshGroupPresentations(),
        refreshWhatsAppChats(),
      ]);

      if (googleUser?.uid && googleUser.emailVerified) {
        const [latestTt, latestMappen, latestDocs, latestHws] = await Promise.all([
          getTimetable(),
          getAllMappen(),
          getAllScannedDocs(),
          getAllHomeworks(),
        ]);
        if (latestTt.length > 0) {
          void syncScheduleToCloud(googleUser.uid, latestTt).catch((err) => {
            console.error('Backup schedule sync error:', err);
          });
        }
        for (const m of latestMappen) {
          void upsertMappeToCloud(googleUser.uid, m).catch((err) => {
            console.error('Backup mappe sync error:', err);
          });
        }
        for (const d of latestDocs) {
          void upsertScannedDocToCloud(googleUser.uid, d).catch((err) => {
            console.error('Backup doc sync error:', err);
          });
        }
        for (const hw of latestHws) {
          void upsertHomeworkToCloud(googleUser.uid, hw).catch((err) => {
            console.error('Backup homework sync error:', err);
          });
        }
      }

      return summary;
    },
    [
      googleUser?.emailVerified,
      googleUser?.uid,
      refreshGroupPresentations,
      refreshHomeworks,
      refreshMappen,
      refreshNotebooks,
      refreshScannedDocs,
      refreshSpickers,
      refreshTimetable,
      refreshWhatsAppChats,
    ]
  );

  const handleCreateHomeworkFromEmail = useCallback(
    async (draft: { title: string; subject: string; notes: string }) => {
      const nowTs = Date.now();
      const hw: HomeworkItem = {
        id: `hw_${nowTs}_${Math.random().toString(36).slice(2, 6)}`,
        title: draft.title || 'Aufgabe aus Gmail',
        subject: draft.subject || 'E-Mail',
        dueDate: addDaysIsoDate(1, new Date()),
        notes: draft.notes,
        priority: 'normal',
        completed: false,
        color: '#E11D48',
        createdAt: nowTs,
        updatedAt: nowTs,
      };
      await saveHomework(hw);
      await handleHomeworksEntriesChanged();
      await handleCloudSyncHomework(hw);
    },
    [handleCloudSyncHomework, handleHomeworksEntriesChanged]
  );

  const handleSaveCalendarEntryFromApp = useCallback(
    async (item: HomeworkItem) => {
      await saveHomework(item);
      await handleHomeworksEntriesChanged();
      await handleCloudSyncHomework(item);
    },
    [handleCloudSyncHomework, handleHomeworksEntriesChanged]
  );

  const handleSelectBook = (id: string) => {
    setActiveBookId(id);
    saveOsSettings({ activeBookId: id });
  };

  const handleSelectNotebook = (id: string) => {
    setActiveNotebookId(id);
    saveOsSettings({ activeNotebookId: id });
  };

  const isActuallySmallScreen = viewportWidth < 768;
  const isPhoneLayout =
    deviceMode === 'smartphone' || (deviceMode === 'auto' && isActuallySmallScreen);
  const isPhonePreviewFrame = deviceMode === 'smartphone' && !isActuallySmallScreen;

  useEffect(() => {
    if (isPhoneLayout && splitMode) {
      setSplitMode(false);
    }
  }, [isPhoneLayout, splitMode]);

  const openApp = (app: AppId) => {
    setSplitMode(false);
    setActiveApp(app);
  };

  const openSplitStudy = () => {
    if (isPhoneLayout) {
      setActiveApp('fachbuch');
      return;
    }
    setActiveApp('fachbuch');
    setSplitMode(true);
  };

  const formattedClock = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('de-DE', {
        hour: '2-digit',
        minute: '2-digit',
      }).format(now);
    } catch {
      return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    }
  }, [now]);

  const formattedDate = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('de-DE', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
      }).format(now);
    } catch {
      return `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.`;
    }
  }, [now]);

  const liveSchedule = useMemo(
    () => getLiveScheduleStatus(scheduleEntries, now),
    [scheduleEntries, now]
  );

  const wallpaperUrl = theme === 'dark' ? DARK_WALLPAPER : LIGHT_WALLPAPER;

  const currentDeviceRole: 'smartphone' | 'tablet' | 'scanner' | 'watch' = dedicatedWatchMode
    ? 'watch'
    : dedicatedMobileMode
    ? 'scanner'
    : isPhoneLayout
    ? 'smartphone'
    : 'tablet';

  const pendingIncomingPair = useMemo(
    () =>
      pairRequests.find(
        (r) =>
          r.status === 'pending' &&
          r.fromDevice !== currentDeviceRole &&
          (r.targetDevice === currentDeviceRole || currentDeviceRole === 'tablet')
      ) ?? null,
    [pairRequests, currentDeviceRole]
  );

  if (dedicatedWatchMode) {
    return (
      <div
        className="h-screen supports-[height:100dvh]:h-dvh w-screen bg-[#07080c] flex flex-col overflow-hidden"
        style={{
          height: '100vh',
          minHeight: '100%',
          width: '100vw',
          backgroundColor: '#07080c',
          color: '#f1f5f9',
        }}
      >
        {updateNotice && (
          <div className="px-4 py-2 bg-cyan-400 text-slate-950 text-xs font-medium flex items-center justify-between gap-2 shrink-0">
            <span className="truncate font-semibold">
              Neue $coolZz.HooD Watch Version {updateNotice.latestVersion} verfügbar.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={updateNotice.downloadUrl}
                target="_blank"
                rel="noreferrer"
                className="px-2.5 py-1 rounded-lg bg-[#07080c] text-white font-semibold"
              >
                Update laden
              </a>
              <button
                type="button"
                onClick={() => setUpdateNotice(null)}
                aria-label="Hinweis schließen"
                className="p-0.5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        {authPromptFromUrl && !googleUser && (
          <div className="px-3 py-2 bg-slate-900 border-b border-cyan-400/30 text-xs text-slate-100 flex items-center justify-between gap-2 shrink-0">
            <span className="truncate">Google-Konto anmelden?</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={isSigningIn}
                onClick={() => void handleGoogleLogin(false)}
                className="px-2.5 py-1 rounded-lg bg-cyan-400 text-slate-950 font-semibold cursor-pointer"
              >
                Anmelden
              </button>
              <button
                type="button"
                onClick={() => setAuthPromptFromUrl(false)}
                className="p-1 text-slate-400 cursor-pointer"
                aria-label="Schließen"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        <div className="flex-1 min-h-0">
          <LernOsWatchApp
            scheduleEntries={scheduleEntries}
            homeworks={homeworks}
            spickers={spickers}
            syncChannel={syncChannel}
            liveSyncState={liveSyncState}
            googleUser={googleUser}
            isSigningIn={isSigningIn}
            authError={authError}
            pairRequests={pairRequests}
            pairedDeviceLabel={pairedDeviceLabel}
            onSyncChannelChange={setSyncChannel}
            onGoogleLogin={() => handleGoogleLogin(false)}
            onGoogleLogout={handleGoogleLogout}
            onClearAuthError={() => setAuthError(null)}
            onTimetableChanged={handleTimetableEntriesChanged}
            onHomeworksChanged={handleHomeworksEntriesChanged}
            onCloudSyncHomework={handleCloudSyncHomework}
            onRespondPairRequest={handleRespondPairRequest}
            onForceSyncPoll={pollLiveSync}
            onRecheckServer={recheckServerConnection}
            onExitToPortal={
              initialMode === 'watch'
                ? onExitToPortal
                : () => setDedicatedWatchMode(false)
            }
          />
        </div>
      </div>
    );
  }

  if (dedicatedMobileMode) {
    return (
      <div className="h-screen w-screen bg-slate-50 dark:bg-[#07080c] flex flex-col overflow-hidden">
        {!isOnline && (
          <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2 shrink-0">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>Offline — Scans werden nach Wiederverbindung synchronisiert.</span>
          </div>
        )}
        {updateNotice && (
          <div className="px-4 py-2 bg-sky-600 text-white text-xs flex items-center justify-between gap-2 shrink-0">
            <span className="truncate">
              Neue $coolZz.HooD Version {updateNotice.latestVersion} verfügbar.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={updateNotice.downloadUrl}
                target="_blank"
                rel="noreferrer"
                className="px-2.5 py-1 rounded-lg bg-white text-sky-700 font-semibold"
              >
                Update laden
              </a>
              <button
                type="button"
                onClick={() => setUpdateNotice(null)}
                aria-label="Hinweis schließen"
                className="p-0.5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        {pendingIncomingPair && (
          <div className="px-4 py-2.5 bg-teal-50 dark:bg-teal-950/60 border-b border-teal-200 dark:border-teal-800 text-xs flex flex-wrap items-center justify-between gap-2 shrink-0">
            <span className="text-slate-800 dark:text-slate-100">
              Kopplungsanfrage von <strong>{pendingIncomingPair.deviceLabel}</strong>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleRespondPairRequest(pendingIncomingPair, true)}
                className="px-3 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-semibold cursor-pointer"
              >
                Bestätigen
              </button>
              <button
                type="button"
                onClick={() => void handleRespondPairRequest(pendingIncomingPair, false)}
                className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Ablehnen
              </button>
            </div>
          </div>
        )}
        {authPromptFromUrl && !googleUser && (
          <div className="px-4 py-2.5 bg-sky-50 dark:bg-slate-900 border-b border-sky-200 dark:border-cyan-400/30 text-xs flex items-center justify-between gap-2 shrink-0">
            <span className="text-slate-800 dark:text-slate-100 font-medium truncate">
              Mit Google anmelden für Cloud-Sync &amp; Docs
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isSigningIn}
                onClick={() => void handleGoogleLogin(false)}
                className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold cursor-pointer"
              >
                {isSigningIn ? 'Anmelden…' : 'Mit Google anmelden'}
              </button>
              <button
                type="button"
                onClick={() => setAuthPromptFromUrl(false)}
                aria-label="Hinweis schließen"
                className="p-1 text-slate-500 dark:text-slate-400 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        <div className="flex-1 min-h-0">
          <ArbeitsblattScannerApp
            scannedDocs={scannedDocs}
            activeDocId={activeScanDocId}
            syncChannel={syncChannel}
            liveSyncState={liveSyncState}
            googleUser={googleUser}
            googleAccessToken={googleAccessToken}
            isSigningIn={isSigningIn}
            authError={authError}
            isPhoneLayout={true}
            dedicatedMobileMode={true}
            mappen={mappen}
            notebooks={notebooks}
            notebookPages={latestPages}
            pairRequests={pairRequests}
            pairedDeviceLabel={pairedDeviceLabel}
            onSelectDoc={setActiveScanDocId}
            onSyncChannelChange={setSyncChannel}
            onGoogleLogin={() => handleGoogleLogin(false)}
            onGoogleDocsLogin={() => handleGoogleLogin(true)}
            onGoogleLogout={handleGoogleLogout}
            onGoogleTokenExpired={handleGoogleTokenExpired}
            onClearAuthError={() => setAuthError(null)}
            onDocsChanged={refreshScannedDocs}
            onMappenChanged={refreshMappen}
            onCloudSyncMappe={handleCloudSyncMappe}
            onOpenOrdner={() => {
              setDedicatedMobileMode(false);
              setActiveApp('ordner');
            }}
            onCreateCalendarEntryFromScan={handleSaveCalendarEntryFromApp}
            onOpenSchulkalender={() => {
              setDedicatedMobileMode(false);
              openApp('schulkalender');
            }}
            onRespondPairRequest={handleRespondPairRequest}
            onForceSyncPoll={pollLiveSync}
            onRecheckServer={recheckServerConnection}
            onFlushPendingDocs={flushPendingLocalDocs}
            onToggleDedicatedMobileMode={() => {
              setDedicatedMobileMode(false);
              setActiveApp(null);
            }}
          />
        </div>
      </div>
    );
  }

  const renderOsViewport = () => (
    <div
      className="relative flex flex-col w-full h-full overflow-hidden bg-slate-100 dark:bg-[#07080c] select-none"
      style={{
        backgroundImage: `url(${wallpaperUrl})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      <div className="absolute inset-0 bg-white/40 dark:bg-gradient-to-b dark:from-[#07080c]/75 dark:via-[#07080c]/55 dark:to-[#07080c]/85 pointer-events-none" />

      {!isOnline && (
        <div className="relative z-40 px-4 py-1.5 bg-amber-50 dark:bg-amber-950/80 border-b border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-center gap-2 shrink-0">
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>Offline-Modus — lokale Inhalte bleiben gespeichert.</span>
        </div>
      )}

      {updateNotice && (
        <div className="relative z-40 px-4 py-1.5 bg-cyan-400 text-slate-950 text-xs font-medium flex items-center justify-between gap-2 shrink-0">
          <span className="truncate font-semibold">
            $coolZz.HooD Update v{updateNotice.latestVersion} bereit (aktuell v{CURRENT_APP_VERSION}).
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={updateNotice.downloadUrl}
              target="_blank"
              rel="noreferrer"
              className="px-2.5 py-1 rounded-md bg-[#07080c] text-white font-semibold"
            >
              APK laden
            </a>
            <button
              type="button"
              onClick={() => setUpdateNotice(null)}
              aria-label="Update-Hinweis schließen"
              className="p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <header className="relative z-30 h-12 px-3 sm:px-5 bg-white/88 dark:bg-[#0b0d14]/90 backdrop-blur-md border-b border-slate-200/80 dark:border-cyan-400/20 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
        <div className="flex items-center gap-2 shrink-0">
          {onExitToPortal && (
            <button
              type="button"
              onClick={onExitToPortal}
              title="Zurück zur $coolZz.HooD-Startseite"
              className="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setActiveApp(null);
              setSplitMode(false);
            }}
            className="inline-flex items-center gap-2 text-sm font-display font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LernOsLogo size={isPhoneLayout ? 24 : 26} />
            <span>$coolZz.HooD</span>
          </button>
          <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline whitespace-nowrap">
            {formattedDate}
          </span>
        </div>

        <button
          type="button"
          onClick={() => openApp('stundenplan')}
          className="hidden md:block flex-1 min-w-0 max-w-md text-center text-xs text-slate-700 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400 truncate transition-colors cursor-pointer"
        >
          {liveSchedule.currentLesson
            ? `${liveSchedule.currentLesson.subject} · ${liveSchedule.currentLesson.room || 'Läuft'}`
            : liveSchedule.nextLesson
            ? `Nächste: ${liveSchedule.nextLesson.subject} (${liveSchedule.nextLesson.startTime})`
            : formattedDate}
        </button>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {googleUser ? (
            <button
              type="button"
              onClick={() => void handleGoogleLogout()}
              title={`Angemeldet als ${googleUser.email || 'Google-Konto'} — tippen zum Abmelden`}
              className="h-8 px-2 sm:px-2.5 rounded-lg bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
              <span className="hidden sm:inline max-w-[110px] truncate">{googleUser.email}</span>
              <LogOut className="w-3.5 h-3.5 shrink-0" />
            </button>
          ) : (
            <button
              type="button"
              disabled={isSigningIn}
              onClick={() => void handleGoogleLogin(false)}
              title="Mit Google anmelden"
              className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300/80 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
            >
              <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                <path fill="#34A853" d="M12 24c3.3 0 6.08-1.09 8.11-2.96l-3.88-3.05c-1.08.72-2.46 1.15-4.23 1.15-3.26 0-6.02-2.2-7-5.16H1.01v3.14C3.05 21.2 7.21 24 12 24Z" />
                <path fill="#FBBC05" d="M5 13.98c-.25-.74-.39-1.53-.39-2.34 0-.81.14-1.6.39-2.34V6.16H1.01C.37 7.45 0 8.91 0 10.44s.37 2.99 1.01 4.28l3.99-3.14Z" />
                <path fill="#EA4335" d="M12 4.75c1.79 0 3.4.62 4.67 1.83l3.5-3.5C18.08 1.19 15.3 0 12 0 7.21 0 3.05 2.8 1.01 6.84l3.99 3.14c.98-2.96 3.74-5.23 7-5.23Z" />
              </svg>
              <span>{isSigningIn ? 'Lädt…' : 'Anmelden'}</span>
            </button>
          )}
          {!isActuallySmallScreen && (
            <div className="flex items-center bg-slate-200/70 dark:bg-slate-800 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => setDeviceMode('auto')}
                title="Automatisch anpassen"
                className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                  deviceMode === 'auto'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Auto</span>
              </button>
              <button
                type="button"
                onClick={() => setDeviceMode('tablet')}
                title="Tablet-Ansicht"
                className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                  deviceMode === 'tablet'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Tablet className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Tablet</span>
              </button>
              <button
                type="button"
                onClick={() => setDeviceMode('smartphone')}
                title="Smartphone-Ansicht"
                className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                  deviceMode === 'smartphone'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Phone</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setHeaderServerNote(null);
              setHeaderServerInput(
                getCustomApiBase() ||
                  getActiveRemoteBase() ||
                  REMOTE_LERNOS_URL ||
                  'https://schoolzzhood.netlify.app'
              );
              setShowHeaderServerModal(true);
            }}
            title="Server-URL anzeigen & einstellen"
            className={`h-8 px-2 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
              liveSyncState === 'connected'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-100 dark:bg-slate-800 border-slate-300/80 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Server className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">Server</span>
          </button>

          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label={theme === 'dark' ? 'Helles Design' : 'Dunkles Design'}
            className="w-8 h-8 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <span className="text-xs font-mono-tabular font-medium text-slate-800 dark:text-slate-200 pl-1">
            {formattedClock}
          </span>
        </div>
      </header>

      <main className="relative z-10 flex-1 min-h-0 overflow-hidden">
        {authPromptFromUrl && !googleUser && (
          <div className="mx-3 mt-3 px-4 py-2.5 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-cyan-400/40 shadow-lg text-xs flex flex-wrap items-center justify-between gap-2 z-40 relative">
            <span className="font-medium text-slate-800 dark:text-slate-100">
              Mit Google anmelden für Cloud-Sync, Docs &amp; Gmail
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isSigningIn}
                onClick={() => void handleGoogleLogin(false)}
                className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold cursor-pointer"
              >
                {isSigningIn ? 'Anmelden…' : 'Mit Google anmelden'}
              </button>
              <button
                type="button"
                onClick={() => setAuthPromptFromUrl(false)}
                aria-label="Hinweis schließen"
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        {authError && activeApp !== null && activeApp !== 'scanner' && activeApp !== 'gmail' && (
          <div className="mx-3 mt-3 px-4 py-2.5 rounded-xl bg-rose-50/95 dark:bg-rose-950/90 border border-rose-200 dark:border-rose-800 shadow-lg text-xs text-rose-700 dark:text-rose-200 flex items-center justify-between gap-2 z-40 relative">
            <span>{authError}</span>
            <button
              type="button"
              onClick={() => setAuthError(null)}
              aria-label="Hinweis schließen"
              className="p-1 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {pendingIncomingPair && (
          <div className="absolute top-3 left-3 right-3 sm:left-auto sm:right-3 z-40 sm:max-w-sm rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-teal-300 dark:border-teal-700 shadow-lg px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                Kopplung: {pendingIncomingPair.deviceLabel}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Kanal {pendingIncomingPair.channel.toUpperCase()} bestätigen?
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleRespondPairRequest(pendingIncomingPair, true)}
                className="px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium cursor-pointer"
              >
                Bestätigen
              </button>
              <button
                type="button"
                onClick={() => void handleRespondPairRequest(pendingIncomingPair, false)}
                className="px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs cursor-pointer"
              >
                Ablehnen
              </button>
            </div>
          </div>
        )}

        {liveIncomingBanner && activeApp !== 'scanner' && (
          <div className="absolute top-3 right-3 z-40 max-w-sm rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-teal-300 dark:border-teal-700 shadow-lg px-3.5 py-2.5 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-teal-500/15 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
              <ScanLine className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                {liveIncomingBanner.scanMode === 'homework'
                  ? `Hausaufgabe (DOC & Bild): ${liveIncomingBanner.title}`
                  : `Live empfangen: ${liveIncomingBanner.title}`}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {liveIncomingBanner.syncStatus === 'scanning'
                  ? 'Foto direkt da — Text wird erkannt…'
                  : liveIncomingBanner.scanMode === 'homework'
                  ? '.DOC erstellt, als Bild bereit & im Schulkalender'
                  : liveIncomingBanner.googleDocUrl
                  ? 'Bereit als Google Docs'
                  : '1:1 auf Tablet gespiegelt'}
              </div>
            </div>
            {liveIncomingBanner.scanMode === 'homework' && (
              <button
                type="button"
                onClick={() => {
                  setLiveIncomingBanner(null);
                  openApp('schulkalender');
                }}
                className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium shrink-0 cursor-pointer"
              >
                Kalender
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveScanDocId(liveIncomingBanner.id);
                setLiveIncomingBanner(null);
                openApp('scanner');
              }}
              className="px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium shrink-0 cursor-pointer"
            >
              Öffnen
            </button>
            <button
              type="button"
              onClick={() => setLiveIncomingBanner(null)}
              aria-label="Hinweis schließen"
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {activeApp === null && (
          <div className="h-full overflow-y-auto os-scroll">
            <HomeWidgets
              books={books}
              activeBookId={activeBookId}
              notebooks={notebooks}
              activeNotebookId={activeNotebookId}
              latestPages={latestPages}
              scheduleEntries={scheduleEntries}
              mappen={mappen}
              scannedDocs={scannedDocs}
              homeworks={homeworks}
              now={now}
              isPhoneLayout={isPhoneLayout}
              liveSyncState={liveSyncState}
              cloudUserEmail={googleUser?.email ?? null}
              syncChannel={effectiveSyncChannel}
              pairedDeviceLabel={pairedDeviceLabel}
              spickersCount={spickers.length}
              groupPresentations={groupPresentations}
              whatsappChats={whatsappChats}
              hasGmailToken={Boolean(googleUser && googleAccessToken)}
              isSigningIn={isSigningIn}
              authError={authError}
              onGoogleLogin={() => handleGoogleLogin(false)}
              onGoogleLogout={handleGoogleLogout}
              onClearAuthError={() => setAuthError(null)}
              onSyncChannelChange={setSyncChannel}
              onRecheckServer={recheckServerConnection}
              onOpenSpicker={() => setShowSpickerModal(true)}
              onOpenApp={openApp}
              onOpenWatch={() => setDedicatedWatchMode(true)}
              onOpenSplitStudy={openSplitStudy}
              onHomeworksChanged={handleHomeworksEntriesChanged}
              onCloudSyncHomework={handleCloudSyncHomework}
              onResetAllStorage={handleResetAllStorage}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
            />
          </div>
        )}

        {activeApp !== null && isPhoneLayout && (
          <div className="h-full pb-16">
            {activeApp === 'fachbuch' && (
              <FachbuchApp
                books={books}
                activeBookId={activeBookId}
                isPhoneLayout={true}
                onSelectBook={handleSelectBook}
                onBooksChanged={refreshBooks}
              />
            )}
            {activeApp === 'collegeblock' && (
              <CollegeblockApp
                notebooks={notebooks}
                activeNotebookId={activeNotebookId}
                mappen={mappen}
                scannedDocs={scannedDocs}
                isPhoneLayout={true}
                onSelectNotebook={handleSelectNotebook}
                onNotebooksChanged={refreshNotebooks}
                onMappenChanged={refreshMappen}
                onDocsChanged={refreshScannedDocs}
                onPublishLiveDoc={publishLiveDoc}
                onCloudSyncMappe={handleCloudSyncMappe}
                onOpenOrdner={() => openApp('ordner')}
                onOpenScanner={() => openApp('scanner')}
              />
            )}
            {activeApp === 'scanner' && (
              <ArbeitsblattScannerApp
                scannedDocs={scannedDocs}
                activeDocId={activeScanDocId}
                syncChannel={syncChannel}
                liveSyncState={liveSyncState}
                googleUser={googleUser}
                googleAccessToken={googleAccessToken}
                isSigningIn={isSigningIn}
                authError={authError}
                isPhoneLayout={true}
                dedicatedMobileMode={false}
                mappen={mappen}
                notebooks={notebooks}
                notebookPages={latestPages}
                pairRequests={pairRequests}
                pairedDeviceLabel={pairedDeviceLabel}
                onSelectDoc={setActiveScanDocId}
                onSyncChannelChange={setSyncChannel}
                onGoogleLogin={() => handleGoogleLogin(false)}
                onGoogleDocsLogin={() => handleGoogleLogin(true)}
                onGoogleLogout={handleGoogleLogout}
                onGoogleTokenExpired={handleGoogleTokenExpired}
                onClearAuthError={() => setAuthError(null)}
                onDocsChanged={refreshScannedDocs}
                onMappenChanged={refreshMappen}
                onCloudSyncMappe={handleCloudSyncMappe}
                onOpenOrdner={() => openApp('ordner')}
                onCreateCalendarEntryFromScan={handleSaveCalendarEntryFromApp}
                onOpenSchulkalender={() => openApp('schulkalender')}
                onRespondPairRequest={handleRespondPairRequest}
                onForceSyncPoll={pollLiveSync}
                onRecheckServer={recheckServerConnection}
                onFlushPendingDocs={flushPendingLocalDocs}
                onToggleDedicatedMobileMode={() => setDedicatedMobileMode(true)}
              />
            )}
            {activeApp === 'ordner' && (
              <MeinOrdnerApp
                mappen={mappen}
                scheduleEntries={scheduleEntries}
                scannedDocs={scannedDocs}
                notebooks={notebooks}
                isPhoneLayout={true}
                onMappenChanged={refreshMappen}
                onCloudSyncMappe={handleCloudSyncMappe}
                onCloudDeleteMappe={handleCloudDeleteMappe}
                onOpenCollegeblock={() => openApp('collegeblock')}
              />
            )}
            {activeApp === 'stundenplan' && (
              <StundenplanApp
                entries={scheduleEntries}
                now={now}
                isPhoneLayout={true}
                onEntriesChanged={handleTimetableEntriesChanged}
                onOpenOrdner={() => openApp('ordner')}
              />
            )}
            {activeApp === 'hausaufgaben' && (
              <HausaufgabenApp
                homeworks={homeworks}
                scheduleEntries={scheduleEntries}
                mappen={mappen}
                isPhoneLayout={true}
                onHomeworksChanged={handleHomeworksEntriesChanged}
                onCloudSyncHomework={handleCloudSyncHomework}
                onCloudDeleteHomework={handleCloudDeleteHomework}
                onAskAiForHomework={(hw) => {
                  setAiPrefillQuestion(
                    `Hilf mir bitte bei dieser Hausaufgabe (${hw.ce ? `${hw.ce} · ` : ''}${hw.subject}): "${hw.title}"${hw.notes ? `. Hinweise: ${hw.notes}` : ''}`
                  );
                  openApp('ki');
                }}
              />
            )}
            {activeApp === 'schulkalender' && (
              <SchulkalenderApp
                homeworks={homeworks}
                scheduleEntries={scheduleEntries}
                mappen={mappen}
                scannedDocs={scannedDocs}
                presentations={groupPresentations}
                isPhoneLayout={true}
                onHomeworksChanged={handleHomeworksEntriesChanged}
                onCloudSyncHomework={handleCloudSyncHomework}
                onCloudDeleteHomework={handleCloudDeleteHomework}
                onOpenScannerDoc={(docId) => {
                  setActiveScanDocId(docId);
                  openApp('scanner');
                }}
                onOpenPresentation={(presentationId) => {
                  setActivePresentationId(presentationId);
                  openApp('gruppenarbeit');
                }}
              />
            )}
            {activeApp === 'ki' && (
              <KiTutorApp
                scheduleEntries={scheduleEntries}
                homeworks={homeworks}
                mappen={mappen}
                books={books}
                activeBookId={activeBookId}
                initialQuestion={aiPrefillQuestion}
                onInitialQuestionConsumed={() => setAiPrefillQuestion(null)}
                spickersCount={spickers.length}
                onOpenSpicker={() => setShowSpickerModal(true)}
                now={now}
              />
            )}
            {activeApp === 'gmail' && (
              <GmailApp
                googleUser={googleUser}
                googleAccessToken={googleAccessToken}
                isSigningIn={isSigningIn}
                authError={authError}
                isPhoneLayout={true}
                scannedDocs={scannedDocs}
                mappen={mappen}
                groupPresentations={groupPresentations}
                composePrefill={gmailComposePrefill}
                onComposePrefillConsumed={() => setGmailComposePrefill(null)}
                onGoogleLogin={() => handleGoogleLogin(true)}
                onGoogleLogout={handleGoogleLogout}
                onGoogleTokenExpired={handleGoogleTokenExpired}
                onClearAuthError={() => setAuthError(null)}
                onCreateHomeworkFromEmail={handleCreateHomeworkFromEmail}
                onOpenGruppenarbeitFromEmail={(t, d) => {
                  setGruppenarbeitDraft({ topic: t, description: d });
                  openApp('gruppenarbeit');
                }}
              />
            )}
            {activeApp === 'gruppenarbeit' && (
              <GruppenarbeitApp
                presentations={groupPresentations}
                books={books}
                activeBookId={activeBookId}
                scannedDocs={scannedDocs}
                mappen={mappen}
                homeworks={homeworks}
                isPhoneLayout={true}
                initialDraft={gruppenarbeitDraft}
                onInitialDraftConsumed={() => setGruppenarbeitDraft(null)}
                initialDeckId={activePresentationId}
                onInitialDeckIdConsumed={() => setActivePresentationId(null)}
                onPresentationsChanged={refreshGroupPresentations}
                onSaveReferatToCalendar={handleSaveCalendarEntryFromApp}
                onOpenSchulkalender={() => openApp('schulkalender')}
                onSendPresentationByMail={(prefill) => {
                  setGmailComposePrefill(prefill);
                  openApp('gmail');
                }}
              />
            )}
            {activeApp === 'whatsapp' && (
              <WhatsAppApp
                chats={whatsappChats}
                syncChannel={effectiveSyncChannel}
                isPhoneLayout={true}
                liveSyncState={liveSyncState}
                onChatsChanged={refreshWhatsAppChats}
                onRecheckServer={recheckServerConnection}
              />
            )}
          </div>
        )}

        {activeApp === 'fachbuch' && !splitMode && !isPhoneLayout && (
          <div className="h-full w-full">
            <FachbuchApp
              books={books}
              activeBookId={activeBookId}
              isPhoneLayout={false}
              onSelectBook={handleSelectBook}
              onBooksChanged={refreshBooks}
              onClose={() => setActiveApp(null)}
            />
          </div>
        )}

        {activeApp !== null &&
          !(activeApp === 'fachbuch' && !splitMode) &&
          !isPhoneLayout && (
            <div className={splitMode ? 'h-full grid grid-cols-2' : 'h-full p-3 sm:p-4 pb-20'}>
              {splitMode ? (
                <>
                  <div className="h-full w-full overflow-hidden">
                    <FachbuchApp
                      books={books}
                      activeBookId={activeBookId}
                      isPhoneLayout={false}
                      onSelectBook={handleSelectBook}
                      onBooksChanged={refreshBooks}
                      onClose={() => {
                        setSplitMode(false);
                        setActiveApp('collegeblock');
                      }}
                    />
                  </div>

                  <div className="h-full p-3 pb-20">
                    <OsWindow
                      appId="collegeblock"
                      title="Collegeblock"
                      icon={<PenTool className="w-4 h-4" />}
                      isSplitActive={true}
                      canSplit={true}
                      onToggleSplit={() => setSplitMode(false)}
                      onMinimize={() => {
                        setSplitMode(false);
                        setActiveApp(null);
                      }}
                      onClose={() => {
                        setSplitMode(false);
                        setActiveApp('fachbuch');
                      }}
                    >
                      <CollegeblockApp
                        notebooks={notebooks}
                        activeNotebookId={activeNotebookId}
                        mappen={mappen}
                        scannedDocs={scannedDocs}
                        isPhoneLayout={false}
                        onSelectNotebook={handleSelectNotebook}
                        onNotebooksChanged={refreshNotebooks}
                        onMappenChanged={refreshMappen}
                        onDocsChanged={refreshScannedDocs}
                        onPublishLiveDoc={publishLiveDoc}
                        onCloudSyncMappe={handleCloudSyncMappe}
                        onOpenOrdner={() => openApp('ordner')}
                        onOpenScanner={() => openApp('scanner')}
                      />
                    </OsWindow>
                  </div>
                </>
              ) : (
                <div className="h-full max-w-[1360px] mx-auto">
                  {activeApp === 'collegeblock' && (
                    <OsWindow
                      appId="collegeblock"
                      title="Collegeblock"
                      icon={<PenTool className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={true}
                      onToggleSplit={() => setSplitMode(true)}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <CollegeblockApp
                        notebooks={notebooks}
                        activeNotebookId={activeNotebookId}
                        mappen={mappen}
                        scannedDocs={scannedDocs}
                        isPhoneLayout={false}
                        onSelectNotebook={handleSelectNotebook}
                        onNotebooksChanged={refreshNotebooks}
                        onMappenChanged={refreshMappen}
                        onDocsChanged={refreshScannedDocs}
                        onPublishLiveDoc={publishLiveDoc}
                        onCloudSyncMappe={handleCloudSyncMappe}
                        onOpenOrdner={() => openApp('ordner')}
                        onOpenScanner={() => openApp('scanner')}
                      />
                    </OsWindow>
                  )}

                  {activeApp === 'ordner' && (
                    <OsWindow
                      appId="ordner"
                      title="Mein Ordner"
                      icon={<Folder className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={false}
                      onToggleSplit={() => {}}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <MeinOrdnerApp
                        mappen={mappen}
                        scheduleEntries={scheduleEntries}
                        scannedDocs={scannedDocs}
                        notebooks={notebooks}
                        isPhoneLayout={false}
                        onMappenChanged={refreshMappen}
                        onCloudSyncMappe={handleCloudSyncMappe}
                        onCloudDeleteMappe={handleCloudDeleteMappe}
                        onOpenCollegeblock={() => openApp('collegeblock')}
                      />
                    </OsWindow>
                  )}

                  {activeApp === 'scanner' && (
                    <OsWindow
                      appId="scanner"
                      title="Arbeitsblatt-Scanner & Google Docs"
                      icon={<ScanLine className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={false}
                      onToggleSplit={() => {}}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <ArbeitsblattScannerApp
                        scannedDocs={scannedDocs}
                        activeDocId={activeScanDocId}
                        syncChannel={syncChannel}
                        liveSyncState={liveSyncState}
                        googleUser={googleUser}
                        googleAccessToken={googleAccessToken}
                        isSigningIn={isSigningIn}
                        authError={authError}
                        isPhoneLayout={false}
                        dedicatedMobileMode={false}
                        mappen={mappen}
                        notebooks={notebooks}
                        notebookPages={latestPages}
                        pairRequests={pairRequests}
                        pairedDeviceLabel={pairedDeviceLabel}
                        onSelectDoc={setActiveScanDocId}
                        onSyncChannelChange={setSyncChannel}
                        onGoogleLogin={() => handleGoogleLogin(false)}
                        onGoogleDocsLogin={() => handleGoogleLogin(true)}
                        onGoogleLogout={handleGoogleLogout}
                        onGoogleTokenExpired={handleGoogleTokenExpired}
                        onClearAuthError={() => setAuthError(null)}
                        onDocsChanged={refreshScannedDocs}
                        onMappenChanged={refreshMappen}
                        onCloudSyncMappe={handleCloudSyncMappe}
                        onOpenOrdner={() => openApp('ordner')}
                        onCreateCalendarEntryFromScan={handleSaveCalendarEntryFromApp}
                        onOpenSchulkalender={() => openApp('schulkalender')}
                        onRespondPairRequest={handleRespondPairRequest}
                        onForceSyncPoll={pollLiveSync}
                        onRecheckServer={recheckServerConnection}
                        onFlushPendingDocs={flushPendingLocalDocs}
                        onToggleDedicatedMobileMode={() => setDedicatedMobileMode(true)}
                      />
                    </OsWindow>
                  )}

                  {activeApp === 'stundenplan' && (
                    <OsWindow
                      appId="stundenplan"
                      title="Stundenplan"
                      icon={<CalendarDays className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={false}
                      onToggleSplit={() => {}}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <StundenplanApp
                        entries={scheduleEntries}
                        now={now}
                        isPhoneLayout={false}
                        onEntriesChanged={handleTimetableEntriesChanged}
                        onOpenOrdner={() => openApp('ordner')}
                      />
                    </OsWindow>
                  )}

                  {activeApp === 'hausaufgaben' && (
                    <OsWindow
                      appId="hausaufgaben"
                      title="Hausaufgaben"
                      icon={<CheckSquare className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={false}
                      onToggleSplit={() => {}}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <HausaufgabenApp
                        homeworks={homeworks}
                        scheduleEntries={scheduleEntries}
                        mappen={mappen}
                        isPhoneLayout={false}
                        onHomeworksChanged={handleHomeworksEntriesChanged}
                        onCloudSyncHomework={handleCloudSyncHomework}
                        onCloudDeleteHomework={handleCloudDeleteHomework}
                        onAskAiForHomework={(hw) => {
                          setAiPrefillQuestion(
                            `Hilf mir bitte bei dieser Hausaufgabe (${hw.ce ? `${hw.ce} · ` : ''}${hw.subject}): "${hw.title}"${hw.notes ? `. Hinweise: ${hw.notes}` : ''}`
                          );
                          openApp('ki');
                        }}
                      />
                    </OsWindow>
                  )}

                  {activeApp === 'schulkalender' && (
                    <OsWindow
                      appId="schulkalender"
                      title="Schulkalender · Hausaufgaben, Referate & Klausuren"
                      icon={<CalendarCheck className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={false}
                      onToggleSplit={() => {}}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <SchulkalenderApp
                        homeworks={homeworks}
                        scheduleEntries={scheduleEntries}
                        mappen={mappen}
                        scannedDocs={scannedDocs}
                        presentations={groupPresentations}
                        isPhoneLayout={false}
                        onHomeworksChanged={handleHomeworksEntriesChanged}
                        onCloudSyncHomework={handleCloudSyncHomework}
                        onCloudDeleteHomework={handleCloudDeleteHomework}
                        onOpenScannerDoc={(docId) => {
                          setActiveScanDocId(docId);
                          openApp('scanner');
                        }}
                        onOpenPresentation={(presentationId) => {
                          setActivePresentationId(presentationId);
                          openApp('gruppenarbeit');
                        }}
                      />
                    </OsWindow>
                  )}

                  {activeApp === 'ki' && (
                    <OsWindow
                      appId="ki"
                      title="KI-Lernassistent"
                      icon={<Sparkles className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={false}
                      onToggleSplit={() => {}}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <KiTutorApp
                        scheduleEntries={scheduleEntries}
                        homeworks={homeworks}
                        mappen={mappen}
                        books={books}
                        activeBookId={activeBookId}
                        initialQuestion={aiPrefillQuestion}
                        onInitialQuestionConsumed={() => setAiPrefillQuestion(null)}
                        spickersCount={spickers.length}
                        onOpenSpicker={() => setShowSpickerModal(true)}
                        now={now}
                      />
                    </OsWindow>
                  )}

                  {activeApp === 'gmail' && (
                    <OsWindow
                      appId="gmail"
                      title="Gmail · Lehrer-Mails & Aufgaben senden"
                      icon={<Mail className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={false}
                      onToggleSplit={() => {}}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <GmailApp
                        googleUser={googleUser}
                        googleAccessToken={googleAccessToken}
                        isSigningIn={isSigningIn}
                        authError={authError}
                        isPhoneLayout={false}
                        scannedDocs={scannedDocs}
                        mappen={mappen}
                        groupPresentations={groupPresentations}
                        composePrefill={gmailComposePrefill}
                        onComposePrefillConsumed={() => setGmailComposePrefill(null)}
                        onGoogleLogin={() => handleGoogleLogin(true)}
                        onGoogleLogout={handleGoogleLogout}
                        onGoogleTokenExpired={handleGoogleTokenExpired}
                        onClearAuthError={() => setAuthError(null)}
                        onCreateHomeworkFromEmail={handleCreateHomeworkFromEmail}
                        onOpenGruppenarbeitFromEmail={(t, d) => {
                          setGruppenarbeitDraft({ topic: t, description: d });
                          openApp('gruppenarbeit');
                        }}
                      />
                    </OsWindow>
                  )}

                  {activeApp === 'gruppenarbeit' && (
                    <OsWindow
                      appId="gruppenarbeit"
                      title="Gruppenarbeit · KI-PowerPoint & Farb-Aufteilung"
                      icon={<Users className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={false}
                      onToggleSplit={() => {}}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <GruppenarbeitApp
                        presentations={groupPresentations}
                        books={books}
                        activeBookId={activeBookId}
                        scannedDocs={scannedDocs}
                        mappen={mappen}
                        homeworks={homeworks}
                        isPhoneLayout={false}
                        initialDraft={gruppenarbeitDraft}
                        onInitialDraftConsumed={() => setGruppenarbeitDraft(null)}
                        initialDeckId={activePresentationId}
                        onInitialDeckIdConsumed={() => setActivePresentationId(null)}
                        onPresentationsChanged={refreshGroupPresentations}
                        onSaveReferatToCalendar={handleSaveCalendarEntryFromApp}
                        onOpenSchulkalender={() => openApp('schulkalender')}
                        onSendPresentationByMail={(prefill) => {
                          setGmailComposePrefill(prefill);
                          openApp('gmail');
                        }}
                      />
                    </OsWindow>
                  )}

                  {activeApp === 'whatsapp' && (
                    <OsWindow
                      appId="whatsapp"
                      title="WhatsApp · Ausgewählte Chats (Stumm)"
                      icon={<MessageCircle className="w-4 h-4" />}
                      isSplitActive={false}
                      canSplit={false}
                      onToggleSplit={() => {}}
                      onMinimize={() => setActiveApp(null)}
                      onClose={() => setActiveApp(null)}
                    >
                      <WhatsAppApp
                        chats={whatsappChats}
                        syncChannel={effectiveSyncChannel}
                        isPhoneLayout={false}
                        liveSyncState={liveSyncState}
                        onChatsChanged={refreshWhatsAppChats}
                        onRecheckServer={recheckServerConnection}
                      />
                    </OsWindow>
                  )}
                </div>
              )}
            </div>
          )}
      </main>

      {isPhoneLayout ? (
        <nav
          aria-label="Smartphone OS Navigation"
          className="absolute bottom-0 left-0 right-0 z-30 h-16 bg-white/95 dark:bg-[#0b0d14]/95 backdrop-blur-md border-t border-slate-200 dark:border-cyan-400/20 flex items-center overflow-x-auto os-scroll snap-x px-1 gap-0.5"
        >
          <button
            type="button"
            onClick={() => openApp('fachbuch')}
            className={`min-w-[54px] flex-1 min-h-[46px] snap-start flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors cursor-pointer ${
              activeApp === 'fachbuch'
                ? 'text-cyan-600 dark:text-cyan-300 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span className="text-[10px] font-medium whitespace-nowrap">Buch</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('collegeblock')}
            className={`min-w-[54px] flex-1 min-h-[46px] snap-start flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors cursor-pointer ${
              activeApp === 'collegeblock'
                ? 'text-cyan-600 dark:text-cyan-300 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <PenTool className="w-4 h-4" />
            <span className="text-[10px] font-medium whitespace-nowrap">Block</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('scanner')}
            className={`min-w-[54px] flex-1 min-h-[46px] snap-start flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors cursor-pointer ${
              activeApp === 'scanner'
                ? 'text-teal-600 dark:text-teal-300 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <ScanLine className="w-4 h-4" />
            <span className="text-[10px] font-medium whitespace-nowrap">Scan</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('ordner')}
            className={`min-w-[54px] flex-1 min-h-[46px] snap-start flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors cursor-pointer ${
              activeApp === 'ordner'
                ? 'text-cyan-600 dark:text-cyan-300 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Folder className="w-4 h-4" />
            <span className="text-[10px] font-medium whitespace-nowrap">Ordner</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('stundenplan')}
            className={`min-w-[54px] flex-1 min-h-[46px] snap-start flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors cursor-pointer ${
              activeApp === 'stundenplan'
                ? 'text-cyan-600 dark:text-cyan-300 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <CalendarDays className="w-4 h-4" />
            <span className="text-[10px] font-medium whitespace-nowrap">Plan</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('hausaufgaben')}
            className={`min-w-[54px] flex-1 min-h-[46px] snap-start flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors cursor-pointer ${
              activeApp === 'hausaufgaben'
                ? 'text-yellow-600 dark:text-yellow-300 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <CheckSquare className="w-4 h-4" />
            <span className="text-[10px] font-medium whitespace-nowrap">Aufg.</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('schulkalender')}
            className={`min-w-[54px] flex-1 min-h-[46px] snap-start flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors cursor-pointer ${
              activeApp === 'schulkalender'
                ? 'text-indigo-600 dark:text-indigo-300 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <CalendarCheck className="w-4 h-4" />
            <span className="text-[10px] font-medium whitespace-nowrap">Kalender</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('ki')}
            className={`min-w-[54px] flex-1 min-h-[46px] snap-start flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors cursor-pointer ${
              activeApp === 'ki'
                ? 'text-violet-600 dark:text-violet-300 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span className="text-[10px] font-medium whitespace-nowrap">KI</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('gmail')}
            className={`min-w-[54px] flex-1 min-h-[46px] snap-start flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors cursor-pointer ${
              activeApp === 'gmail'
                ? 'text-rose-600 dark:text-rose-300 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Mail className="w-4 h-4" />
            <span className="text-[10px] font-medium whitespace-nowrap">Gmail</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('gruppenarbeit')}
            className={`min-w-[54px] flex-1 min-h-[46px] snap-start flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors cursor-pointer ${
              activeApp === 'gruppenarbeit'
                ? 'text-indigo-600 dark:text-indigo-300 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Users className="w-4 h-4" />
            <span className="text-[10px] font-medium whitespace-nowrap">Gruppe</span>
          </button>

          <button
            type="button"
            onClick={() => openApp('whatsapp')}
            className={`min-w-[54px] flex-1 min-h-[46px] snap-start flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors cursor-pointer relative ${
              activeApp === 'whatsapp'
                ? 'text-emerald-600 dark:text-emerald-300 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <MessageCircle className="w-4 h-4" />
            <span className="text-[10px] font-medium whitespace-nowrap">Chats</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveApp(null)}
            className={`min-w-[54px] flex-1 min-h-[46px] snap-start flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors cursor-pointer ${
              activeApp === null
                ? 'text-cyan-600 dark:text-cyan-300 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Home className="w-4 h-4" />
            <span className="text-[10px] font-medium whitespace-nowrap">Home</span>
          </button>
        </nav>
      ) : (
        !(activeApp === 'fachbuch' && !splitMode) && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 max-w-[96vw] overflow-x-auto">
            <nav
              aria-label="Tablet OS Dock"
              className="flex items-center gap-1 px-2.5 py-2 rounded-2xl bg-white/90 dark:bg-[#0b0d14]/92 backdrop-blur-xl border border-slate-200/90 dark:border-cyan-400/25 shadow-xl"
            >
              <DockButton
                active={activeApp === null}
                icon={<Home className="w-4 h-4" />}
                label="Widgets"
                onClick={() => {
                  setSplitMode(false);
                  setActiveApp(null);
                }}
              />
              <div className="w-px h-6 bg-slate-200 dark:bg-slate-700 mx-0.5" />
              <DockButton
                active={!splitMode && activeApp === 'fachbuch'}
                icon={<BookOpen className="w-4 h-4" />}
                label="Fachbuch"
                onClick={() => openApp('fachbuch')}
              />
              <DockButton
                active={!splitMode && activeApp === 'collegeblock'}
                icon={<PenTool className="w-4 h-4" />}
                label="Collegeblock"
                onClick={() => openApp('collegeblock')}
              />
              <DockButton
                active={activeApp === 'scanner'}
                icon={<ScanLine className="w-4 h-4" />}
                label="Scanner"
                onClick={() => openApp('scanner')}
              />
              <DockButton
                active={activeApp === 'ordner'}
                icon={<Folder className="w-4 h-4" />}
                label="Mein Ordner"
                onClick={() => openApp('ordner')}
              />
              <DockButton
                active={activeApp === 'stundenplan'}
                icon={<CalendarDays className="w-4 h-4" />}
                label="Stundenplan"
                onClick={() => openApp('stundenplan')}
              />
              <DockButton
                active={activeApp === 'hausaufgaben'}
                icon={<CheckSquare className="w-4 h-4" />}
                label="Hausaufgaben"
                onClick={() => openApp('hausaufgaben')}
              />
              <DockButton
                active={activeApp === 'schulkalender'}
                icon={<CalendarCheck className="w-4 h-4" />}
                label="Schulkalender"
                onClick={() => openApp('schulkalender')}
              />
              <DockButton
                active={activeApp === 'ki'}
                icon={<Sparkles className="w-4 h-4" />}
                label="KI-Tutor"
                onClick={() => openApp('ki')}
              />
              <DockButton
                active={activeApp === 'gmail'}
                icon={<Mail className="w-4 h-4" />}
                label="Gmail"
                onClick={() => openApp('gmail')}
              />
              <DockButton
                active={activeApp === 'gruppenarbeit'}
                icon={<Users className="w-4 h-4" />}
                label="Gruppenarbeit"
                onClick={() => openApp('gruppenarbeit')}
              />
              <DockButton
                active={activeApp === 'whatsapp'}
                icon={<MessageCircle className="w-4 h-4" />}
                label="WhatsApp"
                onClick={() => openApp('whatsapp')}
              />
              <div className="w-px h-6 bg-slate-200 dark:bg-slate-700 mx-0.5" />
              <DockButton
                active={splitMode}
                icon={<Columns2 className="w-4 h-4" />}
                label="Split-Screen"
                onClick={openSplitStudy}
              />
            </nav>
          </div>
        )
      )}

      <SpickerDesignerModal
        isOpen={showSpickerModal}
        onClose={() => setShowSpickerModal(false)}
        books={books}
        activeBookId={activeBookId}
        scannedDocs={scannedDocs}
        mappen={mappen}
        scheduleEntries={scheduleEntries}
        spickers={spickers}
        onSpickersChanged={handleSpickersChanged}
      />

      {showHeaderServerModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-cyan-500/12 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
                  <Server className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    Server-URL einstellen
                  </h3>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular truncate">
                    Aktiv: {getCustomApiBase() || getActiveRemoteBase() || REMOTE_LERNOS_URL}
                  </div>
                </div>
              </div>
              <button
                type="button"
                aria-label="Dialog schließen"
                onClick={() => setShowHeaderServerModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Schnellauswahl Server-URL:
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setHeaderServerInput(REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app')}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-cyan-500/15 text-[11px] font-mono-tabular text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  schoolzzhood.netlify.app
                </button>
                <button
                  type="button"
                  onClick={() => setHeaderServerInput(SHARED_LERNOS_URL)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-cyan-500/15 text-[11px] font-mono-tabular text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Live-Server (AI Studio)
                </button>
              </div>
            </div>

            <input
              type="url"
              value={headerServerInput}
              onChange={(e) => setHeaderServerInput(e.target.value)}
              placeholder={REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app'}
              className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-mono-tabular text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-500"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={headerServerChecking}
                onClick={async () => {
                  setHeaderServerChecking(true);
                  setHeaderServerNote(null);
                  const ok = await recheckServerConnection(headerServerInput);
                  setHeaderServerChecking(false);
                  if (ok) {
                    const active = getCustomApiBase() || getActiveRemoteBase() || REMOTE_LERNOS_URL;
                    setHeaderServerNote(`Verbunden: ${active}`);
                  } else {
                    setHeaderServerNote('Server-URL nicht erreichbar. Prüfe die Adresse.');
                  }
                }}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-slate-900 dark:bg-cyan-400 text-white dark:text-slate-950 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {headerServerChecking ? 'Prüfe…' : 'Speichern & testen'}
              </button>
              <button
                type="button"
                disabled={headerServerChecking}
                onClick={async () => {
                  const stdUrl = REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app';
                  setHeaderServerInput(stdUrl);
                  setHeaderServerChecking(true);
                  setHeaderServerNote(null);
                  const ok = await recheckServerConnection('');
                  setHeaderServerChecking(false);
                  setHeaderServerNote(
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

            {headerServerNote && (
              <div className="rounded-xl px-3 py-2 text-xs bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100">
                {headerServerNote}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );

  if (isPhonePreviewFrame) {
    return (
      <div className="h-screen w-screen bg-slate-200 dark:bg-[#07080c] flex items-center justify-center p-4 overflow-hidden">
        <div className="w-full max-w-[412px] h-full max-h-[844px] rounded-[34px] border-[7px] border-slate-900 dark:border-[#1c2333] shadow-2xl overflow-hidden">
          {renderOsViewport()}
        </div>
      </div>
    );
  }

  return <div className="h-screen w-screen overflow-hidden">{renderOsViewport()}</div>;
};

const DockButton: React.FC<{
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}> = ({ active, icon, label, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`min-h-[40px] px-3.5 rounded-xl text-xs flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
      active
        ? 'bg-cyan-400 text-slate-950 font-bold shadow-xs'
        : 'text-slate-700 dark:text-slate-200 font-medium hover:bg-slate-100 dark:hover:bg-slate-800/90'
    }`}
  >
    {icon}
    <span>{label}</span>
  </button>
);
