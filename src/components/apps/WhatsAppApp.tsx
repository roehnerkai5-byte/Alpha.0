import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BellOff,
  Check,
  ExternalLink,
  FileUp,
  Loader2,
  LogOut,
  MessageCircle,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Smartphone,
  Trash2,
  Users,
  VolumeX,
  X,
} from 'lucide-react';
import {
  getCustomApiBase,
  isApiReachable,
  isEmbeddedApkHost,
  REMOTE_LERNOS_URL,
} from '../../lib/apiBase';
import type { LiveSyncConnectionState } from './ArbeitsblattScannerApp';
import {
  deleteWhatsAppChat,
  isWhatsAppSoundsDisabled,
  saveWhatsAppChat,
  setWhatsAppSoundsDisabled,
} from '../../lib/storage';
import {
  buildWhatsAppOpenUrl,
  connectWhatsAppQr,
  disconnectWhatsAppQr,
  fetchWhatsAppIncoming,
  fetchWhatsAppQrChatHistory,
  fetchWhatsAppQrState,
  fetchWhatsAppServerStatus,
  normalizeWhatsAppPhone,
  parseWhatsAppExportTxt,
  sendWhatsAppQrMessage,
  type WhatsAppQrChatSummary,
  type WhatsAppQrStateResponse,
} from '../../lib/whatsappClient';
import type { WhatsAppChatThread, WhatsAppMessage } from '../../types/os';

declare global {
  interface Window {
    LernOsWhatsApp?: {
      isNotificationAccessEnabled?: () => boolean;
      openNotificationAccessSettings?: () => void;
      setSelectedChatTitles?: (jsonTitles: string) => void;
    };
  }
}

interface WhatsAppAppProps {
  chats: WhatsAppChatThread[];
  syncChannel: string;
  isPhoneLayout: boolean;
  liveSyncState?: LiveSyncConnectionState;
  onChatsChanged: () => Promise<unknown>;
  onRecheckServer?: (customUrl?: string) => Promise<boolean>;
}

function formatChatTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const isToday =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (isToday) {
    return new Intl.DateTimeFormat('de-DE', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  }
  return new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
  }).format(d);
}

export const WhatsAppApp: React.FC<WhatsAppAppProps> = ({
  chats,
  syncChannel,
  isPhoneLayout,
  liveSyncState,
  onChatsChanged,
  onRecheckServer,
}) => {
  const [soundsDisabled, setSoundsDisabled] = useState<boolean>(() =>
    isWhatsAppSoundsDisabled()
  );
  const [qrSupportedOnServer, setQrSupportedOnServer] = useState<boolean>(true);
  const [qrState, setQrState] = useState<WhatsAppQrStateResponse | null>(null);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrConnecting, setQrConnecting] = useState(false);
  const [qrModalError, setQrModalError] = useState<string | null>(null);
  const [serverUrlInput, setServerUrlInput] = useState<string>(
    () => getCustomApiBase() || REMOTE_LERNOS_URL || ''
  );
  const [recheckingServer, setRecheckingServer] = useState(false);
  const [qrSearch, setQrSearch] = useState('');
  const [importingJid, setImportingJid] = useState<string | null>(null);

  const [selectedChatId, setSelectedChatId] = useState<string | null>(
    () => chats.find((c) => c.selected)?.id ?? null
  );
  const [showAllChatsManager, setShowAllChatsManager] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newIsGroup, setNewIsGroup] = useState(false);
  const [myNameHint, setMyNameHint] = useState('');
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  const importFileRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const syncedHistoryJidsRef = useRef<Set<string>>(new Set());

  const selectedChats = useMemo(
    () => chats.filter((c) => c.selected),
    [chats]
  );

  const activeChat = useMemo(() => {
    const pool = showAllChatsManager ? chats : selectedChats;
    return pool.find((c) => c.id === selectedChatId) ?? (isPhoneLayout ? null : pool[0] ?? null);
  }, [chats, isPhoneLayout, selectedChatId, selectedChats, showAllChatsManager]);

  const isQrConnected = qrState?.status === 'connected';

  // Keep Android NotificationListenerService informed about selected chat titles (silent mode)
  useEffect(() => {
    try {
      const titles = selectedChats.map((c) => c.title);
      window.LernOsWhatsApp?.setSelectedChatTitles?.(JSON.stringify(titles));
    } catch {
      // web browser without Android bridge
    }
  }, [selectedChats]);

  // Initial status & QR session check + live SSE updates
  useEffect(() => {
    void fetchWhatsAppServerStatus(syncChannel).then((st) => {
      if (st.qrSupported === false) {
        setQrSupportedOnServer(false);
      } else if (st.qrSupported === true) {
        setQrSupportedOnServer(true);
      }
    });
    void fetchWhatsAppQrState(syncChannel).then((state) => {
      if (state) setQrState(state);
    });

    const onQrStateEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<WhatsAppQrStateResponse>).detail;
      if (
        detail &&
        (detail.channel || '').trim().toLowerCase() === syncChannel.trim().toLowerCase()
      ) {
        setQrState(detail);
        if (detail.qrDataUrl || detail.status === 'connected') {
          setQrModalError(null);
        }
      }
    };
    window.addEventListener('coolzz-whatsapp-qr-state', onQrStateEvent);
    return () => {
      window.removeEventListener('coolzz-whatsapp-qr-state', onQrStateEvent);
    };
  }, [syncChannel, liveSyncState]);

  // Poll gently while QR pairing modal is open and awaiting QR / phone scan
  useEffect(() => {
    if (!qrModalOpen) return;
    if (
      !qrConnecting &&
      qrState?.status !== 'connecting' &&
      qrState?.status !== 'qr'
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      void fetchWhatsAppQrState(syncChannel).then((next) => {
        if (next) {
          setQrState(next);
          if (next.qrDataUrl || next.status === 'connected') {
            setQrModalError(null);
          }
        }
      });
    }, 1200);
    return () => window.clearInterval(timer);
  }, [qrModalOpen, qrConnecting, qrState?.status, syncChannel]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeChat?.messages.length, activeChat?.id]);

  // Mark unread as 0 silently when opening a selected chat
  useEffect(() => {
    if (!activeChat || activeChat.unreadCount === 0) return;
    const cleared: WhatsAppChatThread = {
      ...activeChat,
      unreadCount: 0,
      updatedAt: Date.now(),
    };
    void saveWhatsAppChat(cleared).then(() => onChatsChanged());
  }, [activeChat, onChatsChanged]);

  // Pull synced QR history silently when opening a linked chat
  useEffect(() => {
    if (!isQrConnected || !activeChat?.jid) return;
    if (syncedHistoryJidsRef.current.has(activeChat.jid)) return;
    syncedHistoryJidsRef.current.add(activeChat.jid);
    const chatSnapshot = activeChat;
    void fetchWhatsAppQrChatHistory(syncChannel, chatSnapshot.jid!).then(async (hist) => {
      if (hist.length === 0) return;
      const existingIds = new Set(chatSnapshot.messages.map((m) => m.id));
      const added = hist.filter((m) => !existingIds.has(m.id));
      if (added.length === 0) return;
      const merged = [...chatSnapshot.messages, ...added].sort(
        (a, b) => a.timestamp - b.timestamp
      );
      await saveWhatsAppChat({
        ...chatSnapshot,
        soundMuted: true,
        messages: merged,
        lastMessageAt: merged[merged.length - 1]?.timestamp || chatSnapshot.lastMessageAt,
        updatedAt: Date.now(),
      });
      await onChatsChanged();
    });
  }, [activeChat, isQrConnected, onChatsChanged, syncChannel]);

  const handleStartQrPairing = useCallback(async () => {
    setQrModalOpen(true);
    setQrConnecting(true);
    setQrModalError(null);
    try {
      const next = await connectWhatsAppQr(syncChannel);
      setQrState(next);
      if (next.qrSupported === false) {
        setQrSupportedOnServer(false);
      } else {
        setQrSupportedOnServer(true);
      }
      if (next.errorMessage) {
        setQrModalError(next.errorMessage);
      } else if (
        next.status === 'error' &&
        !next.qrDataUrl
      ) {
        setQrModalError('QR-Code konnte nicht geladen werden.');
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'QR-Code konnte nicht geladen werden.';
      setQrModalError(msg);
      setStatusBanner({
        ok: false,
        text: msg,
      });
    } finally {
      setQrConnecting(false);
    }
  }, [syncChannel]);

  const handleConnectServerAndLoadQr = async () => {
    if (!onRecheckServer) return;
    setRecheckingServer(true);
    setQrModalError(null);
    try {
      const ok = await onRecheckServer(serverUrlInput);
      if (!ok) {
        setQrModalError(
          'Live-Server nicht erreichbar oder unterstützt keinen WhatsApp-QR-Code. Prüfe die Server-URL (muss auf deinen $coolZz.HooD Express-Server zeigen).'
        );
        return;
      }
      const st = await fetchWhatsAppServerStatus(syncChannel);
      setQrSupportedOnServer(st.qrSupported !== false);
      if (st.qrSupported === false) {
        setQrModalError(
          'Dieser Server liefert nur statisches Hosting ohne WhatsApp-QR-Unterstützung. Verbinde den Express Live-Server.'
        );
        return;
      }
      await handleStartQrPairing();
    } finally {
      setRecheckingServer(false);
    }
  };

  const handleDisconnectQr = async () => {
    setQrConnecting(true);
    try {
      const next = await disconnectWhatsAppQr(syncChannel);
      if (next) setQrState(next);
      setStatusBanner({
        ok: true,
        text: 'WhatsApp-Gerät getrennt.',
      });
    } finally {
      setQrConnecting(false);
    }
  };

  const handleToggleLinkedChat = async (discovered: WhatsAppQrChatSummary) => {
    setImportingJid(discovered.jid);
    try {
      const existing = chats.find(
        (c) =>
          c.jid === discovered.jid ||
          (discovered.phoneNumber &&
            c.phoneNumber &&
            normalizeWhatsAppPhone(c.phoneNumber) ===
              normalizeWhatsAppPhone(discovered.phoneNumber))
      );

      if (existing && existing.selected) {
        await saveWhatsAppChat({
          ...existing,
          selected: false,
          updatedAt: Date.now(),
        });
        await onChatsChanged();
        if (selectedChatId === existing.id) {
          setSelectedChatId(null);
        }
        return;
      }

      const history = await fetchWhatsAppQrChatHistory(syncChannel, discovered.jid);
      const now = Date.now();
      if (existing) {
        const existingIds = new Set(existing.messages.map((m) => m.id));
        const merged = [
          ...existing.messages,
          ...history.filter((m) => !existingIds.has(m.id)),
        ].sort((a, b) => a.timestamp - b.timestamp);
        await saveWhatsAppChat({
          ...existing,
          jid: discovered.jid,
          title: discovered.title || existing.title,
          phoneNumber: discovered.phoneNumber || existing.phoneNumber,
          isGroup: discovered.isGroup,
          selected: true,
          soundMuted: true,
          messages: merged,
          lastMessageAt:
            merged[merged.length - 1]?.timestamp || discovered.lastMessageAt || now,
          unreadCount: 0,
          updatedAt: now,
        });
        setSelectedChatId(existing.id);
      } else {
        const thread: WhatsAppChatThread = {
          id: `wa_qr_${now}_${Math.random().toString(36).slice(2, 6)}`,
          jid: discovered.jid,
          title: discovered.title,
          phoneNumber: discovered.phoneNumber,
          isGroup: discovered.isGroup,
          selected: true,
          soundMuted: true,
          unreadCount: 0,
          lastMessageAt:
            history[history.length - 1]?.timestamp || discovered.lastMessageAt || now,
          messages: history,
          createdAt: now,
          updatedAt: now,
        };
        await saveWhatsAppChat(thread);
        setSelectedChatId(thread.id);
      }
      await onChatsChanged();
    } finally {
      setImportingJid(null);
    }
  };

  const handleToggleGlobalSilent = () => {
    const next = !soundsDisabled;
    setSoundsDisabled(next);
    setWhatsAppSoundsDisabled(next);
    setStatusBanner({
      ok: true,
      text: next
        ? 'Benachrichtigungstöne für alle WhatsApp-Chats deaktiviert (Stumm-Modus aktiv).'
        : 'Hinweis: $coolZz.HooD bleibt stumm – Systemtöne richten sich nach deinem Gerät.',
    });
  };

  const handleRefreshSilentIncoming = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const qrNext = await fetchWhatsAppQrState(syncChannel);
      if (qrNext) setQrState(qrNext);

      const incoming = await fetchWhatsAppIncoming(syncChannel);
      let updatedCount = 0;

      if (incoming.length > 0 && selectedChats.length > 0) {
        for (const chat of selectedChats) {
          const cleanChatPhone = normalizeWhatsAppPhone(chat.phoneNumber || '');
          const matching = incoming.filter((ev) => {
            const jidMatch = Boolean(chat.jid && ev.jid && chat.jid === ev.jid);
            const phoneMatch =
              cleanChatPhone &&
              ev.phoneNumber &&
              normalizeWhatsAppPhone(ev.phoneNumber) === cleanChatPhone;
            const titleMatch =
              ev.chatTitle.toLowerCase().includes(chat.title.toLowerCase()) ||
              chat.title.toLowerCase().includes(ev.chatTitle.toLowerCase());
            return Boolean(jidMatch || phoneMatch || titleMatch);
          });
          if (matching.length === 0) continue;
          const existingIds = new Set(chat.messages.map((m) => m.id));
          const newMsgs: WhatsAppMessage[] = matching
            .filter((ev) => !existingIds.has(ev.id))
            .map((ev) => ({
              id: ev.id,
              sender: ev.sender,
              text: ev.text,
              fromMe: false,
              timestamp: ev.timestamp,
              source: ev.source,
              deliveryStatus: 'received',
            }));
          if (newMsgs.length > 0) {
            const merged = [...chat.messages, ...newMsgs].sort(
              (a, b) => a.timestamp - b.timestamp
            );
            await saveWhatsAppChat({
              ...chat,
              messages: merged,
              lastMessageAt: merged[merged.length - 1]?.timestamp || Date.now(),
              unreadCount:
                activeChat?.id === chat.id
                  ? 0
                  : chat.unreadCount + newMsgs.length,
              updatedAt: Date.now(),
            });
            updatedCount += newMsgs.length;
          }
        }
      }

      if (qrNext?.status === 'connected' && activeChat?.jid) {
        const hist = await fetchWhatsAppQrChatHistory(syncChannel, activeChat.jid);
        const existingIds = new Set(activeChat.messages.map((m) => m.id));
        const added = hist.filter((m) => !existingIds.has(m.id));
        if (added.length > 0) {
          const merged = [...activeChat.messages, ...added].sort(
            (a, b) => a.timestamp - b.timestamp
          );
          await saveWhatsAppChat({
            ...activeChat,
            messages: merged,
            lastMessageAt: merged[merged.length - 1]?.timestamp || activeChat.lastMessageAt,
            updatedAt: Date.now(),
          });
          updatedCount += added.length;
        }
      }

      if (updatedCount > 0) {
        await onChatsChanged();
        setStatusBanner({
          ok: true,
          text: `${updatedCount} neue Nachricht(en) lautlos aktualisiert (ohne Ton).`,
        });
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleAddSelectedChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    const now = Date.now();
    const thread: WhatsAppChatThread = {
      id: `wa_${now}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      phoneNumber: normalizeWhatsAppPhone(newPhone) || undefined,
      isGroup: newIsGroup,
      selected: true,
      soundMuted: true,
      unreadCount: 0,
      lastMessageAt: now,
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    await saveWhatsAppChat(thread);
    await onChatsChanged();
    setSelectedChatId(thread.id);
    setNewTitle('');
    setNewPhone('');
    setNewIsGroup(false);
    setShowAddModal(false);
  };

  const handleToggleChatSelected = async (chat: WhatsAppChatThread) => {
    await saveWhatsAppChat({
      ...chat,
      selected: !chat.selected,
      updatedAt: Date.now(),
    });
    await onChatsChanged();
  };

  const handleToggleChatMuted = async (chat: WhatsAppChatThread) => {
    await saveWhatsAppChat({
      ...chat,
      soundMuted: !chat.soundMuted,
      updatedAt: Date.now(),
    });
    await onChatsChanged();
  };

  const handleDeleteChat = async (id: string) => {
    await deleteWhatsAppChat(id);
    await onChatsChanged();
    if (selectedChatId === id) setSelectedChatId(null);
  };

  const handleImportWhatsAppTxt = async (file: File | null, targetChatId?: string) => {
    if (!file) return;
    try {
      const raw = await file.text();
      const parsed = parseWhatsAppExportTxt(raw, myNameHint);
      if (parsed.messages.length === 0) {
        setStatusBanner({
          ok: false,
          text: 'Keine WhatsApp-Nachrichten erkannt. Bitte eine echte WhatsApp-Export-.txt-Datei („Chat exportieren → Ohne Medien“) wählen.',
        });
        return;
      }

      const now = Date.now();
      const existing = targetChatId ? chats.find((c) => c.id === targetChatId) : null;
      if (existing) {
        const existingSignatures = new Set(
          existing.messages.map((m) => `${m.timestamp}_${m.sender}_${m.text.slice(0, 40)}`)
        );
        const added = parsed.messages.filter(
          (m) => !existingSignatures.has(`${m.timestamp}_${m.sender}_${m.text.slice(0, 40)}`)
        );
        const merged = [...existing.messages, ...added].sort(
          (a, b) => a.timestamp - b.timestamp
        );
        await saveWhatsAppChat({
          ...existing,
          selected: true,
          soundMuted: true,
          messages: merged,
          lastMessageAt: merged[merged.length - 1]?.timestamp || now,
          updatedAt: now,
        });
        setSelectedChatId(existing.id);
      } else {
        const cleanFileTitle = file.name
          .replace(/^WhatsApp[- ]Chat( mit)? /i, '')
          .replace(/\.txt$/i, '')
          .trim();
        const thread: WhatsAppChatThread = {
          id: `wa_${now}_${Math.random().toString(36).slice(2, 6)}`,
          title: cleanFileTitle || parsed.suggestedTitle,
          isGroup: parsed.suggestedTitle.includes('Gruppe'),
          selected: true,
          soundMuted: true,
          unreadCount: 0,
          lastMessageAt: parsed.messages[parsed.messages.length - 1]?.timestamp || now,
          messages: parsed.messages,
          createdAt: now,
          updatedAt: now,
        };
        await saveWhatsAppChat(thread);
        setSelectedChatId(thread.id);
      }

      await onChatsChanged();
      setStatusBanner({
        ok: true,
        text: `${parsed.messages.length} echte Nachrichten lautlos in ausgewählten Chat importiert.`,
      });
    } catch {
      setStatusBanner({
        ok: false,
        text: 'WhatsApp-Chat-Datei konnte nicht gelesen werden.',
      });
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChat || !replyText.trim() || sending) return;
    const textToSend = replyText.trim();

    // 1. Primary path: Direct send via QR-linked WhatsApp device
    if (isQrConnected && (activeChat.jid || activeChat.phoneNumber)) {
      setSending(true);
      try {
        const result = await sendWhatsAppQrMessage({
          channel: syncChannel,
          jid: activeChat.jid,
          phoneNumber: activeChat.phoneNumber,
          text: textToSend,
        });
        const now = result.timestamp || Date.now();
        const outMsg: WhatsAppMessage = {
          id: result.messageId || `wa_qr_out_${now}`,
          sender: 'Du',
          text: textToSend,
          fromMe: true,
          timestamp: now,
          source: 'whatsapp_qr',
          deliveryStatus: 'sent',
        };
        await saveWhatsAppChat({
          ...activeChat,
          jid: activeChat.jid || result.jid,
          messages: [...activeChat.messages, outMsg],
          lastMessageAt: now,
          updatedAt: now,
        });
        await onChatsChanged();
        setReplyText('');
        setStatusBanner({
          ok: true,
          text: `Nachricht an ${activeChat.title} über verknüpftes WhatsApp gesendet (lautlos).`,
        });
      } catch (err) {
        setStatusBanner({
          ok: false,
          text:
            err instanceof Error
              ? err.message
              : 'Senden über verknüpftes Gerät fehlgeschlagen.',
        });
      } finally {
        setSending(false);
      }
      return;
    }

    // 2. Fallback: Record reply locally when opened via wa.me
    const now = Date.now();
    const outMsg: WhatsAppMessage = {
      id: `wa_out_${now}`,
      sender: 'Du',
      text: textToSend,
      fromMe: true,
      timestamp: now,
      source: 'manual_reply',
      deliveryStatus: 'opened_in_whatsapp',
    };
    await saveWhatsAppChat({
      ...activeChat,
      messages: [...activeChat.messages, outMsg],
      lastMessageAt: now,
      updatedAt: now,
    });
    await onChatsChanged();
    setReplyText('');
  };

  const androidBridgeAvailable = Boolean(
    isEmbeddedApkHost() && window.LernOsWhatsApp?.isNotificationAccessEnabled
  );
  const androidAccessGranted = Boolean(
    window.LernOsWhatsApp?.isNotificationAccessEnabled?.()
  );

  const displayedChats = showAllChatsManager ? chats : selectedChats;

  const filteredDiscoveredChats = useMemo(() => {
    const list = qrState?.chats || [];
    const q = qrSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.phoneNumber && c.phoneNumber.includes(q)) ||
        (c.lastMessageText && c.lastMessageText.toLowerCase().includes(q))
    );
  }, [qrSearch, qrState?.chats]);

  const canSendDirectly = Boolean(
    isQrConnected && (activeChat?.jid || activeChat?.phoneNumber)
  );

  return (
    <div className="h-full flex flex-col bg-white dark:bg-slate-900 overflow-hidden">
      <input
        ref={importFileRef}
        type="file"
        accept=".txt,text/plain"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          e.currentTarget.value = '';
          void handleImportWhatsAppTxt(f, activeChat?.id);
        }}
      />

      {/* Top Silent-Mode & QR-Link Toolbar */}
      <div className="px-3 sm:px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleGlobalSilent}
            className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer border transition-colors ${
              soundsDisabled
                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            <VolumeX className="w-4 h-4 shrink-0" />
            <span>
              {soundsDisabled
                ? 'Benachrichtigungstöne: Deaktiviert'
                : 'Töne stumm'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (isQrConnected) {
                setQrModalOpen(true);
              } else {
                void handleStartQrPairing();
              }
            }}
            className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer border transition-colors ${
              isQrConnected
                ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-white dark:bg-slate-800 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
            }`}
          >
            <QrCode className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isQrConnected
                ? `Verknüpft${qrState?.linkedUser?.name ? ` (${qrState.linkedUser.name})` : ''}`
                : 'Per QR-Code verknüpfen'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowAllChatsManager((v) => !v)}
            className={`min-h-[38px] px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border ${
              showAllChatsManager
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>Auswahl ({selectedChats.length}/{chats.length})</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleRefreshSilentIncoming()}
            aria-label="Ausgewählte Chats lautlos aktualisieren"
            className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => {
              if (isQrConnected) {
                setQrModalOpen(true);
              } else {
                setShowAddModal(true);
              }
            }}
            className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Chat auswählen</span>
          </button>
        </div>
      </div>

      {statusBanner && (
        <div
          className={`px-4 py-2 text-xs flex items-center justify-between gap-2 border-b shrink-0 ${
            statusBanner.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200'
          }`}
        >
          <span className="flex items-center gap-2">
            {statusBanner.ok ? (
              <Check className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{statusBanner.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="underline cursor-pointer"
          >
            OK
          </button>
        </div>
      )}

      {androidBridgeAvailable && !androidAccessGranted && (
        <div className="px-4 py-2 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
            <Smartphone className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Tipp für Android: Erlaube Benachrichtigungs-Zugriff, um ausgewählte WhatsApp-Chats direkt lautlos in $coolZz.HooD mitzulesen.
            </span>
          </span>
          <button
            type="button"
            onClick={() => window.LernOsWhatsApp?.openNotificationAccessSettings?.()}
            className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
          >
            Zugriff erlauben
          </button>
        </div>
      )}

      {/* Split Master-Detail View */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Pane: Selected Chats */}
        <div
          className={`${
            isPhoneLayout
              ? activeChat
                ? 'hidden'
                : 'w-full'
              : 'w-[300px] lg:w-[340px] border-r border-slate-200 dark:border-slate-800 shrink-0'
          } h-full overflow-y-auto os-scroll divide-y divide-slate-100 dark:divide-slate-800/80`}
        >
          {displayedChats.length === 0 ? (
            <div className="coolzz-enter p-5 text-center space-y-3">
              <div className="relative h-28 w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950">
                <img
                  src="/src/assets/images/feature_whatsapp_silent_1797374819703.jpg"
                  alt="WhatsApp per QR-Code lautlos verknüpfen"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-transparent to-transparent flex items-end justify-center pb-2.5">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
                    <VolumeX className="w-3.5 h-3.5" />
                    <span>Lautlos per QR-Code</span>
                  </span>
                </div>
              </div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                {isQrConnected
                  ? 'Gerät verknüpft — jetzt Chats auswählen'
                  : 'WhatsApp einfach per QR-Code verknüpfen'}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {isQrConnected
                  ? 'Wähle gezielt aus deinen verknüpften Chats, welche Kontakte oder Gruppen in $coolZz.HooD angezeigt werden sollen.'
                  : 'Scanne einmal den QR-Code in WhatsApp unter „Verknüpfte Geräte“ und wähle deine Chats aus — komplett ohne Benachrichtigungstöne.'}
              </p>
              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    if (isQrConnected) {
                      setQrModalOpen(true);
                    } else {
                      void handleStartQrPairing();
                    }
                  }}
                  className="min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <QrCode className="w-4 h-4" />
                  <span>
                    {isQrConnected ? 'Chats vom Gerät auswählen' : 'Gerät per QR-Code verknüpfen'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddModal(true)}
                  className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Oder Kontakt / .txt manuell hinzufügen
                </button>
              </div>
            </div>
          ) : (
            displayedChats.map((chat) => {
              const isSelected = activeChat?.id === chat.id;
              const lastMsg = chat.messages[chat.messages.length - 1];
              return (
                <div
                  key={chat.id}
                  className={`px-3.5 py-3 flex items-start gap-2.5 transition-colors ${
                    isSelected
                      ? 'bg-emerald-50/80 dark:bg-emerald-950/35'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  {showAllChatsManager && (
                    <input
                      type="checkbox"
                      checked={chat.selected}
                      onChange={() => void handleToggleChatSelected(chat)}
                      aria-label={`${chat.title} auswählen`}
                      className="mt-1 rounded border-slate-300 cursor-pointer"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedChatId(chat.id)}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {chat.isGroup && (
                          <Users className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        )}
                        <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {chat.title}
                        </span>
                        <VolumeX
                          className="w-3 h-3 text-slate-400 shrink-0"
                          aria-label="Ton aus"
                        />
                      </div>
                      <span className="text-[11px] font-mono-tabular text-slate-400 shrink-0">
                        {formatChatTime(chat.lastMessageAt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {lastMsg
                          ? `${lastMsg.fromMe ? 'Du: ' : ''}${lastMsg.text}`
                          : chat.jid && isQrConnected
                          ? 'Verknüpft · Bereit zum Lesen & Antworten'
                          : chat.phoneNumber
                          ? `+${chat.phoneNumber} · Bereit zum Öffnen`
                          : 'Bereit zum Öffnen'}
                      </span>
                      {chat.unreadCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-mono-tabular font-bold shrink-0">
                          {chat.unreadCount}
                        </span>
                      )}
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Right Pane: Active Chat Reader & Reply */}
        <div
          className={`${
            isPhoneLayout ? (activeChat ? 'w-full' : 'hidden') : 'flex-1 min-w-0'
          } h-full flex flex-col bg-slate-50/70 dark:bg-slate-950/40 overflow-hidden`}
        >
          {activeChat ? (
            <>
              {/* Chat Header */}
              <div className="px-4 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  {isPhoneLayout && (
                    <button
                      type="button"
                      onClick={() => setSelectedChatId(null)}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 cursor-pointer"
                      aria-label="Zurück zur Chatliste"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                  )}
                  <div className="w-9 h-9 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                    {activeChat.isGroup ? (
                      <Users className="w-4 h-4" />
                    ) : (
                      <MessageCircle className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {activeChat.title}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <BellOff className="w-3 h-3 text-emerald-600" />
                      <span>
                        Benachrichtigungston deaktiviert
                        {activeChat.phoneNumber ? ` · +${activeChat.phoneNumber}` : ''}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleToggleChatMuted(activeChat)}
                    title="Stumm-Status für diesen Chat"
                    className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-emerald-600 cursor-pointer"
                  >
                    <VolumeX className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => importFileRef.current?.click()}
                    className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileUp className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Verlauf (.txt)</span>
                  </button>

                  <a
                    href={buildWhatsAppOpenUrl(activeChat.phoneNumber, replyText)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">In WhatsApp öffnen</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => void handleDeleteChat(activeChat.id)}
                    aria-label="Chat aus Auswahl entfernen"
                    className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Messages Thread */}
              <div className="flex-1 overflow-y-auto os-scroll p-4 space-y-2.5">
                {activeChat.messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center p-6 max-w-md mx-auto space-y-3">
                    <div className="w-12 h-12 rounded-2xl bg-emerald-500/12 text-emerald-600 flex items-center justify-center">
                      <MessageCircle className="w-6 h-6" />
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      Chat „{activeChat.title}“ bereit (lautlos)
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {isQrConnected
                        ? 'Sobald neue Nachrichten in diesem Chat eintreffen oder gesendet werden, erscheinen sie hier direkt ohne Ton.'
                        : 'Verknüpfe dein Gerät per QR-Code, um direkt hier zu lesen & zu antworten, oder importiere eine .txt-Exportdatei.'}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      {!isQrConnected && (
                        <button
                          type="button"
                          onClick={() => void handleStartQrPairing()}
                          className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>Per QR-Code verknüpfen</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => importFileRef.current?.click()}
                        className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <FileUp className="w-3.5 h-3.5 text-emerald-600" />
                        <span>.txt Verlauf laden</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  activeChat.messages.map((m) => (
                    <div
                      key={m.id}
                      className={`coolzz-enter flex ${m.fromMe ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-xs shadow-xs ${
                          m.fromMe
                            ? 'bg-emerald-600 text-white rounded-br-sm'
                            : 'bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-bl-sm'
                        }`}
                      >
                        {!m.fromMe && (
                          <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 mb-0.5">
                            {m.sender}
                          </div>
                        )}
                        <div className="whitespace-pre-wrap leading-relaxed select-text">
                          {m.text}
                        </div>
                        <div
                          className={`text-[10px] font-mono-tabular mt-1 text-right ${
                            m.fromMe ? 'text-emerald-100' : 'text-slate-400'
                          }`}
                        >
                          {formatChatTime(m.timestamp)}
                          {m.deliveryStatus === 'opened_in_whatsapp'
                            ? ' · WhatsApp'
                            : ''}
                        </div>
                      </div>
                    </div>
                  ))
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Reply Input Bar */}
              <form
                onSubmit={handleSendReply}
                className="p-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 shrink-0"
              >
                <input
                  type="text"
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder={`Antwort an ${activeChat.title} schreiben (lautlos)…`}
                  className="flex-1 min-w-[180px] min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />

                {canSendDirectly ? (
                  <button
                    type="submit"
                    disabled={sending || !replyText.trim()}
                    className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    {sending ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    <span>Direkt antworten</span>
                  </button>
                ) : (
                  <a
                    href={buildWhatsAppOpenUrl(activeChat.phoneNumber, replyText)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      if (replyText.trim()) {
                        void handleSendReply({
                          preventDefault: () => {},
                        } as React.FormEvent);
                      }
                    }}
                    className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Send className="w-4 h-4" />
                    <span>In WhatsApp antworten</span>
                  </a>
                )}
              </form>
            </>
          ) : (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center text-slate-400">
              <MessageCircle className="w-10 h-10 mb-2 opacity-40" />
              <p className="text-xs">
                Wähle links einen ausgewählten WhatsApp-Chat zum Lesen & Antworten.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* QR-Code Linking & Linked-Device Chat Picker Modal */}
      {qrModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="w-full max-w-lg max-h-[86vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <QrCode className="w-4 h-4 text-emerald-600" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {isQrConnected
                    ? 'Verknüpftes WhatsApp · Chats auswählen'
                    : 'WhatsApp per QR-Code verknüpfen'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setQrModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
                aria-label="Schließen"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto os-scroll p-4 sm:p-5 space-y-3.5">
              {!isQrConnected ? (
                <>
                  <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
                    <VolumeX className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      Verknüpfe dein Handy einfach wie bei WhatsApp Web – Benachrichtigungstöne bleiben komplett deaktiviert.
                    </span>
                  </div>

                  {(qrModalError || qrState?.errorMessage) && (
                    <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{qrModalError || qrState?.errorMessage}</span>
                    </div>
                  )}

                  <div className="flex flex-col items-center justify-center py-1.5">
                    {qrState?.qrDataUrl && qrState.qrDataUrl.startsWith('data:image/png;base64,') ? (
                      <div className="p-3 bg-white rounded-2xl border border-slate-200 shadow-sm">
                        <img
                          src={qrState.qrDataUrl}
                          alt="WhatsApp QR-Code zum Scannen"
                          className="w-52 h-52 sm:w-56 sm:h-56 object-contain"
                        />
                      </div>
                    ) : (
                      <div className="w-52 h-52 sm:w-56 sm:h-56 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400 p-4 text-center">
                        {qrConnecting || qrState?.status === 'connecting' ? (
                          <>
                            <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
                            <span className="text-xs">QR-Code wird erzeugt…</span>
                          </>
                        ) : (
                          <>
                            <QrCode className="w-8 h-8 text-emerald-600/60" />
                            <span className="text-xs">
                              {qrModalError || qrState?.errorMessage
                                ? 'Live-Server verbinden oder erneut auf „QR-Code laden“ tippen.'
                                : 'Klicke unten auf „QR-Code laden“, um dein Gerät zu koppeln.'}
                            </span>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {(!isApiReachable() || !qrSupportedOnServer || Boolean(qrModalError) || Boolean(getCustomApiBase())) &&
                    onRecheckServer && (
                      <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3 space-y-2">
                        <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          Server-URL einstellen (für WhatsApp-QR &amp; Live-Server)
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="url"
                            value={serverUrlInput}
                            onChange={(e) => setServerUrlInput(e.target.value)}
                            placeholder={REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app'}
                            className="flex-1 min-w-[180px] h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono-tabular text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                          />
                          <button
                            type="button"
                            disabled={recheckingServer || qrConnecting}
                            onClick={() => void handleConnectServerAndLoadQr()}
                            className="h-9 px-3 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {recheckingServer ? 'Prüfe…' : 'Verbinden & laden'}
                          </button>
                          {getCustomApiBase() && (
                            <button
                              type="button"
                              disabled={recheckingServer || qrConnecting}
                              onClick={async () => {
                                const stdUrl = REMOTE_LERNOS_URL || 'https://schoolzzhood.netlify.app';
                                setServerUrlInput(stdUrl);
                                setRecheckingServer(true);
                                setQrModalError(null);
                                await onRecheckServer('');
                                setRecheckingServer(false);
                              }}
                              className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                            >
                              Standard
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                  <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1 bg-slate-50 dark:bg-slate-800/60 rounded-xl p-3 list-decimal list-inside">
                    <li>
                      Öffne <strong>WhatsApp</strong> auf deinem Smartphone.
                    </li>
                    <li>
                      Öffne <strong>Einstellungen / Menü (⋮) → Verknüpfte Geräte</strong>.
                    </li>
                    <li>
                      Tippe auf <strong>Gerät verknüpfen</strong> und scanne diesen QR-Code.
                    </li>
                  </ol>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setQrModalOpen(false);
                          setShowAddModal(true);
                        }}
                        className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        Manuell / .txt
                      </button>

                      <a
                        href="https://web.whatsapp.com/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>WhatsApp Web</span>
                      </a>
                    </div>

                    <button
                      type="button"
                      disabled={qrConnecting}
                      onClick={() => void handleStartQrPairing()}
                      className="min-h-[38px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {qrConnecting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>{qrState?.qrDataUrl ? 'Neuen QR-Code laden' : 'QR-Code laden'}</span>
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2.5">
                    <div className="text-xs text-emerald-900 dark:text-emerald-100">
                      <div className="font-semibold flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>
                          Gerät aktiv verknüpft
                          {qrState?.linkedUser?.phoneNumber
                            ? ` (+${qrState.linkedUser.phoneNumber})`
                            : ''}
                        </span>
                      </div>
                      <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                        Wähle unten nur die Chats aus, die in $coolZz.HooD erscheinen sollen (ohne Ton).
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={qrConnecting}
                      onClick={() => void handleDisconnectQr()}
                      className="px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 text-rose-600 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <LogOut className="w-3 h-3" />
                      <span>Trennen</span>
                    </button>
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={qrSearch}
                      onChange={(e) => setQrSearch(e.target.value)}
                      placeholder="Chat oder Gruppe suchen…"
                      className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl max-h-64 overflow-y-auto os-scroll">
                    {filteredDiscoveredChats.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
                        <p>
                          Chats werden vom verknüpften Gerät synchronisiert – oder füge unten einen Kontakt manuell hinzu (eingehende Nachrichten erscheinen automatisch).
                        </p>
                      </div>
                    ) : (
                      filteredDiscoveredChats.map((c) => {
                        const alreadySelected = chats.some(
                          (local) =>
                            local.selected &&
                            (local.jid === c.jid ||
                              (c.phoneNumber &&
                                local.phoneNumber &&
                                normalizeWhatsAppPhone(local.phoneNumber) ===
                                  normalizeWhatsAppPhone(c.phoneNumber)))
                        );
                        const busy = importingJid === c.jid;
                        return (
                          <button
                            key={c.jid}
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleLinkedChat(c)}
                            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
                          >
                            <div className="min-w-0 flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-full bg-emerald-500/12 text-emerald-600 flex items-center justify-center shrink-0">
                                {c.isGroup ? (
                                  <Users className="w-3.5 h-3.5" />
                                ) : (
                                  <MessageCircle className="w-3.5 h-3.5" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                  {c.title}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {c.lastMessageText ||
                                    (c.phoneNumber ? `+${c.phoneNumber}` : 'Bereit')}
                                </div>
                              </div>
                            </div>

                            <span
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 inline-flex items-center gap-1 ${
                                alreadySelected
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {busy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : alreadySelected ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  <span>Ausgewählt</span>
                                </>
                              ) : (
                                'Auswählen'
                              )}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setQrModalOpen(false);
                        setShowAddModal(true);
                      }}
                      className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Kontakt manuell hinzufügen
                    </button>

                    <button
                      type="button"
                      onClick={() => setQrModalOpen(false)}
                      className="min-h-[36px] px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
                    >
                      Fertig
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Manual Add / .txt Fallback Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-emerald-600" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Ausgewählten WhatsApp-Chat hinzufügen
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
                aria-label="Schließen"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddSelectedChat} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Name des Chats oder der Gruppe (wie in WhatsApp)
                </label>
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="z. B. Klassengruppe PFA 26/27B oder Lena"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Telefonnummer (optional, für direktes Öffnen / Antworten)
                </label>
                <input
                  type="tel"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="z. B. +49 170 1234567"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newIsGroup}
                  onChange={(e) => setNewIsGroup(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Gruppenchat</span>
              </label>

              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                <VolumeX className="w-4 h-4 shrink-0" />
                <span>Benachrichtigungstöne sind für diesen Chat automatisch deaktiviert.</span>
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                  Optional: Dein Name in WhatsApp für .txt-Import (z. B. Kai)
                </label>
                <input
                  type="text"
                  value={myNameHint}
                  onChange={(e) => setMyNameHint(e.target.value)}
                  placeholder="Dein WhatsApp-Anzeigename…"
                  className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddModal(false);
                    setSelectedChatId(null);
                    importFileRef.current?.click();
                  }}
                  className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Aus .txt laden
                </button>
                <button
                  type="submit"
                  className="min-h-[38px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Chat hinzufügen
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
