import React, { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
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
  resolveExternalAppOrigin,
  setCustomApiBase,
  verifyExternalOriginReachable,
  verifyServerHealth,
} from '../../lib/apiBase';
import type { CloudUser } from '../../lib/firebase';
import {
  ensureCleanZeroStateMigration,
  getAllHomeworks,
  getAllSpickerCards,
  getSyncChannelCode,
  getTimetable,
  loadDefaultPfaTimetable,
  replaceSpickerCards,
  replaceTimetableEntries,
  saveHomework,
  setSyncChannelCode,
} from '../../lib/storage';
import {
  fetchSupabaseLiveSnapshot,
  isSupabaseConfigured,
  publishLiveHomeworksToSupabase,
  publishLiveTimetableToSupabase,
  subscribeSupabaseLiveChannel,
} from '../../lib/supabaseSync';
import type {
  HomeworkItem,
  LivePairRequest,
  ScheduleEntry,
  SpickerCard,
} from '../../types/os';
import type { LiveSyncConnectionState } from '../apps/ArbeitsblattScannerApp';
import { LernOsWatchApp } from '../apps/LernOsWatchApp';

const TIMETABLE_UPDATED_AT_KEY = 'lernos_timetable_updated_at_v1';
const HOMEWORKS_UPDATED_AT_KEY = 'lernos_homeworks_updated_at_v1';
const SPICKERS_UPDATED_AT_KEY = 'lernos_spickers_updated_at_v1';
const CURRENT_APP_VERSION = '2.0.0-alpha';

interface WatchWorkspaceProps {
  onExitToPortal?: () => void;
}

export const WatchWorkspace: React.FC<WatchWorkspaceProps> = ({
  onExitToPortal,
}) => {
  const [scheduleEntries, setScheduleEntries] = useState<ScheduleEntry[]>([]);
  const [homeworks, setHomeworks] = useState<HomeworkItem[]>([]);
  const [spickers, setSpickers] = useState<SpickerCard[]>([]);
  const [syncChannel, setSyncChannel] = useState<string>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlChannel = params.get('channel')?.trim();
      if (urlChannel && urlChannel.length >= 3) {
        return setSyncChannelCode(urlChannel);
      }
    } catch {
      // ignore
    }
    return getSyncChannelCode();
  });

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
  const [googleUser, setGoogleUser] = useState<CloudUser | null>(null);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authPromptFromUrl, setAuthPromptFromUrl] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('auth') === 'google';
  });

  const isOnline = useOnlineStatus();
  const [liveSyncState, setLiveSyncState] = useState<LiveSyncConnectionState>(() =>
    typeof navigator !== 'undefined' && navigator.onLine ? 'local' : 'offline'
  );

  const effectiveSyncChannel = googleUser?.email ? googleUser.email.toLowerCase() : syncChannel;

  const refreshTimetable = useCallback(async (): Promise<ScheduleEntry[]> => {
    try {
      const list = await getTimetable();
      if (list.length > 0) {
        setScheduleEntries(list);
        return list;
      }
      const fallback = await loadDefaultPfaTimetable();
      setScheduleEntries(fallback);
      return fallback;
    } catch {
      try {
        const fallback = await loadDefaultPfaTimetable();
        setScheduleEntries(fallback);
        return fallback;
      } catch {
        setScheduleEntries([]);
        return [];
      }
    }
  }, []);

  const refreshHomeworks = useCallback(async () => {
    try {
      const list = await getAllHomeworks();
      setHomeworks(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const refreshSpickers = useCallback(async () => {
    try {
      const list = await getAllSpickerCards();
      setSpickers(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const initLocalData = async () => {
      try {
        await ensureCleanZeroStateMigration();
      } catch {
        // continue with defaults even if migration fails in restricted WebView
      }
      if (cancelled) return;
      await Promise.all([
        refreshTimetable(),
        refreshHomeworks(),
        refreshSpickers(),
      ]);
    };
    void initLocalData();
    return () => {
      cancelled = true;
    };
  }, [refreshHomeworks, refreshSpickers, refreshTimetable]);

  useEffect(() => {
    let active = true;
    void probeActiveApiBase()
      .then(async () => {
        if (!active) return;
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
            // silent fallback
          }
        }
      })
      .catch(() => {
        if (active) setApiBaseReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Lazy auth listener so Watch never blocks cold boot evaluating Firebase unless needed
  useEffect(() => {
    if (isEmbeddedApkHost() && !authPromptFromUrl) return;
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    void import('../../lib/googleAuth')
      .then(({ initAuth }) => {
        if (cancelled) return;
        unsubscribe = initAuth(
          (user) => setGoogleUser(user),
          (user) => setGoogleUser(user)
        );
      })
      .catch(() => {
        // auth optional on Watch
      });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [authPromptFromUrl]);

  useEffect(() => {
    if (googleUser && authPromptFromUrl) {
      setAuthPromptFromUrl(false);
    }
  }, [authPromptFromUrl, googleUser]);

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

  const handleGoogleLogin = useCallback(async () => {
    try {
      setAuthError(null);
      if (isEmbeddedApkHost()) {
        const targetOrigin = resolveExternalAppOrigin();
        const chromeUrl = buildChromeAuthUrl('watch', effectiveSyncChannel);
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
            'Öffentliche Web-URL noch nicht freigegeben. Du kannst direkt den Sync-Code (z. B. PFA-26-27B) ohne Google-Anmeldung nutzen.'
          );
        }
        return;
      }
      setIsSigningIn(true);
      const { googleSignIn } = await import('../../lib/googleAuth');
      const res = await googleSignIn(false);
      if (res) {
        setGoogleUser(res.user);
      }
    } catch (err) {
      try {
        const { formatGoogleAuthError } = await import('../../lib/googleAuth');
        setAuthError(formatGoogleAuthError(err));
      } catch {
        setAuthError(err instanceof Error ? err.message : 'Anmeldung fehlgeschlagen.');
      }
    } finally {
      setIsSigningIn(false);
    }
  }, [effectiveSyncChannel]);

  const handleGoogleLogout = useCallback(async () => {
    setAuthError(null);
    try {
      const { logout } = await import('../../lib/googleAuth');
      await logout();
    } catch {
      // ignore
    }
    setGoogleUser(null);
  }, []);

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
      try {
        await replaceTimetableEntries(payload.entries);
        localStorage.setItem(TIMETABLE_UPDATED_AT_KEY, String(incomingUpdatedAt));
      } catch {
        // best effort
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
      try {
        const localList = await getAllHomeworks();
        const localById = new Map(localList.map((h) => [h.id, h]));
        for (const item of payload.homeworks) {
          const localMatch = localById.get(item.id);
          if (!localMatch || localMatch.updatedAt <= item.updatedAt) {
            await saveHomework(item);
          }
        }
        localStorage.setItem(HOMEWORKS_UPDATED_AT_KEY, String(incomingUpdatedAt));
      } catch {
        // best effort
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
      try {
        await replaceSpickerCards(payload.spickers);
        localStorage.setItem(SPICKERS_UPDATED_AT_KEY, String(incomingUpdatedAt));
      } catch {
        // best effort
      }
      await refreshSpickers();
    },
    [refreshSpickers]
  );

  const pollLiveSync = useCallback(async () => {
    if (!apiBaseReady || !effectiveSyncChannel) return;
    if (!isOnline) {
      setLiveSyncState('offline');
      return;
    }

    if (!isApiReachable()) {
      await probeActiveApiBase();
    }

    if (isApiReachable()) {
      try {
        const [ttRes, hwRes, spRes, pairRes] = await Promise.all([
          fetch(getApiUrl(`/api/live-timetable/list?channel=${encodeURIComponent(effectiveSyncChannel)}`)),
          fetch(getApiUrl(`/api/live-homeworks/list?channel=${encodeURIComponent(effectiveSyncChannel)}`)),
          fetch(getApiUrl(`/api/live-spicker/list?channel=${encodeURIComponent(effectiveSyncChannel)}`)),
          fetch(getApiUrl(`/api/live-sync/pair/status?channel=${encodeURIComponent(effectiveSyncChannel)}`)),
        ]);

        if (ttRes.ok || hwRes.ok || spRes.ok || pairRes.ok) {
          setLiveSyncState('connected');
        }

        if (ttRes.ok) {
          const ttJson = (await ttRes.json()) as { entries?: ScheduleEntry[] | null; updatedAt?: number };
          if (Array.isArray(ttJson.entries)) {
            await mergeIncomingTimetable({ entries: ttJson.entries, updatedAt: ttJson.updatedAt });
          }
        }
        if (hwRes.ok) {
          const hwJson = (await hwRes.json()) as { homeworks?: HomeworkItem[] | null; updatedAt?: number };
          if (Array.isArray(hwJson.homeworks)) {
            await mergeIncomingHomeworks({ homeworks: hwJson.homeworks, updatedAt: hwJson.updatedAt });
          }
        }
        if (spRes.ok) {
          const spJson = (await spRes.json()) as { spickers?: SpickerCard[] | null; updatedAt?: number };
          if (Array.isArray(spJson.spickers)) {
            await mergeIncomingSpicker({ spickers: spJson.spickers, updatedAt: spJson.updatedAt });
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
        return;
      } catch {
        // fallback below
      }
    }

    if (isSupabaseConfigured()) {
      try {
        const sbSnap = await fetchSupabaseLiveSnapshot(effectiveSyncChannel);
        if (sbSnap) {
          setLiveSyncState('connected');
          if (sbSnap.timetable) await mergeIncomingTimetable(sbSnap.timetable);
          if (sbSnap.homeworks) await mergeIncomingHomeworks(sbSnap.homeworks);
          if (sbSnap.spickers) await mergeIncomingSpicker(sbSnap.spickers);
          return;
        }
      } catch {
        // ignore
      }
    }

    if (isEmbeddedApkHost() && getCustomApiBase()) {
      setLiveSyncState('unreachable');
    } else {
      setLiveSyncState('local');
    }
  }, [
    apiBaseReady,
    applyPairUpdate,
    effectiveSyncChannel,
    isOnline,
    mergeIncomingHomeworks,
    mergeIncomingSpicker,
    mergeIncomingTimetable,
  ]);

  const recheckServerConnection = useCallback(
    async (customUrl?: string): Promise<boolean> => {
      if (customUrl !== undefined) {
        const trimmed = customUrl.trim();
        if (!trimmed) {
          setCustomApiBase(null);
        } else {
          const normalized = normalizeServerUrl(trimmed);
          if (!normalized) return false;
          const customReachable = await verifyServerHealth(normalized);
          if (!customReachable) return false;
          setCustomApiBase(normalized);
        }
      }
      await probeActiveApiBase();
      const reachable = isApiReachable();
      if (!navigator.onLine) {
        setLiveSyncState('offline');
        return false;
      }
      if (!reachable) {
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
    [pollLiveSync]
  );

  useEffect(() => {
    if (!apiBaseReady || !effectiveSyncChannel) return;
    if (!isOnline) {
      setLiveSyncState('offline');
      return;
    }

    const apiAvailable = isApiReachable();
    if (!apiAvailable) {
      if (isSupabaseConfigured()) {
        setLiveSyncState('connected');
        void pollLiveSync();
        const unsubscribeSupabase = subscribeSupabaseLiveChannel(effectiveSyncChannel, {
          onTimetable: (payload) => void mergeIncomingTimetable(payload),
          onHomeworks: (payload) => void mergeIncomingHomeworks(payload),
          onSpickers: (payload) => void mergeIncomingSpicker(payload),
        });
        const handleOnlineRetry = () => void recheckServerConnection();
        window.addEventListener('online', handleOnlineRetry);
        return () => {
          unsubscribeSupabase();
          window.removeEventListener('online', handleOnlineRetry);
        };
      }
      setLiveSyncState(isEmbeddedApkHost() && getCustomApiBase() ? 'unreachable' : 'local');
      const handleOnlineRetry = () => void recheckServerConnection();
      window.addEventListener('online', handleOnlineRetry);
      return () => window.removeEventListener('online', handleOnlineRetry);
    }

    if (getApiTransport() === 'poll') {
      setLiveSyncState('connected');
      void pollLiveSync();
      const onWake = () => void pollLiveSync();
      const onVis = () => {
        if (document.visibilityState === 'visible') onWake();
      };
      window.addEventListener('focus', onWake);
      window.addEventListener('online', onWake);
      document.addEventListener('visibilitychange', onVis);
      const intervalId = window.setInterval(() => {
        if (document.visibilityState === 'visible') onWake();
      }, 3000);
      return () => {
        window.clearInterval(intervalId);
        window.removeEventListener('focus', onWake);
        window.removeEventListener('online', onWake);
        document.removeEventListener('visibilitychange', onVis);
      };
    }

    setLiveSyncState('reconnecting');
    const es = new EventSource(
      getApiUrl(`/api/live-docs/stream?channel=${encodeURIComponent(effectiveSyncChannel)}`)
    );
    es.onopen = () => {
      setLiveSyncState('connected');
      void pollLiveSync();
    };
    es.onerror = () => {
      if (!navigator.onLine) setLiveSyncState('offline');
      else if (isEmbeddedApkHost() && getCustomApiBase()) setLiveSyncState('unreachable');
      else setLiveSyncState('reconnecting');
    };
    es.addEventListener('timetable-init', (evt) => {
      try {
        void mergeIncomingTimetable(JSON.parse((evt as MessageEvent<string>).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('timetable-synced', (evt) => {
      try {
        void mergeIncomingTimetable(JSON.parse((evt as MessageEvent<string>).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('homeworks-init', (evt) => {
      try {
        void mergeIncomingHomeworks(JSON.parse((evt as MessageEvent<string>).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('homeworks-synced', (evt) => {
      try {
        void mergeIncomingHomeworks(JSON.parse((evt as MessageEvent<string>).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('spicker-init', (evt) => {
      try {
        void mergeIncomingSpicker(JSON.parse((evt as MessageEvent<string>).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('spicker-synced', (evt) => {
      try {
        void mergeIncomingSpicker(JSON.parse((evt as MessageEvent<string>).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('pair-init', (evt) => {
      try {
        const requests = JSON.parse((evt as MessageEvent<string>).data) as LivePairRequest[];
        if (Array.isArray(requests)) {
          setPairRequests(requests);
          const acc = requests.find((r) => r.status === 'accepted');
          if (acc) applyPairUpdate(acc);
        }
      } catch {
        // ignore
      }
    });
    es.addEventListener('pair-request', (evt) => {
      try {
        const req = JSON.parse((evt as MessageEvent<string>).data) as LivePairRequest;
        if (req && req.requestId) applyPairUpdate(req);
      } catch {
        // ignore
      }
    });
    es.addEventListener('pair-response', (evt) => {
      try {
        const req = JSON.parse((evt as MessageEvent<string>).data) as LivePairRequest;
        if (req && req.requestId) applyPairUpdate(req);
      } catch {
        // ignore
      }
    });

    return () => {
      es.close();
    };
  }, [
    apiBaseReady,
    applyPairUpdate,
    effectiveSyncChannel,
    isOnline,
    mergeIncomingHomeworks,
    mergeIncomingSpicker,
    mergeIncomingTimetable,
    pollLiveSync,
    recheckServerConnection,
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
            sourceDevice: 'watch',
            updatedAt,
          }),
        });
      } catch {
        // ignore
      }
    }
    if (effectiveSyncChannel && isOnline && isSupabaseConfigured()) {
      void publishLiveTimetableToSupabase(effectiveSyncChannel, latest, 'watch', updatedAt);
    }
  }, [effectiveSyncChannel, isOnline, refreshTimetable]);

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
            sourceDevice: 'watch',
            updatedAt,
          }),
        });
      } catch {
        // ignore
      }
    }
    if (effectiveSyncChannel && isOnline && isSupabaseConfigured()) {
      void publishLiveHomeworksToSupabase(effectiveSyncChannel, latest, 'watch', updatedAt);
    }
  }, [effectiveSyncChannel, isOnline, refreshHomeworks]);

  const handleCloudSyncHomework = useCallback(
    async (hw: HomeworkItem) => {
      if (!googleUser?.uid || !googleUser.emailVerified) return;
      try {
        const { upsertHomeworkToCloud } = await import('../../lib/cloudSync');
        await upsertHomeworkToCloud(googleUser.uid, hw);
      } catch {
        // ignore
      }
    },
    [googleUser?.emailVerified, googleUser?.uid]
  );

  const handleRespondPairRequest = useCallback(
    async (req: LivePairRequest, accepted: boolean) => {
      if (!isApiReachable()) return;
      try {
        const res = await fetch(getApiUrl('/api/live-sync/pair/respond'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channel: effectiveSyncChannel,
            requestId: req.requestId,
            accepted,
            responderDevice: 'watch',
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { request?: LivePairRequest };
          if (data.request) applyPairUpdate(data.request);
        }
      } catch {
        // ignore
      }
    },
    [applyPairUpdate, effectiveSyncChannel]
  );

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
        <div className="px-3 py-1.5 bg-cyan-400 text-slate-950 text-xs font-medium flex items-center justify-between gap-2 shrink-0">
          <span className="truncate font-semibold">
            Neue $coolZz.HooD Watch Version {updateNotice.latestVersion} verfügbar.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={updateNotice.downloadUrl}
              target="_blank"
              rel="noreferrer"
              className="px-2 py-0.5 rounded-lg bg-[#07080c] text-white font-semibold"
            >
              Update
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
        <div className="px-3 py-1.5 bg-slate-900 border-b border-cyan-400/30 text-xs text-slate-100 flex items-center justify-between gap-2 shrink-0">
          <span className="truncate">Google-Konto anmelden?</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isSigningIn}
              onClick={() => void handleGoogleLogin()}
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
      <div className="flex-1 min-h-0" style={{ flex: '1 1 0%', minHeight: 0 }}>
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
          onGoogleLogin={handleGoogleLogin}
          onGoogleLogout={handleGoogleLogout}
          onClearAuthError={() => setAuthError(null)}
          onTimetableChanged={handleTimetableEntriesChanged}
          onHomeworksChanged={handleHomeworksEntriesChanged}
          onCloudSyncHomework={handleCloudSyncHomework}
          onRespondPairRequest={handleRespondPairRequest}
          onForceSyncPoll={pollLiveSync}
          onRecheckServer={recheckServerConnection}
          onExitToPortal={onExitToPortal}
        />
      </div>
    </div>
  );
};
