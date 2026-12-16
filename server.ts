import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import { GoogleGenAI, Type } from '@google/genai';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type proto,
  type WAMessage,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

const APK_STORAGE_DIR = path.resolve(__dirname, 'uploads', 'apk');
const LIVE_SYNC_DIR = path.resolve(__dirname, 'uploads', 'live-sync');
const WA_AUTH_ROOT = path.resolve(LIVE_SYNC_DIR, 'wa-auth');
const AAA_DIR = path.resolve(__dirname, 'aaa');
const ANDROID_PROJECT_DIR = path.resolve(__dirname, 'android-apks');
const SUBSCRIBERS_PATH = path.join(APK_STORAGE_DIR, 'subscribers.json');
const ADMIN_AUTH_PATH = path.join(APK_STORAGE_DIR, 'admin-auth.json');
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const ADMIN_TOKEN_SECRET =
  process.env.ADMIN_SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const VALID_TARGETS = ['netffly', 'scanner', 'tablet', 'handy', 'watch'] as const;
type ApkTarget = (typeof VALID_TARGETS)[number];

interface ApkMetadata {
  target: ApkTarget;
  fileName: string;
  version: string;
  minAndroid: string;
  changelog: string;
  sizeBytes: number;
  sha256: string;
  uploadedAt: number;
}

interface AaaFileItem {
  name: string;
  sizeBytes: number;
  sha256: string;
  updatedAt: number;
  downloadUrl: string;
}

interface LiveDocPayload {
  id: string;
  channel: string;
  title: string;
  subject: string;
  content: string;
  googleDocId?: string;
  googleDocUrl?: string;
  imageDataUrl?: string;
  annotatedImageDataUrl?: string;
  worksheetStrokes?: unknown[];
  worksheetNotes?: unknown[];
  extraPages?: unknown[];
  attachedPages?: unknown[];
  scanMode?: 'worksheet' | 'homework';
  solutionImageDataUrl?: string;
  docFileName?: string;
  dueDate?: string;
  linkedHomeworkId?: string;
  sourceDevice: 'smartphone' | 'tablet';
  syncStatus?: 'local' | 'pending' | 'scanning' | 'synced' | 'docs_linked';
  updatedAt: number;
}

interface LiveScheduleEntryPayload {
  id: string;
  day: number;
  startTime: string;
  endTime: string;
  subject: string;
  ce?: string;
  room: string;
  teacher: string;
  color: string;
  note?: string;
}

interface LiveTimetablePayload {
  channel: string;
  entries: LiveScheduleEntryPayload[];
  sourceDevice: 'smartphone' | 'tablet' | 'watch';
  updatedAt: number;
}

interface LiveHomeworkPayloadItem {
  id: string;
  title: string;
  subject: string;
  ce?: string;
  entryType?: 'hausaufgabe' | 'referat' | 'klausur';
  dueDate: string;
  dueTime?: string;
  notes?: string;
  priority: 'normal' | 'hoch';
  completed: boolean;
  color?: string;
  linkedDocId?: string;
  linkedPresentationId?: string;
  docFileName?: string;
  docBodyText?: string;
  createdAt: number;
  updatedAt: number;
}

interface LiveHomeworksPayload {
  channel: string;
  homeworks: LiveHomeworkPayloadItem[];
  sourceDevice: 'smartphone' | 'tablet' | 'watch';
  updatedAt: number;
}

interface LiveSpickerSectionPayload {
  heading: string;
  points: string[];
}

interface LiveSpickerCardPayload {
  id: string;
  title: string;
  subject: string;
  sourceLabel?: string;
  accentColor: string;
  layoutStyle: 'kompakt' | 'formeln' | 'stichpunkte' | 'quiz';
  quickFacts: string[];
  sections: LiveSpickerSectionPayload[];
  keyFormulaOrMnemonic?: string;
  sentToWatchAt?: number;
  createdAt: number;
  updatedAt: number;
}

interface LiveSpickerPayload {
  channel: string;
  spickers: LiveSpickerCardPayload[];
  sourceDevice: 'smartphone' | 'tablet' | 'watch';
  updatedAt: number;
}

interface LiveWhatsAppMessagePayload {
  id: string;
  channel: string;
  jid?: string;
  chatTitle: string;
  phoneNumber?: string;
  sender: string;
  text: string;
  timestamp: number;
  source: 'android_notification' | 'whatsapp_qr';
}

const CURRENT_APP_VERSION = '2.0.0-alpha';
const RAW_VITE_SERVER_URL = (process.env.VITE_LERNOS_SERVER_URL || '').trim();
const CLEAN_VITE_SERVER_URL = /2-beta-gzba\.netlify\.app/i.test(RAW_VITE_SERVER_URL)
  ? ''
  : RAW_VITE_SERVER_URL;
const DEFAULT_PUBLIC_APP_URL = (
  process.env.APP_URL ||
  CLEAN_VITE_SERVER_URL ||
  'https://schoolzzhood.netlify.app'
).replace(/\/+$/, '');

interface LivePairRequest {
  requestId: string;
  channel: string;
  fromDevice: 'smartphone' | 'tablet' | 'scanner' | 'watch';
  targetDevice: 'smartphone' | 'tablet' | 'scanner' | 'watch';
  deviceLabel: string;
  status: 'pending' | 'accepted' | 'declined';
  responderDevice?: string;
  createdAt: number;
  updatedAt: number;
}

// Disk-backed live-sync hub for permanent Phone / Watch <-> Tablet mirroring
const channelDocs = new Map<string, LiveDocPayload[]>();
const channelTimetables = new Map<string, LiveTimetablePayload>();
const channelHomeworks = new Map<string, LiveHomeworksPayload>();
const channelSpickers = new Map<string, LiveSpickerPayload>();
const channelWhatsApp = new Map<string, LiveWhatsAppMessagePayload[]>();
const channelClients = new Map<string, Set<Response>>();
const channelPairRequests = new Map<string, Map<string, LivePairRequest>>();

function getPrunedPairRequests(channel: string): LivePairRequest[] {
  const norm = normalizeChannel(channel);
  const map = channelPairRequests.get(norm);
  if (!map) return [];
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [id, item] of map.entries()) {
    if (item.updatedAt < cutoff) {
      map.delete(id);
    }
  }
  return Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

function normalizeChannel(raw: unknown): string {
  return (
    String(raw || 'pfa-26-27b')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9@._-]/g, '') || 'pfa-26-27b'
  );
}

function getChannelFileKey(channel: string): string {
  return normalizeChannel(channel).replace(/[^a-z0-9._-]/g, '_');
}

function loadChannelDocs(channel: string): LiveDocPayload[] {
  const norm = normalizeChannel(channel);
  const cached = channelDocs.get(norm);
  if (cached) return cached;

  try {
    ensureDir(LIVE_SYNC_DIR);
    const filePath = path.join(LIVE_SYNC_DIR, `docs-${getChannelFileKey(norm)}.json`);
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as LiveDocPayload[];
      if (Array.isArray(parsed)) {
        channelDocs.set(norm, parsed);
        return parsed;
      }
    }
  } catch {
    // fallback to empty list
  }
  channelDocs.set(norm, []);
  return [];
}

function saveChannelDocs(channel: string, docs: LiveDocPayload[]): void {
  const norm = normalizeChannel(channel);
  const trimmed = docs.slice(0, 50);
  channelDocs.set(norm, trimmed);
  try {
    ensureDir(LIVE_SYNC_DIR);
    const filePath = path.join(LIVE_SYNC_DIR, `docs-${getChannelFileKey(norm)}.json`);
    fs.writeFileSync(filePath, JSON.stringify(trimmed));
  } catch {
    // ignore disk write error
  }
}

function loadChannelTimetable(channel: string): LiveTimetablePayload | null {
  const norm = normalizeChannel(channel);
  if (channelTimetables.has(norm)) {
    return channelTimetables.get(norm) ?? null;
  }

  try {
    ensureDir(LIVE_SYNC_DIR);
    const filePath = path.join(LIVE_SYNC_DIR, `timetable-${getChannelFileKey(norm)}.json`);
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as LiveTimetablePayload;
      if (parsed && Array.isArray(parsed.entries)) {
        channelTimetables.set(norm, parsed);
        return parsed;
      }
    }
  } catch {
    // ignore read error
  }
  return null;
}

function saveChannelTimetable(channel: string, payload: LiveTimetablePayload): void {
  const norm = normalizeChannel(channel);
  channelTimetables.set(norm, payload);
  try {
    ensureDir(LIVE_SYNC_DIR);
    const filePath = path.join(LIVE_SYNC_DIR, `timetable-${getChannelFileKey(norm)}.json`);
    fs.writeFileSync(filePath, JSON.stringify(payload));
  } catch {
    // ignore disk write error
  }
}

function loadChannelHomeworks(channel: string): LiveHomeworksPayload | null {
  const norm = normalizeChannel(channel);
  if (channelHomeworks.has(norm)) {
    return channelHomeworks.get(norm) ?? null;
  }

  try {
    ensureDir(LIVE_SYNC_DIR);
    const filePath = path.join(LIVE_SYNC_DIR, `homeworks-${getChannelFileKey(norm)}.json`);
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as LiveHomeworksPayload;
      if (parsed && Array.isArray(parsed.homeworks)) {
        channelHomeworks.set(norm, parsed);
        return parsed;
      }
    }
  } catch {
    // ignore read error
  }
  return null;
}

function saveChannelHomeworks(channel: string, payload: LiveHomeworksPayload): void {
  const norm = normalizeChannel(channel);
  channelHomeworks.set(norm, payload);
  try {
    ensureDir(LIVE_SYNC_DIR);
    const filePath = path.join(LIVE_SYNC_DIR, `homeworks-${getChannelFileKey(norm)}.json`);
    fs.writeFileSync(filePath, JSON.stringify(payload));
  } catch {
    // ignore disk write error
  }
}

function loadChannelSpickers(channel: string): LiveSpickerPayload | null {
  const norm = normalizeChannel(channel);
  if (channelSpickers.has(norm)) {
    return channelSpickers.get(norm) ?? null;
  }

  try {
    ensureDir(LIVE_SYNC_DIR);
    const filePath = path.join(LIVE_SYNC_DIR, `spicker-${getChannelFileKey(norm)}.json`);
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as LiveSpickerPayload;
      if (parsed && Array.isArray(parsed.spickers)) {
        channelSpickers.set(norm, parsed);
        return parsed;
      }
    }
  } catch {
    // ignore read error
  }
  return null;
}

function saveChannelSpickers(channel: string, payload: LiveSpickerPayload): void {
  const norm = normalizeChannel(channel);
  const trimmed: LiveSpickerPayload = {
    ...payload,
    spickers: payload.spickers.slice(0, 40),
  };
  channelSpickers.set(norm, trimmed);
  try {
    ensureDir(LIVE_SYNC_DIR);
    const filePath = path.join(LIVE_SYNC_DIR, `spicker-${getChannelFileKey(norm)}.json`);
    fs.writeFileSync(filePath, JSON.stringify(trimmed));
  } catch {
    // ignore disk write error
  }
}

function loadChannelWhatsApp(channel: string): LiveWhatsAppMessagePayload[] {
  const norm = normalizeChannel(channel);
  if (channelWhatsApp.has(norm)) {
    return channelWhatsApp.get(norm) ?? [];
  }
  try {
    ensureDir(LIVE_SYNC_DIR);
    const filePath = path.join(LIVE_SYNC_DIR, `whatsapp-${getChannelFileKey(norm)}.json`);
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as LiveWhatsAppMessagePayload[];
      if (Array.isArray(parsed)) {
        channelWhatsApp.set(norm, parsed);
        return parsed;
      }
    }
  } catch {
    // ignore read error
  }
  return [];
}

function appendChannelWhatsApp(
  channel: string,
  msg: LiveWhatsAppMessagePayload
): LiveWhatsAppMessagePayload[] {
  const norm = normalizeChannel(channel);
  const existing = loadChannelWhatsApp(norm);
  const next = [msg, ...existing.filter((m) => m.id !== msg.id)].slice(0, 120);
  channelWhatsApp.set(norm, next);
  try {
    ensureDir(LIVE_SYNC_DIR);
    const filePath = path.join(LIVE_SYNC_DIR, `whatsapp-${getChannelFileKey(norm)}.json`);
    fs.writeFileSync(filePath, JSON.stringify(next));
  } catch {
    // ignore disk write error
  }
  return next;
}

function broadcastToChannel(channel: string, event: string, data: unknown) {
  const clients = channelClients.get(channel);
  if (!clients) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try {
      res.write(payload);
    } catch {
      clients.delete(res);
    }
  }
}

// ==========================================
// WHATSAPP WEB QR-CODE SESSION MANAGER (SILENT)
// ==========================================

type WaQrStatus = 'idle' | 'connecting' | 'qr' | 'connected' | 'logged_out' | 'error';

interface WaDiscoveredMessage {
  id: string;
  sender: string;
  text: string;
  fromMe: boolean;
  timestamp: number;
}

interface WaDiscoveredChat {
  jid: string;
  title: string;
  phoneNumber?: string;
  isGroup: boolean;
  lastMessageAt: number;
  lastMessageText?: string;
  unreadCount: number;
  messages: WaDiscoveredMessage[];
}

interface WaQrSession {
  channel: string;
  status: WaQrStatus;
  qrDataUrl: string | null;
  linkedUser: { id: string; name?: string; phoneNumber?: string } | null;
  errorMessage: string | null;
  chats: Map<string, WaDiscoveredChat>;
  contacts: Map<string, string>;
  socket: ReturnType<typeof makeWASocket> | null;
  reconnectAttempts: number;
  stopping: boolean;
  connectingPromise: Promise<void> | null;
  updatedAt: number;
}

const waQrSessions = new Map<string, WaQrSession>();

const silentWaLogger = {
  level: 'silent',
  child: () => silentWaLogger,
  trace: () => {},
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

function getWaAuthDir(channel: string): string {
  const norm = normalizeChannel(channel);
  const key = getChannelFileKey(norm) || 'default';
  const resolved = path.resolve(WA_AUTH_ROOT, key);
  if (!resolved.startsWith(WA_AUTH_ROOT + path.sep)) {
    throw new Error('Ungültiger WhatsApp Auth-Pfad.');
  }
  return resolved;
}

function hasSavedWaAuth(channel: string): boolean {
  try {
    const dir = getWaAuthDir(channel);
    return fs.existsSync(path.join(dir, 'creds.json'));
  } catch {
    return false;
  }
}

function getOrCreateWaSession(channel: string): WaQrSession {
  const norm = normalizeChannel(channel);
  const existing = waQrSessions.get(norm);
  if (existing) return existing;
  const created: WaQrSession = {
    channel: norm,
    status: 'idle',
    qrDataUrl: null,
    linkedUser: null,
    errorMessage: null,
    chats: new Map(),
    contacts: new Map(),
    socket: null,
    reconnectAttempts: 0,
    stopping: false,
    connectingPromise: null,
    updatedAt: Date.now(),
  };
  waQrSessions.set(norm, created);
  return created;
}

function jidToPhone(jid: string): string | undefined {
  if (!jid || jid.endsWith('@g.us') || jid.endsWith('@lid')) return undefined;
  const userPart = jid.split('@')[0]?.split(':')[0] || '';
  const digits = userPart.replace(/[^\d]/g, '');
  return digits.length >= 6 ? digits : undefined;
}

function isSupportedWaChatJid(jid: string | null | undefined): jid is string {
  if (!jid) return false;
  if (jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) {
    return false;
  }
  return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@g.us') || jid.endsWith('@lid');
}

function unwrapWaMessageContent(msg: proto.IMessage | null | undefined): proto.IMessage | null {
  if (!msg) return null;
  if (msg.ephemeralMessage?.message) return unwrapWaMessageContent(msg.ephemeralMessage.message);
  if (msg.viewOnceMessage?.message) return unwrapWaMessageContent(msg.viewOnceMessage.message);
  if (msg.viewOnceMessageV2?.message) return unwrapWaMessageContent(msg.viewOnceMessageV2.message);
  if (msg.documentWithCaptionMessage?.message) {
    return unwrapWaMessageContent(msg.documentWithCaptionMessage.message);
  }
  return msg;
}

function extractWaMessageText(waMsg: WAMessage): string {
  const content = unwrapWaMessageContent(waMsg.message);
  if (!content) return '';
  if (content.reactionMessage || content.protocolMessage) return '';
  if (typeof content.conversation === 'string' && content.conversation.trim()) {
    return content.conversation.trim();
  }
  if (typeof content.extendedTextMessage?.text === 'string' && content.extendedTextMessage.text.trim()) {
    return content.extendedTextMessage.text.trim();
  }
  if (content.imageMessage) {
    const cap = String(content.imageMessage.caption || '').trim();
    return cap ? `[Foto] ${cap}` : '[Foto]';
  }
  if (content.videoMessage) {
    const cap = String(content.videoMessage.caption || '').trim();
    return cap ? `[Video] ${cap}` : '[Video]';
  }
  if (content.documentMessage) {
    const name = String(content.documentMessage.fileName || content.documentMessage.title || '').trim();
    return name ? `[Dokument: ${name}]` : '[Dokument]';
  }
  if (content.audioMessage) {
    return content.audioMessage.ptt ? '[Sprachnachricht]' : '[Audio]';
  }
  if (content.stickerMessage) return '[Sticker]';
  if (content.locationMessage) return '[Standort]';
  if (content.contactMessage) {
    return `[Kontakt: ${content.contactMessage.displayName || 'Unbekannt'}]`;
  }
  if (content.pollCreationMessage?.name) {
    return `[Umfrage: ${content.pollCreationMessage.name}]`;
  }
  return '';
}

function resolveWaTimestampMs(rawTs: unknown): number {
  if (typeof rawTs === 'number' && Number.isFinite(rawTs)) {
    return rawTs > 1e12 ? rawTs : rawTs * 1000;
  }
  if (rawTs && typeof rawTs === 'object' && 'toNumber' in rawTs && typeof (rawTs as { toNumber: () => number }).toNumber === 'function') {
    const num = (rawTs as { toNumber: () => number }).toNumber();
    return num > 1e12 ? num : num * 1000;
  }
  const parsed = Number(rawTs);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed > 1e12 ? parsed : parsed * 1000;
  }
  return Date.now();
}

function getPublicQrState(session: WaQrSession) {
  const chats = Array.from(session.chats.values())
    .sort((a, b) => (b.lastMessageAt || 0) - (a.lastMessageAt || 0))
    .slice(0, 120)
    .map((c) => ({
      jid: c.jid,
      title: c.title,
      phoneNumber: c.phoneNumber,
      isGroup: c.isGroup,
      lastMessageAt: c.lastMessageAt,
      lastMessageText: c.lastMessageText,
      unreadCount: c.unreadCount,
    }));

  return {
    channel: session.channel,
    status: session.status,
    qrSupported: true,
    qrDataUrl: session.qrDataUrl,
    linkedUser: session.linkedUser,
    errorMessage: session.errorMessage,
    chats,
    hasSavedAuth: hasSavedWaAuth(session.channel),
    updatedAt: session.updatedAt,
  };
}

let cachedWaVersion: { version: [number, number, number]; fetchedAt: number } | null = null;
async function resolveWaVersion(): Promise<[number, number, number] | undefined> {
  if (cachedWaVersion && Date.now() - cachedWaVersion.fetchedAt < 6 * 60 * 60 * 1000) {
    return cachedWaVersion.version;
  }
  try {
    const versionInfo = await Promise.race([
      fetchLatestBaileysVersion(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
    ]);
    if (versionInfo && Array.isArray(versionInfo.version)) {
      cachedWaVersion = { version: versionInfo.version, fetchedAt: Date.now() };
      return versionInfo.version;
    }
  } catch {
    // use Baileys bundled WA Web version
  }
  return cachedWaVersion?.version;
}

function upsertDiscoveredWaChat(
  session: WaQrSession,
  jid: string,
  patch: Partial<WaDiscoveredChat>
): WaDiscoveredChat {
  const isGroup = jid.endsWith('@g.us');
  const phone = jidToPhone(jid);
  const contactTitle = session.contacts.get(jid);
  const existing = session.chats.get(jid);
  const fallbackTitle = contactTitle || (phone ? `+${phone}` : jid.split('@')[0] || 'WhatsApp Chat');
  const next: WaDiscoveredChat = {
    jid,
    title: patch.title || existing?.title || fallbackTitle,
    phoneNumber: patch.phoneNumber || existing?.phoneNumber || phone,
    isGroup: patch.isGroup ?? existing?.isGroup ?? isGroup,
    lastMessageAt: patch.lastMessageAt ?? existing?.lastMessageAt ?? 0,
    lastMessageText: patch.lastMessageText ?? existing?.lastMessageText,
    unreadCount: patch.unreadCount ?? existing?.unreadCount ?? 0,
    messages: existing?.messages ?? [],
  };
  if (patch.title && patch.title.trim()) {
    next.title = patch.title.trim();
  }
  session.chats.set(jid, next);
  return next;
}

function pushDiscoveredWaMessage(
  session: WaQrSession,
  jid: string,
  msg: WaDiscoveredMessage
) {
  const chat = upsertDiscoveredWaChat(session, jid, {});
  if (!chat.messages.some((m) => m.id === msg.id)) {
    chat.messages = [...chat.messages, msg]
      .sort((a, b) => a.timestamp - b.timestamp)
      .slice(-80);
  }
  if (msg.timestamp >= (chat.lastMessageAt || 0)) {
    chat.lastMessageAt = msg.timestamp;
    chat.lastMessageText = msg.text;
  }
}

async function startWhatsAppQrSession(
  channel: string,
  options: { forceNewQr?: boolean } = {}
): Promise<WaQrSession> {
  const session = getOrCreateWaSession(channel);

  if (session.status === 'connected' && session.socket && !options.forceNewQr) {
    return session;
  }

  if (session.connectingPromise) {
    if (!options.forceNewQr) {
      await session.connectingPromise;
      return session;
    }
    await session.connectingPromise.catch(() => undefined);
  }

  const runConnect = async () => {
    try {
      session.stopping = true;
      if (session.socket) {
        try {
          await session.socket.end(undefined);
        } catch {
          // ignore close errors
        }
        session.socket = null;
      }

      const authDir = getWaAuthDir(session.channel);
      if (options.forceNewQr && session.status !== 'connected') {
        try {
          fs.rmSync(authDir, { recursive: true, force: true });
        } catch {
          // ignore
        }
        session.chats.clear();
        session.contacts.clear();
        session.linkedUser = null;
      }

      ensureDir(WA_AUTH_ROOT);
      ensureDir(authDir);

      session.stopping = false;
      session.status = 'connecting';
      session.errorMessage = null;
      session.qrDataUrl = null;
      session.updatedAt = Date.now();
      broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));

      const { state, saveCreds } = await useMultiFileAuthState(authDir);
      const version = await resolveWaVersion();

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger: silentWaLogger,
        browser: Browsers.macOS('Desktop'),
        printQRInTerminal: false,
        syncFullHistory: false,
        markOnlineOnConnect: false,
        connectTimeoutMs: 30000,
      });

      session.socket = sock;

      sock.ev.on('creds.update', async () => {
        try {
          await saveCreds();
        } catch {
          // ignore save errors
        }
      });

    sock.ev.on('connection.update', async (update) => {
      if (session.socket !== sock) return;

      if (update.qr) {
        try {
          const qrDataUrl = await QRCode.toDataURL(update.qr, {
            width: 280,
            margin: 2,
            color: { dark: '#0f172a', light: '#ffffff' },
          });
          session.status = 'qr';
          session.qrDataUrl = qrDataUrl;
          session.errorMessage = null;
          session.updatedAt = Date.now();
          broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
        } catch {
          session.status = 'error';
          session.errorMessage = 'QR-Code konnte nicht erzeugt werden.';
          session.updatedAt = Date.now();
          broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
        }
      }

      if (update.connection === 'open') {
        session.status = 'connected';
        session.qrDataUrl = null;
        session.errorMessage = null;
        session.reconnectAttempts = 0;
        const userId = sock.user?.id || '';
        session.linkedUser = userId
          ? {
              id: userId,
              name: sock.user?.name || undefined,
              phoneNumber: jidToPhone(userId),
            }
          : null;
        session.updatedAt = Date.now();
        broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));

        // Silently load participating groups so group names are available right away
        try {
          const groups = await sock.groupFetchAllParticipating();
          for (const [jid, meta] of Object.entries(groups || {})) {
            if (isSupportedWaChatJid(jid)) {
              upsertDiscoveredWaChat(session, jid, {
                title: meta.subject || undefined,
                isGroup: true,
              });
            }
          }
          session.updatedAt = Date.now();
          broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
        } catch {
          // ignore if groups fail to fetch immediately
        }
      }

      if (update.connection === 'close') {
        const statusCode = (
          update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
        )?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        const replaced = statusCode === DisconnectReason.connectionReplaced;

        session.socket = null;

        if (session.stopping) {
          session.status = 'idle';
          session.qrDataUrl = null;
          session.updatedAt = Date.now();
          broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
          return;
        }

        if (loggedOut) {
          try {
            fs.rmSync(authDir, { recursive: true, force: true });
          } catch {
            // ignore
          }
          session.status = 'logged_out';
          session.qrDataUrl = null;
          session.linkedUser = null;
          session.errorMessage = 'WhatsApp-Verknüpfung wurde auf dem Handy beendet.';
          session.updatedAt = Date.now();
          broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
          return;
        }

        if (replaced) {
          session.status = 'error';
          session.qrDataUrl = null;
          session.errorMessage = 'WhatsApp Web Session wurde an anderer Stelle ersetzt.';
          session.updatedAt = Date.now();
          broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
          return;
        }

        const canReconnect =
          statusCode === DisconnectReason.restartRequired ||
          session.reconnectAttempts < 4;

        if (canReconnect) {
          session.reconnectAttempts += 1;
          session.status = 'connecting';
          session.updatedAt = Date.now();
          broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
          setTimeout(() => {
            if (!session.stopping) {
              void startWhatsAppQrSession(session.channel, { forceNewQr: false });
            }
          }, statusCode === DisconnectReason.restartRequired ? 350 : 2000);
        } else {
          session.status = 'error';
          session.qrDataUrl = null;
          session.errorMessage = 'Verbindung zu WhatsApp unterbrochen. Bitte erneut verbinden.';
          session.updatedAt = Date.now();
          broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
        }
      }
    });

    sock.ev.on('contacts.upsert', (contacts) => {
      for (const c of contacts) {
        const displayName = (c.name || c.notify || c.verifiedName || '').trim();
        if (c.id && displayName) {
          session.contacts.set(c.id, displayName);
          const chat = session.chats.get(c.id);
          if (chat && (!chat.title || chat.title.startsWith('+'))) {
            chat.title = displayName;
          }
        }
      }
    });

    sock.ev.on('contacts.update', (updates) => {
      for (const c of updates) {
        const displayName = (c.name || c.notify || c.verifiedName || '').trim();
        if (c.id && displayName) {
          session.contacts.set(c.id, displayName);
          const chat = session.chats.get(c.id);
          if (chat) {
            chat.title = displayName;
          }
        }
      }
    });

    sock.ev.on('chats.upsert', (chats) => {
      for (const c of chats) {
        if (!isSupportedWaChatJid(c.id)) continue;
        upsertDiscoveredWaChat(session, c.id, {
          title: c.name || undefined,
          isGroup: c.id.endsWith('@g.us'),
          lastMessageAt: c.conversationTimestamp
            ? resolveWaTimestampMs(c.conversationTimestamp)
            : undefined,
          unreadCount: typeof c.unreadCount === 'number' ? c.unreadCount : undefined,
        });
      }
      session.updatedAt = Date.now();
      broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
    });

    sock.ev.on('chats.update', (updates) => {
      for (const c of updates) {
        if (!isSupportedWaChatJid(c.id)) continue;
        upsertDiscoveredWaChat(session, c.id, {
          title: c.name || undefined,
          lastMessageAt: c.conversationTimestamp
            ? resolveWaTimestampMs(c.conversationTimestamp)
            : undefined,
          unreadCount: typeof c.unreadCount === 'number' ? c.unreadCount : undefined,
        });
      }
      session.updatedAt = Date.now();
      broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
    });

    sock.ev.on('messaging-history.set', ({ chats, contacts, messages }) => {
      for (const c of contacts || []) {
        const displayName = (c.name || c.notify || c.verifiedName || '').trim();
        if (c.id && displayName) {
          session.contacts.set(c.id, displayName);
        }
      }
      for (const c of chats || []) {
        if (!isSupportedWaChatJid(c.id)) continue;
        upsertDiscoveredWaChat(session, c.id, {
          title: c.name || session.contacts.get(c.id) || undefined,
          isGroup: c.id.endsWith('@g.us'),
          lastMessageAt: c.conversationTimestamp
            ? resolveWaTimestampMs(c.conversationTimestamp)
            : undefined,
          unreadCount: typeof c.unreadCount === 'number' ? c.unreadCount : undefined,
        });
      }
      for (const m of messages || []) {
        const jid = m.key?.remoteJid;
        if (!isSupportedWaChatJid(jid)) continue;
        const text = extractWaMessageText(m);
        if (!text) continue;
        const fromMe = Boolean(m.key?.fromMe);
        const participantJid = m.key?.participant || jid;
        const sender = fromMe
          ? 'Du'
          : m.pushName?.trim() ||
            session.contacts.get(participantJid) ||
            (jidToPhone(participantJid) ? `+${jidToPhone(participantJid)}` : 'Kontakt');
        if (!fromMe && !jid.endsWith('@g.us') && m.pushName?.trim()) {
          session.contacts.set(jid, m.pushName.trim());
        }
        pushDiscoveredWaMessage(session, jid, {
          id: String(m.key?.id || `wa_hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
          sender,
          text,
          fromMe,
          timestamp: resolveWaTimestampMs(m.messageTimestamp),
        });
      }
      session.updatedAt = Date.now();
      broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
    });

    sock.ev.on('messages.upsert', ({ messages, type }) => {
      let chatsTouched = false;
      for (const m of messages || []) {
        const jid = m.key?.remoteJid;
        if (!isSupportedWaChatJid(jid)) continue;
        const text = extractWaMessageText(m);
        if (!text) continue;
        const fromMe = Boolean(m.key?.fromMe);
        const participantJid = m.key?.participant || jid;
        const pushName = m.pushName?.trim();
        if (!fromMe && !jid.endsWith('@g.us') && pushName && !session.contacts.has(jid)) {
          session.contacts.set(jid, pushName);
        }
        const sender = fromMe
          ? 'Du'
          : pushName ||
            session.contacts.get(participantJid) ||
            (jidToPhone(participantJid) ? `+${jidToPhone(participantJid)}` : 'Kontakt');
        const msgId = String(
          m.key?.id || `wa_qr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        );
        const ts = resolveWaTimestampMs(m.messageTimestamp);

        pushDiscoveredWaMessage(session, jid, {
          id: msgId,
          sender,
          text,
          fromMe,
          timestamp: ts,
        });
        chatsTouched = true;

        // Silently forward live incoming messages to subscribed workspace clients (zero audio/alerts)
        if (!fromMe && type === 'notify') {
          const chatObj = session.chats.get(jid);
          const payload: LiveWhatsAppMessagePayload = {
            id: msgId,
            channel: session.channel,
            jid,
            chatTitle: chatObj?.title || sender,
            phoneNumber: jidToPhone(jid),
            sender,
            text: text.slice(0, 4000),
            timestamp: ts,
            source: 'whatsapp_qr',
          };
          appendChannelWhatsApp(session.channel, payload);
          broadcastToChannel(session.channel, 'whatsapp-message', payload);
        }
      }

      if (chatsTouched) {
        session.updatedAt = Date.now();
        broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
      }
    });
    } catch (err) {
      session.socket = null;
      session.status = 'error';
      session.qrDataUrl = null;
      session.errorMessage =
        err instanceof Error
          ? err.message
          : 'WhatsApp-QR-Verbindung konnte nicht aufgebaut werden.';
      session.updatedAt = Date.now();
      broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
    }
  };

  const p = runConnect().finally(() => {
    if (session.connectingPromise === p) {
      session.connectingPromise = null;
    }
  });
  session.connectingPromise = p;
  await p;
  return session;
}

async function disconnectWhatsAppQrSession(channel: string): Promise<WaQrSession> {
  const session = getOrCreateWaSession(channel);
  session.stopping = true;
  const sock = session.socket;
  session.socket = null;
  if (sock) {
    try {
      await sock.logout();
    } catch {
      try {
        await sock.end(undefined);
      } catch {
        // ignore
      }
    }
  }
  try {
    const authDir = getWaAuthDir(session.channel);
    fs.rmSync(authDir, { recursive: true, force: true });
  } catch {
    // ignore
  }
  session.status = 'idle';
  session.qrDataUrl = null;
  session.linkedUser = null;
  session.errorMessage = null;
  session.chats.clear();
  session.contacts.clear();
  session.updatedAt = Date.now();
  broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
  return session;
}

function isValidTarget(raw: string): raw is ApkTarget {
  return (VALID_TARGETS as readonly string[]).includes(raw);
}

function getApkPaths(target: ApkTarget) {
  return {
    apkPath: path.join(APK_STORAGE_DIR, `${target}.apk`),
    metaPath: path.join(APK_STORAGE_DIR, `${target}.meta.json`),
  };
}

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function sanitizeSafeFileName(raw: string, fallback = 'app.apk'): string {
  const base = path.basename(raw || fallback).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || base === '.' || base === '..') return fallback;
  return base;
}

function listAaaFiles(): AaaFileItem[] {
  ensureDir(AAA_DIR);
  const entries = fs.readdirSync(AAA_DIR, { withFileTypes: true });
  const files: AaaFileItem[] = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const lower = entry.name.toLowerCase();
    if (!lower.endsWith('.apk') && !lower.endsWith('.zip') && lower !== 'readme.txt') continue;

    const fullPath = path.join(AAA_DIR, entry.name);
    const stat = fs.statSync(fullPath);
    if (stat.size <= 0) continue;

    const buf = fs.readFileSync(fullPath);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    files.push({
      name: entry.name,
      sizeBytes: stat.size,
      sha256,
      updatedAt: stat.mtimeMs,
      downloadUrl: `/aaa/${encodeURIComponent(entry.name)}`,
    });
  }

  return files.sort((a, b) => b.updatedAt - a.updatedAt);
}

function readApkStatus(target: ApkTarget): {
  target: ApkTarget;
  available: boolean;
  downloadUrl: string | null;
  fileName?: string;
  version?: string;
  minAndroid?: string;
  changelog?: string;
  sizeBytes?: number;
  sha256?: string;
  uploadedAt?: number;
} {
  try {
    const { apkPath, metaPath } = getApkPaths(target);
    if (!fs.existsSync(apkPath) || !fs.existsSync(metaPath)) {
      return { target, available: false, downloadUrl: null };
    }
    const stat = fs.statSync(apkPath);
    if (!stat.isFile() || stat.size === 0) {
      return { target, available: false, downloadUrl: null };
    }
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as ApkMetadata;
    return {
      ...meta,
      target,
      available: true,
      downloadUrl: `/downloads/${target}.apk`,
      sizeBytes: stat.size,
    };
  } catch {
    return { target, available: false, downloadUrl: null };
  }
}

// ==========================================
// PURE NODE STANDARD ZIP ARCHIVE BUILDER
// ==========================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf-8');
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed);
    const crc = crc32(uncompressed);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function safeParseModelJson<T>(rawText: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned || '{}') as T;
}

const ANDROID_ZIP_EXCLUDED_DIRS = new Set(['.gradle', 'build', '.idea', 'captures']);

function collectFilesRecursive(
  baseDir: string,
  currentDir = baseDir
): Array<{ relPath: string; fullPath: string }> {
  if (!fs.existsSync(currentDir)) return [];
  const items = fs.readdirSync(currentDir, { withFileTypes: true });
  const results: Array<{ relPath: string; fullPath: string }> = [];
  for (const item of items) {
    if (item.isDirectory() && ANDROID_ZIP_EXCLUDED_DIRS.has(item.name)) {
      continue;
    }
    const full = path.join(currentDir, item.name);
    if (item.isDirectory()) {
      results.push(...collectFilesRecursive(baseDir, full));
    } else if (item.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      results.push({ relPath: rel, fullPath: full });
    }
  }
  return results;
}

function buildAndroidPackageZip(appUrl?: string): Buffer {
  const validCustomUrl =
    appUrl && /^https?:\/\/[^\s"'<>]+$/i.test(appUrl) ? appUrl : null;
  const defaultAppUrl = (process.env.APP_URL || '').replace(/\/+$/, '');

  let customHost: string | null = null;
  if (validCustomUrl) {
    try {
      customHost = new URL(validCustomUrl).hostname;
    } catch {
      customHost = null;
    }
  }

  const files = collectFilesRecursive(ANDROID_PROJECT_DIR);
  const zipEntries = files.map((file) => {
    let data = fs.readFileSync(file.fullPath);
    if (
      validCustomUrl &&
      (file.relPath === 'gradle.properties' ||
        file.relPath === 'app/build.gradle' ||
        file.relPath === '.github/workflows/build-apks.yml')
    ) {
      let updatedText = data
        .toString('utf-8')
        .replaceAll('https://2-beta-gzba.netlify.app', validCustomUrl)
        .replaceAll('https://schoolzzhood.netlify.app', validCustomUrl)
        .replaceAll(
          'https://ais-pre-tu6tiwmwz2clxinmoujca3-277607258178.europe-west2.run.app',
          validCustomUrl
        )
        .replaceAll(
          'https://ais-pre-rvkt4ioj76inbxuhuil6ck-560842682919.europe-west2.run.app',
          validCustomUrl
        );
      if (defaultAppUrl) {
        updatedText = updatedText.replaceAll(defaultAppUrl, validCustomUrl);
      }
      data = Buffer.from(updatedText, 'utf-8');
    } else if (
      customHost &&
      file.relPath === 'app/src/main/AndroidManifest.xml'
    ) {
      const updatedManifest = data
        .toString('utf-8')
        .replaceAll('schoolzzhood.netlify.app', customHost);
      data = Buffer.from(updatedManifest, 'utf-8');
    }
    return { name: file.relPath, data };
  });

  return buildZipBuffer(zipEntries);
}

const REPO_ZIP_EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  'dev-dist',
  '.git',
  '.aistudio',
  'uploads',
  'aaa',
  '.gradle',
  'build',
  '.idea',
  'captures',
]);

const REPO_OFFICIAL_AISTUDIO_FILES = new Set([
  '1797373707645_af0f54cf.gif',
  '1797373416112_f0ddaf24.jpg',
]);

function collectRepoFiles(
  baseDir: string,
  currentDir = baseDir
): Array<{ relPath: string; fullPath: string }> {
  if (!fs.existsSync(currentDir)) return [];
  const items = fs.readdirSync(currentDir, { withFileTypes: true });
  const results: Array<{ relPath: string; fullPath: string }> = [];
  for (const item of items) {
    const full = path.join(currentDir, item.name);
    const rel = path.relative(baseDir, full).split(path.sep).join('/');
    if (item.isDirectory()) {
      if (REPO_ZIP_EXCLUDED_DIRS.has(item.name)) continue;
      if (rel === 'android-apks/app/src/main/assets/www') continue;
      results.push(...collectRepoFiles(baseDir, full));
    } else if (item.isFile()) {
      if (item.name === '.env' || (item.name.startsWith('.env.') && item.name !== '.env.example')) {
        continue;
      }
      if (
        rel.startsWith('public/assets/aistudio/') &&
        !REPO_OFFICIAL_AISTUDIO_FILES.has(item.name)
      ) {
        continue;
      }
      const lowerName = item.name.toLowerCase();
      if (lowerName.endsWith('.apk') || lowerName.endsWith('.zip') || lowerName.endsWith('.keystore')) {
        continue;
      }
      results.push({ relPath: rel, fullPath: full });
    }
  }
  return results;
}

function buildFullRepoZip(): Buffer {
  const rootDir = __dirname;
  const files = collectRepoFiles(rootDir);
  const zipEntries = files.map((file) => ({
    name: file.relPath,
    data: fs.readFileSync(file.fullPath),
  }));
  return buildZipBuffer(zipEntries);
}

async function startServer() {
  ensureDir(AAA_DIR);
  ensureDir(APK_STORAGE_DIR);
  ensureDir(LIVE_SYNC_DIR);

  const app = express();
  const httpServer = http.createServer(app);

  interface StoredAdminAuth {
    salt: string;
    hash: string;
    createdAt: number;
  }

  const isEnvAdminConfigured = (): boolean =>
    Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0);

  const readStoredAdminAuth = (): StoredAdminAuth | null => {
    try {
      if (!fs.existsSync(ADMIN_AUTH_PATH)) return null;
      const parsed = JSON.parse(fs.readFileSync(ADMIN_AUTH_PATH, 'utf-8')) as Partial<StoredAdminAuth>;
      if (parsed.salt && parsed.hash) {
        return {
          salt: String(parsed.salt),
          hash: String(parsed.hash),
          createdAt: Number(parsed.createdAt || Date.now()),
        };
      }
      return null;
    } catch {
      return null;
    }
  };

  const writeStoredAdminAuth = (password: string): void => {
    ensureDir(APK_STORAGE_DIR);
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    fs.writeFileSync(
      ADMIN_AUTH_PATH,
      JSON.stringify({ salt, hash, createdAt: Date.now() }, null, 2)
    );
  };

  const verifyAdminPassword = (candidate: string): boolean => {
    if (!candidate) return false;
    const envPw = process.env.ADMIN_PASSWORD?.trim();
    if (envPw) {
      const a = crypto.createHash('sha256').update(candidate).digest();
      const b = crypto.createHash('sha256').update(envPw).digest();
      return crypto.timingSafeEqual(a, b);
    }
    const stored = readStoredAdminAuth();
    if (!stored) return false;
    try {
      const expected = Buffer.from(stored.hash, 'hex');
      const actual = crypto.scryptSync(candidate, stored.salt, 64);
      if (expected.length !== actual.length) return false;
      return crypto.timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  };

  const createAdminToken = (): { token: string; expiresAt: number } => {
    const now = Date.now();
    const expiresAt = now + ADMIN_SESSION_TTL_MS;
    const payload = Buffer.from(
      JSON.stringify({ role: 'admin', iat: now, exp: expiresAt })
    ).toString('base64url');
    const signature = crypto
      .createHmac('sha256', ADMIN_TOKEN_SECRET)
      .update(payload)
      .digest('base64url');
    return { token: `${payload}.${signature}`, expiresAt };
  };

  const verifyAdminToken = (token: string | undefined | null): boolean => {
    if (!token || typeof token !== 'string') return false;
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    const [payload, signature] = parts;
    if (!payload || !signature) return false;
    try {
      const expectedSig = crypto
        .createHmac('sha256', ADMIN_TOKEN_SECRET)
        .update(payload)
        .digest('base64url');
      const sigBuf = Buffer.from(signature);
      const expectedBuf = Buffer.from(expectedSig);
      if (sigBuf.length !== expectedBuf.length) return false;
      if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return false;
      const decoded = JSON.parse(
        Buffer.from(payload, 'base64url').toString('utf-8')
      ) as { role?: string; exp?: number };
      return decoded.role === 'admin' && typeof decoded.exp === 'number' && decoded.exp > Date.now();
    } catch {
      return false;
    }
  };

  const extractBearerToken = (req: Request): string | null => {
    const authHeader = req.header('authorization') || '';
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      return authHeader.slice(7).trim() || null;
    }
    return null;
  };

  const isAdminRequest = (req: Request): boolean => verifyAdminToken(extractBearerToken(req));

  const requireAdminAuth = (
    req: Request,
    res: Response,
    next: express.NextFunction
  ) => {
    if (!isAdminRequest(req)) {
      return res.status(401).json({
        error: 'Zugriff verweigert. Bitte zuerst im Adminbereich anmelden.',
      });
    }
    return next();
  };

  app.use((req, res, next) => {
    const isProtectedPath =
      req.path.startsWith('/api/admin') ||
      req.path.startsWith('/api/aaa') ||
      req.path.startsWith('/aaa') ||
      req.path.endsWith('/upload') ||
      req.path === '/api/apk' ||
      req.path.startsWith('/api/apks/netffly') ||
      req.path.endsWith('.zip');

    if (
      req.path.startsWith('/api/') ||
      req.path.startsWith('/aaa/') ||
      req.path.startsWith('/downloads/')
    ) {
      if (!isProtectedPath && !req.header('authorization')) {
        res.setHeader('Access-Control-Allow-Origin', '*');
      } else if (req.headers.origin) {
        const host = req.get('host');
        try {
          const parsedOrigin = new URL(req.headers.origin);
          if (host && parsedOrigin.host === host) {
            res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
            res.setHeader('Vary', 'Origin');
          }
        } catch {
          // ignore malformed origin
        }
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, x-apk-filename, x-apk-version, x-apk-min-android, x-apk-changelog'
      );
      if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
    }
    return next();
  });

  // ==========================================
  // ADMIN AUTHENTICATION & PROTECTED OVERVIEW
  // ==========================================

  app.get('/api/admin/status', (req: Request, res: Response) => {
    const envConfigured = isEnvAdminConfigured();
    const stored = readStoredAdminAuth();
    const configured = envConfigured || Boolean(stored);
    return res.json({
      configured,
      needsSetup: !configured,
      envConfigured,
      authenticated: isAdminRequest(req),
    });
  });

  app.post('/api/admin/setup', express.json(), (req: Request, res: Response) => {
    if (isEnvAdminConfigured() || readStoredAdminAuth()) {
      return res.status(409).json({
        error: 'Ein Admin-Passwort ist bereits eingerichtet. Bitte normal anmelden.',
      });
    }
    const password = String((req.body as { password?: string })?.password || '');
    if (password.length < 6) {
      return res.status(400).json({
        error: 'Das Admin-Passwort muss mindestens 6 Zeichen lang sein.',
      });
    }
    writeStoredAdminAuth(password);
    const { token, expiresAt } = createAdminToken();
    return res.json({ ok: true, token, expiresAt });
  });

  app.post('/api/admin/login', express.json(), (req: Request, res: Response) => {
    const envConfigured = isEnvAdminConfigured();
    const stored = readStoredAdminAuth();
    if (!envConfigured && !stored) {
      return res.status(400).json({
        error: 'Noch kein Admin-Passwort festgelegt. Bitte zuerst ein Passwort erstellen.',
      });
    }
    const password = String((req.body as { password?: string })?.password || '');
    if (!verifyAdminPassword(password)) {
      return res.status(401).json({ error: 'Falsches Admin-Passwort.' });
    }
    const { token, expiresAt } = createAdminToken();
    return res.json({ ok: true, token, expiresAt });
  });

  app.post(
    '/api/admin/change-password',
    requireAdminAuth,
    express.json(),
    (req: Request, res: Response) => {
      if (isEnvAdminConfigured()) {
        return res.status(400).json({
          error:
            'Das Admin-Passwort wird über die Umgebungsvariable ADMIN_PASSWORD gesteuert.',
        });
      }
      const currentPassword = String(
        (req.body as { currentPassword?: string })?.currentPassword || ''
      );
      const nextPassword = String(
        (req.body as { nextPassword?: string })?.nextPassword || ''
      );
      if (!verifyAdminPassword(currentPassword)) {
        return res.status(401).json({ error: 'Aktuelles Passwort stimmt nicht.' });
      }
      if (nextPassword.length < 6) {
        return res.status(400).json({
          error: 'Das neue Passwort muss mindestens 6 Zeichen lang sein.',
        });
      }
      writeStoredAdminAuth(nextPassword);
      return res.json({ ok: true });
    }
  );

  app.get('/api/admin/overview', requireAdminAuth, (_req: Request, res: Response) => {
    let subscribers: Array<{ email: string; createdAt: number }> = [];
    try {
      if (fs.existsSync(SUBSCRIBERS_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(SUBSCRIBERS_PATH, 'utf-8')) as Array<{
          email: string;
          createdAt: number;
        }>;
        if (Array.isArray(parsed)) subscribers = parsed;
      }
    } catch {
      subscribers = [];
    }

    const apks: Record<string, ReturnType<typeof readApkStatus>> = {};
    for (const target of VALID_TARGETS) {
      apks[target] = readApkStatus(target);
    }

    return res.json({
      version: CURRENT_APP_VERSION,
      aaaCount: listAaaFiles().length,
      subscribersCount: subscribers.length,
      subscribers: subscribers.slice(-50).reverse(),
      apks,
    });
  });

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      version: CURRENT_APP_VERSION,
      appUrl: DEFAULT_PUBLIC_APP_URL,
      lernosUrl: `${DEFAULT_PUBLIC_APP_URL}/lernos`,
      transport: 'sse',
      liveSync: true,
    });
  });

  // Public Firebase cloud configuration status
  app.get('/api/cloud/config', (_req: Request, res: Response) => {
    const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
    let configured = false;
    let projectId = '';
    if (fs.existsSync(firebaseConfigPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as {
          projectId?: string;
        };
        projectId = String(parsed.projectId || '').trim();
        configured = Boolean(projectId);
      } catch {
        configured = false;
      }
    }
    res.json({
      provider: 'firebase',
      configured,
      projectId,
    });
  });

  // Auto-upgrade version check for Web & public Android APKs
  app.get('/api/app/version', (req: Request, res: Response) => {
    const admin = isAdminRequest(req);
    const apks: Record<string, ReturnType<typeof readApkStatus>> = {};
    for (const target of VALID_TARGETS) {
      if (target === 'netffly' && !admin) continue;
      apks[target] = readApkStatus(target);
    }
    res.json({
      ok: true,
      webVersion: CURRENT_APP_VERSION,
      minSupportedVersion: '1.0.5',
      appUrl: DEFAULT_PUBLIC_APP_URL,
      lernosUrl: `${DEFAULT_PUBLIC_APP_URL}/lernos`,
      apks,
    });
  });

  // ==========================================
  // LERNOS SCANNER & LIVE DOCS SYNC ENDPOINTS
  // ==========================================

  app.post(
    '/api/scan-worksheet',
    express.json({ limit: '25mb' }),
    async (req: Request, res: Response) => {
      const { imageBase64, mimeType, fileName } = (req.body || {}) as {
        imageBase64?: string;
        mimeType?: string;
        fileName?: string;
      };
      const fallbackTitle =
        String(fileName || '')
          .replace(/\.[^.]+$/, '')
          .trim() || 'Foto-Scan';

      try {
        if (!imageBase64) {
          return res.status(400).json({ error: 'Kein Bild übermittelt.' });
        }

        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
          return res.json({
            title: fallbackTitle,
            subject: 'Foto-Scan',
            content: '',
            ocrUnavailable: true,
            notice:
              'Foto gespeichert & live synchronisiert. Automatische Texterkennung ist ohne aktiven Gemini-Schlüssel deaktiviert – du kannst den Text direkt manuell eingeben.',
          });
        }

        const cleanBase64 = (
          imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64
        ).trim();
        if (!cleanBase64) {
          return res.status(400).json({ error: 'Ungültige oder leere Bilddaten.' });
        }

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const prompt = `Analysiere dieses abfotografierte oder hochgeladene Arbeitsblatt präzise.
Extrahiere den gesamten Inhalt 1:1 in ein sauber strukturiertes, bearbeitbares Dokument auf Deutsch (oder in der Originalsprache des Arbeitsblatts):
- Erkenne einen klaren Dokumenttitel (falls sichtbar die Überschrift des Arbeitsblatts, sonst basierend auf "${fileName || 'Arbeitsblatt'}").
- Erkenne das Schulfach / Thema.
- Übernimm alle Überschriften, Aufgabennummern (z. B. Aufgabe 1, a), b)), Fragestellungen, Aufzählungen, Lückentexte (markiere Lücken deutlich als _____) und Tabellenzeilen vollständig und sauber formatiert, damit man das Arbeitsblatt direkt in Google Docs bearbeiten und ausfüllen kann.
- Füge keine erfundenen Inhalte hinzu.`;

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: mimeType || 'image/jpeg',
                  data: cleanBase64,
                },
              },
              { text: prompt },
            ],
          },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: {
                  type: Type.STRING,
                  description: 'Titel des Arbeitsblatts',
                },
                subject: {
                  type: Type.STRING,
                  description: 'Erkanntes Fach oder Thema',
                },
                content: {
                  type: Type.STRING,
                  description:
                    'Vollständiger strukturierter Text des Arbeitsblatts zum Bearbeiten',
                },
              },
              required: ['title', 'subject', 'content'],
            },
          },
        });

        const rawText = response.text ?? '{}';
        const parsed = safeParseModelJson<{
          title?: string;
          subject?: string;
          content?: string;
        }>(rawText);

        return res.json({
          title: parsed.title?.trim() || 'Gescanntes Arbeitsblatt',
          subject: parsed.subject?.trim() || 'Allgemein',
          content: parsed.content?.trim() || '',
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Fehler beim Scannen des Arbeitsblatts.';
        if (
          /quota|billing|resource_exhausted|429|403|permission_denied|api key/i.test(message)
        ) {
          return res.json({
            title: fallbackTitle,
            subject: 'Foto-Scan',
            content: '',
            ocrUnavailable: true,
            notice:
              'Foto gespeichert & live synchronisiert. KI-Texterkennung pausiert (kein KI-Kontingent/Billing) – du kannst das Arbeitsblatt direkt manuell ausfüllen.',
          });
        }
        return res.status(500).json({ error: message });
      }
    }
  );

  app.post(
    '/api/scan-homework',
    express.json({ limit: '25mb' }),
    async (req: Request, res: Response) => {
      const { imageBase64, mimeType, fileName, todayIso } = (req.body || {}) as {
        imageBase64?: string;
        mimeType?: string;
        fileName?: string;
        todayIso?: string;
      };
      const fallbackTitle =
        String(fileName || '')
          .replace(/\.[^.]+$/, '')
          .trim() || 'Gescannte Hausaufgabe';
      const baseDate =
        todayIso && /^\d{4}-\d{2}-\d{2}$/.test(todayIso)
          ? new Date(`${todayIso}T12:00:00`)
          : new Date();
      const tomorrowDate = new Date(baseDate.getTime() + 86400000);
      const defaultDueDate = `${tomorrowDate.getFullYear()}-${String(
        tomorrowDate.getMonth() + 1
      ).padStart(2, '0')}-${String(tomorrowDate.getDate()).padStart(2, '0')}`;
      const refIso = `${baseDate.getFullYear()}-${String(baseDate.getMonth() + 1).padStart(
        2,
        '0'
      )}-${String(baseDate.getDate()).padStart(2, '0')}`;
      const weekdayLabel = [
        'Sonntag',
        'Montag',
        'Dienstag',
        'Mittwoch',
        'Donnerstag',
        'Freitag',
        'Samstag',
      ][baseDate.getDay()];

      try {
        if (!imageBase64) {
          return res.status(400).json({ error: 'Kein Hausaufgaben-Bild übermittelt.' });
        }

        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
          return res.json({
            title: fallbackTitle,
            subject: 'Hausaufgabe',
            ce: '',
            dueDate: defaultDueDate,
            summary:
              'Foto gespeichert. Ohne aktiven Gemini-Schlüssel kannst du den Text manuell ergänzen.',
            docBodyText: `Aufgabe: ${fallbackTitle}\n\nNotizen / Lösung:\n(Manuell ergänzen oder später per KI auswerten)`,
            ocrUnavailable: true,
            notice:
              'Hausaufgabe gespeichert & live synchronisiert. Automatische KI-Lösung ist ohne aktiven Gemini-Schlüssel deaktiviert.',
          });
        }

        const cleanBase64 = (
          imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64
        ).trim();
        if (!cleanBase64) {
          return res.status(400).json({ error: 'Ungültige oder leere Bilddaten.' });
        }

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const interaction = await ai.interactions.create({
          model: 'gemini-4-hydrogen',
          input: [
            {
              type: 'image',
              mime_type: mimeType || 'image/jpeg',
              data: cleanBase64,
            },
            {
              type: 'text',
              text: `Heutiges Datum: ${weekdayLabel}, ${refIso}. Dateiname: "${fileName || 'Hausaufgabe'}".
Lies alle abfotografierten Hausaufgaben vollständig aus, erkenne Fach/CE und ein eventuelles Abgabedatum (sonst Standard "${defaultDueDate}"), löse bzw. bearbeite alle Aufgaben vollständig und verständlich auf Deutsch für ein direkt abgabefertiges Word-Dokument (.doc).`,
            },
          ],
          system_instruction: `Du bist der KI-Hausaufgaben-Assistent in $coolZz.HooD (Schule, Pflege/PFA, Ausbildung, Studium).
Deine Aufgabe:
1. Erfasse alle Aufgaben auf dem Foto präzise.
2. Erstelle in "docBodyText" ein komplettes, sauber gegliedertes, abgabefertiges Dokument auf Deutsch mit:
   - Jeder erkannten Aufgabe (z. B. "Aufgabe 1: ...")
   - Der vollständigen, fachlich korrekten und leicht verständlichen Musterlösung / Ausarbeitung ("Lösung: ...") direkt darunter, inklusive Rechenwegen, Pflegemaßnahmen oder Begründungen wo nötig.
3. Erkenne das Fach ("subject"), optional das CE/Lernfeld ("ce", z. B. "CE 03" falls erkennbar), einen prägnanten Titel ("title") und einen 1-Satz-Überblick ("summary").
4. Falls auf dem Blatt ein Abgabedatum oder Wochentag steht (z. B. "bis Freitag", "18.12."), berechne "dueDate" exakt als "YYYY-MM-DD" ausgehend vom heutigen Datum; sonst verwende "${defaultDueDate}".`,
          generation_config: {
            thinking_level: 'low',
          },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                subject: { type: 'string' },
                ce: { type: 'string' },
                dueDate: { type: 'string' },
                summary: { type: 'string' },
                docBodyText: { type: 'string' },
              },
              required: ['title', 'subject', 'dueDate', 'summary', 'docBodyText'],
            },
          },
        });

        const parsed = safeParseModelJson<{
          title?: string;
          subject?: string;
          ce?: string;
          dueDate?: string;
          summary?: string;
          docBodyText?: string;
        }>(interaction.output_text || '{}');

        const parsedDue = String(parsed.dueDate || '').trim();
        const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(parsedDue) ? parsedDue : defaultDueDate;

        return res.json({
          title: String(parsed.title || fallbackTitle).trim().slice(0, 180) || fallbackTitle,
          subject: String(parsed.subject || 'Allgemein').trim().slice(0, 100) || 'Allgemein',
          ce: String(parsed.ce || '').trim().slice(0, 60),
          dueDate,
          summary: String(parsed.summary || '').trim().slice(0, 400),
          docBodyText: String(parsed.docBodyText || '').trim().slice(0, 16000),
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Fehler beim Scannen der Hausaufgabe.';
        if (
          /quota|billing|resource_exhausted|429|403|permission_denied|api key/i.test(message)
        ) {
          return res.json({
            title: fallbackTitle,
            subject: 'Hausaufgabe',
            ce: '',
            dueDate: defaultDueDate,
            summary:
              'Foto gespeichert. KI-Kontingent aktuell pausiert – Lösung kann manuell ergänzt werden.',
            docBodyText: `Aufgabe: ${fallbackTitle}\n\nNotizen / Lösung:\n(Manuell ergänzen)`,
            ocrUnavailable: true,
            notice:
              'Hausaufgabe gespeichert & live synchronisiert. KI-Texterkennung pausiert (kein KI-Kontingent/Billing).',
          });
        }
        return res.status(500).json({ error: message });
      }
    }
  );

  app.post(
    '/api/scan-timetable',
    express.json({ limit: '25mb' }),
    async (req: Request, res: Response) => {
      try {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
          return res.status(503).json({
            error:
              'KI-Stundenplan-Scan benötigt einen aktiven Gemini-API-Schlüssel. Du kannst Stunden jederzeit kostenlos manuell über „+ Stunde“ eintragen.',
          });
        }

        const { imageBase64, mimeType, fileName } = (req.body || {}) as {
          imageBase64?: string;
          mimeType?: string;
          fileName?: string;
        };

        if (!imageBase64) {
          return res.status(400).json({ error: 'Kein Stundenplan-Bild übermittelt.' });
        }

        const cleanBase64 = (
          imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64
        ).trim();
        if (!cleanBase64) {
          return res.status(400).json({ error: 'Ungültige oder leere Bilddaten.' });
        }

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const prompt = `Analysiere dieses abfotografierte oder hochgeladene Stundenplan-Bild (${fileName || 'Stundenplan'}) präzise.
Extrahiere alle erkennbaren Unterrichtsstunden bzw. Blöcke von Montag bis Freitag:
- day: 0 = Montag, 1 = Dienstag, 2 = Mittwoch, 3 = Donnerstag, 4 = Freitag.
- startTime und endTime im 24-Stunden-Format "HH:MM" (z. B. "08:00", "09:30"). Wenn bei einer Schulstunde nur eine Beginn-Zeit oder Stundennummer sichtbar ist, schätze eine sinnvolle Dauer (z. B. +45 oder +90 Minuten).
- subject: Name des Fachs / Kurses (z. B. Mathematik, Pflegeprozess, Anatomie).
- ce: Falls eine Curriculare Einheit / Modulnummer wie "CE 01", "CE 04" oder "LF 3" sichtbar ist, trage sie hier ein, sonst "".
- room: Raumnummer oder Raumname, falls sichtbar, sonst "".
- teacher: Lehrkraft / Kürzel, falls sichtbar, sonst "".
- note: Eventuelle Zusatzinfo (z. B. A/B-Woche, Gruppe), sonst "".
Überspringe reine Pausen ohne Unterricht und erfinde keine nicht sichtbaren Stunden.`;

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: mimeType || 'image/jpeg',
                  data: cleanBase64,
                },
              },
              { text: prompt },
            ],
          },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                entries: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      day: {
                        type: Type.INTEGER,
                        description: 'Wochentag 0=Mo, 1=Di, 2=Mi, 3=Do, 4=Fr',
                      },
                      startTime: {
                        type: Type.STRING,
                        description: 'Startzeit HH:MM',
                      },
                      endTime: {
                        type: Type.STRING,
                        description: 'Endzeit HH:MM',
                      },
                      subject: {
                        type: Type.STRING,
                        description: 'Fachname',
                      },
                      ce: {
                        type: Type.STRING,
                        description: 'Optionaler CE-/Lernfeld-Code',
                      },
                      room: {
                        type: Type.STRING,
                        description: 'Raum',
                      },
                      teacher: {
                        type: Type.STRING,
                        description: 'Lehrkraft oder Kürzel',
                      },
                      note: {
                        type: Type.STRING,
                        description: 'Optionale Notiz',
                      },
                    },
                    required: ['day', 'startTime', 'endTime', 'subject'],
                  },
                },
              },
              required: ['entries'],
            },
          },
        });

        const rawText = response.text ?? '{}';
        const parsed = safeParseModelJson<{
          entries?: Array<{
            day?: number;
            startTime?: string;
            endTime?: string;
            subject?: string;
            ce?: string;
            room?: string;
            teacher?: string;
            note?: string;
          }>;
        }>(rawText);

        const palette = [
          '#0284C7',
          '#059669',
          '#D97706',
          '#7C3AED',
          '#DC2626',
          '#0D9488',
          '#E11D48',
          '#4F46E5',
        ];
        const colorMap = new Map<string, string>();

        const normalizeHHMM = (raw: string | undefined, fallback: string): string => {
          const cleaned = String(raw || '').trim().replace('.', ':');
          const m = cleaned.match(/^(\d{1,2}):(\d{1,2})$/);
          if (m) {
            const hh = Math.min(23, Math.max(0, Number(m[1])));
            const mm = Math.min(59, Math.max(0, Number(m[2])));
            return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
          }
          const digits = cleaned.replace(/\D/g, '');
          if (digits.length === 4) {
            const hh = Math.min(23, Math.max(0, Number(digits.slice(0, 2))));
            const mm = Math.min(59, Math.max(0, Number(digits.slice(2, 4))));
            return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
          }
          return fallback;
        };

        const toMins = (hhmm: string) => {
          const [h, m] = hhmm.split(':').map(Number);
          return (h || 0) * 60 + (m || 0);
        };

        const fromMins = (total: number) => {
          const clamped = Math.min(23 * 60 + 59, Math.max(0, total));
          return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(
            clamped % 60
          ).padStart(2, '0')}`;
        };

        const entries = (parsed.entries ?? [])
          .filter((item) => String(item.subject || '').trim().length > 0)
          .map((item, idx) => {
            const subject = String(item.subject || '').trim();
            const dayNum = Number.isFinite(item.day)
              ? Math.min(4, Math.max(0, Math.round(Number(item.day))))
              : 0;
            const startTime = normalizeHHMM(item.startTime, '08:00');
            let endTime = normalizeHHMM(item.endTime, fromMins(toMins(startTime) + 45));
            if (toMins(endTime) <= toMins(startTime)) {
              endTime = fromMins(toMins(startTime) + 45);
            }

            const colorKey = subject.toLowerCase();
            if (!colorMap.has(colorKey)) {
              colorMap.set(colorKey, palette[colorMap.size % palette.length]);
            }

            return {
              id: `tt_scan_${Date.now()}_${idx}`,
              day: dayNum,
              startTime,
              endTime,
              subject,
              ce: item.ce?.trim() || undefined,
              room: String(item.room || '').trim(),
              teacher: String(item.teacher || '').trim(),
              color: colorMap.get(colorKey)!,
              note: item.note?.trim() || undefined,
            };
          });

        return res.json({ entries });
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Fehler beim Scannen des Stundenplans.';
        if (
          /quota|billing|resource_exhausted|429|403|permission_denied|api key/i.test(message)
        ) {
          return res.status(503).json({
            error:
              'KI-Stundenplan-Scan ist ohne Gemini-Kontingent pausiert. Du kannst deinen Stundenplan kostenlos manuell über „+ Stunde“ anlegen.',
          });
        }
        return res.status(500).json({ error: message });
      }
    }
  );

  // ==========================================
  // LERNOS KI-LERNASSISTENT (ALL-ROUND TUTOR)
  // ==========================================

  app.post(
    '/api/ai-tutor',
    express.json({ limit: '2mb' }),
    async (req: Request, res: Response) => {
      try {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
          return res.status(503).json({
            error:
              'Der KI-Lernassistent ist ohne aktiven Gemini-API-Schlüssel deaktiviert. Alle anderen $coolZz.HooD-Funktionen (Fachbuch, Collegeblock, Ordner, Hausaufgaben, Stundenplan, Cloud-Sync) funktionieren kostenlos ohne KI.',
          });
        }

        const body = (req.body || {}) as {
          question?: string;
          history?: Array<{ role?: string; text?: string }>;
          context?: {
            currentLesson?: string;
            scheduleSummary?: string;
            homeworkSummary?: string;
            mappenSummary?: string;
            activeBook?: string;
          };
        };

        const question = String(body?.question || '').trim().slice(0, 4000);
        if (!question) {
          return res.status(400).json({ error: 'Bitte gib eine Frage ein.' });
        }

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const ctxParts: string[] = [];
        if (body.context?.currentLesson) {
          ctxParts.push(`Aktueller/nächster Unterricht: ${String(body.context.currentLesson).slice(0, 300)}`);
        }
        if (body.context?.scheduleSummary) {
          ctxParts.push(`Heutiger Stundenplan: ${String(body.context.scheduleSummary).slice(0, 600)}`);
        }
        if (body.context?.homeworkSummary) {
          ctxParts.push(`Offene Hausaufgaben: ${String(body.context.homeworkSummary).slice(0, 600)}`);
        }
        if (body.context?.mappenSummary) {
          ctxParts.push(`Vorhandene CE-Mappen: ${String(body.context.mappenSummary).slice(0, 400)}`);
        }
        if (body.context?.activeBook) {
          ctxParts.push(`Aktuelles Fachbuch: ${String(body.context.activeBook).slice(0, 200)}`);
        }

        const systemInstruction = `Du bist der integrierte KI-Lernassistent in $coolZz.HooD (für Ausbildung, Pflege/PFA, Schule und Studium).
Beantworte alle Arten von Fragen präzise, freundlich, verständlich und strukturiert auf Deutsch (außer der Nutzer fragt explizit in einer anderen Sprache).
Du hilfst bei:
- Erklärungen zu Fächern, Pflegewissenschaft, Anatomie, Krankheitsbildern, Kommunikation, Recht, Mathe, Englisch, Deutsch & Prüfungsvorbereitung
- Hausaufgaben-Hilfe (Schritt-für-Schritt-Erklärung, Gliederung, Tipps, Lernkarten, Eselsbrücken — keine bloßen Floskeln)
- Zusammenfassungen, Lernplänen und Formulierungen für Berichte/Dokumentationen
Formatiere Antworten übersichtlich mit kurzen Absätzen und klaren Aufzählungspunkten (kein unnötiger Ballast).
${ctxParts.length > 0 ? `\nAktueller Lernkontext des Nutzers:\n${ctxParts.join('\n')}` : ''}`;

        const cleanHistory = Array.isArray(body.history)
          ? body.history
              .slice(-8)
              .filter(
                (m) =>
                  (m.role === 'user' || m.role === 'assistant') &&
                  typeof m.text === 'string' &&
                  m.text.trim().length > 0
              )
              .map((m) => ({
                role: m.role === 'assistant' ? 'model' : 'user',
                parts: [{ text: String(m.text).trim().slice(0, 3000) }],
              }))
          : [];

        const contents = [
          ...cleanHistory,
          { role: 'user', parts: [{ text: question }] },
        ];

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents,
          config: {
            systemInstruction,
          },
        });

        const answer = (response.text || '').trim();
        if (!answer) {
          return res.status(502).json({
            error: 'Die KI hat keine Antwort zurückgegeben. Bitte versuche es erneut.',
          });
        }

        return res.json({ answer });
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Fehler bei der KI-Anfrage.';
        if (
          /quota|billing|resource_exhausted|429|403|permission_denied|api key/i.test(message)
        ) {
          return res.status(503).json({
            error:
              'KI-Kontingent derzeit erschöpft oder kein Billing aktiv. Alle übrigen $coolZz.HooD-Apps und Cloud-Sync laufen kostenlos weiter.',
          });
        }
        return res.status(500).json({ error: message });
      }
    }
  );

  // ==========================================
  // LERNOS KI-SPICKZETTEL DESIGNER (WATCH-OPTIMIZED)
  // ==========================================

  app.post(
    '/api/generate-spicker',
    express.json({ limit: '25mb' }),
    async (req: Request, res: Response) => {
      try {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
          return res.status(503).json({
            error:
              'Der KI-Spicker-Designer benötigt einen aktiven Gemini-API-Schlüssel. Du kannst eigene Spickzettel auch direkt manuell im Editor anlegen.',
          });
        }

        const body = (req.body || {}) as {
          topic?: string;
          subject?: string;
          style?: 'kompakt' | 'formeln' | 'stichpunkte' | 'quiz';
          notes?: string;
          bookExcerpt?: string;
          worksheetTexts?: string[];
          attachments?: Array<{
            name?: string;
            mimeType?: string;
            base64?: string;
          }>;
        };

        const topic = String(body.topic || '').trim().slice(0, 300);
        const subject = String(body.subject || '').trim().slice(0, 120);
        const style =
          body.style === 'formeln' ||
          body.style === 'stichpunkte' ||
          body.style === 'quiz'
            ? body.style
            : 'kompakt';
        const notes = String(body.notes || '').trim().slice(0, 8000);
        const bookExcerpt = String(body.bookExcerpt || '').trim().slice(0, 14000);
        const worksheetTexts = Array.isArray(body.worksheetTexts)
          ? body.worksheetTexts
              .map((t) => String(t || '').trim().slice(0, 6000))
              .filter(Boolean)
              .slice(0, 5)
          : [];
        const rawAttachments = Array.isArray(body.attachments)
          ? body.attachments.slice(0, 4)
          : [];

        if (
          !topic &&
          !notes &&
          !bookExcerpt &&
          worksheetTexts.length === 0 &&
          rawAttachments.length === 0
        ) {
          return res.status(400).json({
            error:
              'Bitte gib ein Thema an oder füge Material aus Fachbuch, Arbeitsblatt oder Datei hinzu.',
          });
        }

        const styleGuideMap: Record<typeof style, string> = {
          kompakt:
            'Ultrakonzentrierter Smartwatch-Spicker: kurze Schlagworte, Zahlenwerte, Definitionen auf den Punkt.',
          formeln:
            'Fokus auf Normwerte, Formeln, Schemata, Grenzwerte, Einheiten und Rechenschritte.',
          stichpunkte:
            'Gliederung in logische Prüfungspunkte mit glasklaren Bulletpoints und Eselsbrücken.',
          quiz:
            'Kurze Frage → knackige Antwort Paare in den Sektionen (Prüfungssimulation für das Handgelenk).',
        };

        const textSections: string[] = [];
        if (topic) textSections.push(`Thema / Titelwunsch: ${topic}`);
        if (subject) textSections.push(`Fach / CE-Lernfeld: ${subject}`);
        textSections.push(`Gewünschtes Design: ${style} (${styleGuideMap[style]})`);
        if (notes) textSections.push(`Eigene Stichworte / Vorgaben:\n${notes}`);
        if (bookExcerpt) textSections.push(`Auszug aus dem Fachbuch:\n${bookExcerpt}`);
        if (worksheetTexts.length > 0) {
          textSections.push(
            `Arbeitsblätter / Mappen-Material:\n${worksheetTexts.join('\n---\n')}`
          );
        }

        const inputBlocks: Array<
          | { type: 'text'; text: string }
          | { type: 'image'; mime_type: string; data: string }
          | { type: 'document'; mime_type: string; data: string }
        > = [];

        for (const att of rawAttachments) {
          const mime = String(att.mimeType || '').trim().toLowerCase();
          const b64Raw = String(att.base64 || '').trim();
          const cleanB64 = (b64Raw.includes(',') ? b64Raw.split(',')[1] : b64Raw).trim();
          if (!cleanB64) continue;

          if (mime.startsWith('image/')) {
            inputBlocks.push({
              type: 'image',
              mime_type: mime,
              data: cleanB64,
            });
          } else if (mime === 'application/pdf') {
            inputBlocks.push({
              type: 'document',
              mime_type: 'application/pdf',
              data: cleanB64,
            });
          } else if (mime.startsWith('text/')) {
            try {
              const decoded = Buffer.from(cleanB64, 'base64').toString('utf8').slice(0, 8000);
              if (decoded.trim()) {
                textSections.push(`Datei (${att.name || 'Text'}):\n${decoded.trim()}`);
              }
            } catch {
              // skip undecodable text attachment
            }
          }
        }

        textSections.push(
          'Erstelle daraus jetzt einen übersichtlichen, prüfungssicheren Spickzettel optimiert für ein kleines Smartwatch-Display.'
        );
        inputBlocks.push({
          type: 'text',
          text: textSections.join('\n\n'),
        });

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const interaction = await ai.interactions.create({
          model: 'gemini-4-hydrogen',
          input:
            inputBlocks.length === 1 && inputBlocks[0].type === 'text'
              ? inputBlocks[0].text
              : inputBlocks,
          system_instruction: `Du bist der Spickzettel-Designer in $coolZz.HooD (Schule, Ausbildung, Pflege/PFA, Studium).
Deine Aufgabe ist es, aus hochgeladenen Dateien, Fachbuch-Auszügen, Arbeitsblättern oder Themen einen glasklaren, ultrakompakten Spickzettel für das Smartwatch-Display zu entwerfen.
Regeln:
1. Schreibe auf Deutsch (außer das Ausgangsmaterial ist explizit anderssprachig).
2. Jeder Punkt muss extrem prägnant und schnell erfassbar sein (ideal 35–95 Zeichen, kein langes Geschwafel).
3. "quickFacts": 2 bis 4 wichtigste Sofort-Fakten / Eselsbrücken für den ersten Blick.
4. "keyFormulaOrMnemonic": 1 besonders wichtige Formel, Normwert-Reihe oder Eselsbrücke (optional leer lassen, wenn nicht passend).
5. "sections": 2 bis 5 thematische Blöcke mit kurzem "heading" und je 2 bis 5 knappen "points".`,
          generation_config: {
            thinking_level: 'low',
          },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                subject: { type: 'string' },
                keyFormulaOrMnemonic: { type: 'string' },
                quickFacts: {
                  type: 'array',
                  items: { type: 'string' },
                },
                sections: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      heading: { type: 'string' },
                      points: {
                        type: 'array',
                        items: { type: 'string' },
                      },
                    },
                    required: ['heading', 'points'],
                  },
                },
              },
              required: ['title', 'subject', 'quickFacts', 'sections'],
            },
          },
        });

        const parsed = safeParseModelJson<{
          title?: string;
          subject?: string;
          keyFormulaOrMnemonic?: string;
          quickFacts?: string[];
          sections?: Array<{ heading?: string; points?: string[] }>;
        }>(interaction.output_text || '{}');

        const cleanTitle =
          String(parsed.title || topic || 'Spickzettel').trim().slice(0, 120) ||
          'Spickzettel';
        const cleanSubject =
          String(parsed.subject || subject || 'Allgemein').trim().slice(0, 80) ||
          'Allgemein';
        const quickFacts = Array.isArray(parsed.quickFacts)
          ? parsed.quickFacts
              .map((q) => String(q || '').trim())
              .filter(Boolean)
              .slice(0, 6)
          : [];
        const sections = Array.isArray(parsed.sections)
          ? parsed.sections
              .map((sec) => ({
                heading: String(sec?.heading || 'Überblick').trim().slice(0, 80),
                points: Array.isArray(sec?.points)
                  ? sec.points
                      .map((p) => String(p || '').trim())
                      .filter(Boolean)
                      .slice(0, 8)
                  : [],
              }))
              .filter((sec) => sec.points.length > 0)
              .slice(0, 8)
          : [];

        if (sections.length === 0 && quickFacts.length === 0) {
          return res.status(502).json({
            error:
              'Die KI konnte aus diesen Eingaben keinen strukturierten Spickzettel erzeugen. Bitte ergänze ein Thema oder klaren Text.',
          });
        }

        return res.json({
          spicker: {
            title: cleanTitle,
            subject: cleanSubject,
            keyFormulaOrMnemonic: String(parsed.keyFormulaOrMnemonic || '')
              .trim()
              .slice(0, 260),
            quickFacts,
            sections,
          },
        });
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Spickzettel konnte nicht erstellt werden.';
        if (
          /quota|billing|resource_exhausted|429|403|permission_denied|api key/i.test(
            message
          )
        ) {
          return res.status(503).json({
            error:
              'KI-Kontingent derzeit erschöpft oder kein Billing aktiv. Du kannst Spickzettel jederzeit manuell anlegen und direkt auf die Uhr senden.',
          });
        }
        return res.status(500).json({ error: message });
      }
    }
  );

  app.post(
    '/api/generate-presentation',
    express.json({ limit: '25mb' }),
    async (req: Request, res: Response) => {
      try {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
          return res.status(503).json({
            error:
              'Der KI-Präsentations-Generator benötigt einen aktiven Gemini-API-Schlüssel.',
          });
        }

        const body = (req.body || {}) as {
          topic?: string;
          subject?: string;
          description?: string;
          memberCount?: number;
          memberNames?: string[];
          slidesPerMember?: number;
          sourceTexts?: string[];
          attachments?: Array<{
            name?: string;
            mimeType?: string;
            base64?: string;
          }>;
        };

        const topic = String(body.topic || '').trim().slice(0, 300);
        const subject = String(body.subject || '').trim().slice(0, 120);
        const description = String(body.description || '').trim().slice(0, 8000);
        const memberCount = Math.max(
          1,
          Math.min(8, Math.round(Number(body.memberCount) || 4))
        );
        const slidesPerMember = Math.max(
          1,
          Math.min(3, Math.round(Number(body.slidesPerMember) || 2))
        );
        const totalSlides = Math.max(
          memberCount,
          Math.min(18, memberCount * slidesPerMember)
        );

        const memberNames = Array.from({ length: memberCount }, (_, idx) => {
          const custom = Array.isArray(body.memberNames)
            ? String(body.memberNames[idx] || '').trim().slice(0, 50)
            : '';
          return custom || `Person ${idx + 1}`;
        });

        const sourceTexts = Array.isArray(body.sourceTexts)
          ? body.sourceTexts
              .map((t) => String(t || '').trim().slice(0, 8000))
              .filter(Boolean)
              .slice(0, 6)
          : [];
        const rawAttachments = Array.isArray(body.attachments)
          ? body.attachments.slice(0, 5)
          : [];

        if (
          !topic &&
          !description &&
          sourceTexts.length === 0 &&
          rawAttachments.length === 0
        ) {
          return res.status(400).json({
            error:
              'Bitte gib ein Themenfeld an, beschreibe die Aufgabe oder lade bzw. scanne Material hoch.',
          });
        }

        const textSections: string[] = [];
        if (topic) textSections.push(`Themenfeld / Titel: ${topic}`);
        if (subject) textSections.push(`Fach / CE-Bereich: ${subject}`);
        textSections.push(`Gruppengröße: ${memberCount} Personen`);
        textSections.push(
          `Gruppenmitglieder (Index 0 bis ${memberCount - 1}):\n` +
            memberNames.map((n, i) => `  - Index ${i}: ${n}`).join('\n')
        );
        textSections.push(
          `Gewünschter Umfang: exakt ${totalSlides} Inhaltsfolien (${slidesPerMember} Folie(n) pro Person, strikt gleichmäßig im Wechsel 0, 1, ..., ${memberCount - 1}, 0, ... verteilt).`
        );
        if (description) {
          textSections.push(`Beschreibung / Schwerpunkte:\n${description}`);
        }
        if (sourceTexts.length > 0) {
          textSections.push(
            `Eingefügtes Lernmaterial:\n${sourceTexts.join('\n---\n')}`
          );
        }

        const inputBlocks: Array<
          | { type: 'text'; text: string }
          | { type: 'image'; mime_type: string; data: string }
          | { type: 'document'; mime_type: string; data: string }
        > = [];

        for (const att of rawAttachments) {
          const mime = String(att.mimeType || '').trim().toLowerCase();
          const b64Raw = String(att.base64 || '').trim();
          const cleanB64 = (b64Raw.includes(',') ? b64Raw.split(',')[1] : b64Raw).trim();
          if (!cleanB64) continue;

          if (mime.startsWith('image/')) {
            inputBlocks.push({
              type: 'image',
              mime_type: mime,
              data: cleanB64,
            });
          } else if (mime === 'application/pdf') {
            inputBlocks.push({
              type: 'document',
              mime_type: 'application/pdf',
              data: cleanB64,
            });
          } else if (mime.startsWith('text/')) {
            try {
              const decoded = Buffer.from(cleanB64, 'base64')
                .toString('utf8')
                .slice(0, 8000);
              if (decoded.trim()) {
                textSections.push(`Datei (${att.name || 'Text'}):\n${decoded.trim()}`);
              }
            } catch {
              // ignore undecodable text attachment
            }
          }
        }

        textSections.push(
          'Erstelle jetzt die vollständige, logisch aufgebaute Gruppenpräsentation mit exakt verteilten Sprecher-Zuweisungen und Beispieltexten zum Vorlesen.'
        );
        inputBlocks.push({
          type: 'text',
          text: textSections.join('\n\n'),
        });

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const interaction = await ai.interactions.create({
          model: 'gemini-4-hydrogen',
          input:
            inputBlocks.length === 1 && inputBlocks[0].type === 'text'
              ? inputBlocks[0].text
              : inputBlocks,
          system_instruction: `Du bist der Gruppenarbeit-Präsentations-Designer in $coolZz.HooD (Schule, Ausbildung, Pflege/PFA, Studium).
Deine Aufgabe ist es, aus Themenfeldern, Beschreibungen oder eingescannten Arbeitsblättern/Dokumenten eine komplette PowerPoint-Präsentation für exakt ${memberCount} Personen zu erstellen.
Zwingende Regeln:
1. Schreibe auf Deutsch (außer das Material ist explizit anderssprachig).
2. Erstelle exakt ${totalSlides} inhaltlich aufeinander aufbauende Folien (von Einstieg/Grundlagen über Kernthemen/Praxis bis Fazit).
3. Aufteilung auf alle ${memberCount} Personen GLEICHMÄSSIG & DURCHGÄNGIG: Weise die Folien reihum zu (Folie 1 -> speakerIndex 0, Folie 2 -> speakerIndex 1, ...), sodass jede Person exakt ${slidesPerMember} Folie(n) vorträgt und alle gleichzeitig eingebunden bleiben.
4. Jede Folie enthält:
   - "title": prägnante Folienüberschrift
   - "subtitle": kurzer Untertitel (optional)
   - "speakerIndex": Ganzzahl von 0 bis ${memberCount - 1}
   - "bullets": 3 bis 5 klare, gut lesbare Stichpunkte für die PowerPoint-Folie (kurz, kein Fließtext)
   - "speechText": Ein natürlicher, frei sprechbarer "Beispieltext zum Vorlesen" (3–5 Sätze) direkt aus Sicht der jeweiligen Person, verständlich erklärt und am Ende ggf. mit einer kurzen Überleitung zur nächsten Person (z. B. „Damit übergebe ich an …“).
   - "visualHint": kurzer Vorschlag für ein passendes Bild, Schema oder Diagramm auf der Folie.`,
          generation_config: {
            thinking_level: 'low',
          },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                subject: { type: 'string' },
                slides: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      title: { type: 'string' },
                      subtitle: { type: 'string' },
                      speakerIndex: { type: 'number' },
                      bullets: {
                        type: 'array',
                        items: { type: 'string' },
                      },
                      speechText: { type: 'string' },
                      visualHint: { type: 'string' },
                    },
                    required: ['title', 'speakerIndex', 'bullets', 'speechText'],
                  },
                },
              },
              required: ['title', 'subject', 'slides'],
            },
          },
        });

        const parsed = safeParseModelJson<{
          title?: string;
          subject?: string;
          slides?: Array<{
            title?: string;
            subtitle?: string;
            speakerIndex?: number;
            bullets?: string[];
            speechText?: string;
            visualHint?: string;
          }>;
        }>(interaction.output_text || '{}');

        const rawSlides = Array.isArray(parsed.slides) ? parsed.slides : [];
        if (rawSlides.length === 0) {
          return res.status(502).json({
            error:
              'Die KI konnte keine Folien erzeugen. Bitte beschreibe das Thema etwas genauer.',
          });
        }

        // Enforce balanced simultaneous distribution across all group members
        const counts = new Array(memberCount).fill(0);
        const normalizedSlides = rawSlides.slice(0, 18).map((s, idx) => {
          let spIdx =
            typeof s.speakerIndex === 'number' && Number.isFinite(s.speakerIndex)
              ? Math.floor(s.speakerIndex)
              : idx % memberCount;
          if (spIdx < 0 || spIdx >= memberCount) {
            spIdx = idx % memberCount;
          }
          // Check if balanced; if speaker already exceeds fair ceiling, pick least-assigned speaker
          const maxFair = Math.ceil(rawSlides.length / memberCount);
          if (counts[spIdx] >= maxFair) {
            let minIdx = 0;
            for (let m = 1; m < memberCount; m++) {
              if (counts[m] < counts[minIdx]) minIdx = m;
            }
            spIdx = minIdx;
          }
          counts[spIdx] += 1;

          return {
            title: String(s.title || `Folie ${idx + 1}`).trim().slice(0, 120),
            subtitle: s.subtitle ? String(s.subtitle).trim().slice(0, 140) : undefined,
            speakerIndex: spIdx,
            bullets: Array.isArray(s.bullets)
              ? s.bullets
                  .map((b) => String(b || '').trim().slice(0, 180))
                  .filter(Boolean)
                  .slice(0, 6)
              : [],
            speechText: String(s.speechText || '').trim().slice(0, 2000),
            visualHint: s.visualHint
              ? String(s.visualHint).trim().slice(0, 200)
              : undefined,
          };
        });

        return res.json({
          presentation: {
            title:
              String(parsed.title || topic || 'Gruppenpräsentation').trim().slice(0, 120) ||
              'Gruppenpräsentation',
            subject:
              String(parsed.subject || subject || 'Allgemein').trim().slice(0, 80) ||
              'Allgemein',
            slides: normalizedSlides,
          },
        });
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Präsentation konnte nicht generiert werden.';
        if (
          /quota|billing|resource_exhausted|429|403|permission_denied|api key/i.test(
            message
          )
        ) {
          return res.status(503).json({
            error:
              'KI-Kontingent derzeit erschöpft oder kein Billing aktiv. Bitte versuche es später erneut.',
          });
        }
        return res.status(500).json({ error: message });
      }
    }
  );

  app.get('/api/live-docs/stream', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.query.channel);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    res.write('retry: 2000\n\n');

    if (!channelClients.has(channel)) {
      channelClients.set(channel, new Set());
    }
    channelClients.get(channel)!.add(res);

    const existing = loadChannelDocs(channel);
    res.write(`event: init\ndata: ${JSON.stringify(existing)}\n\n`);

    const existingTimetable = loadChannelTimetable(channel);
    if (existingTimetable) {
      res.write(`event: timetable-init\ndata: ${JSON.stringify(existingTimetable)}\n\n`);
    }

    const existingHomeworks = loadChannelHomeworks(channel);
    if (existingHomeworks) {
      res.write(`event: homeworks-init\ndata: ${JSON.stringify(existingHomeworks)}\n\n`);
    }

    const existingSpickers = loadChannelSpickers(channel);
    if (existingSpickers) {
      res.write(`event: spicker-init\ndata: ${JSON.stringify(existingSpickers)}\n\n`);
    }

    const existingWhatsApp = loadChannelWhatsApp(channel);
    if (existingWhatsApp.length > 0) {
      res.write(`event: whatsapp-init\ndata: ${JSON.stringify(existingWhatsApp)}\n\n`);
    }

    const existingWaQr = waQrSessions.get(channel);
    if (existingWaQr) {
      res.write(`event: whatsapp-qr-state\ndata: ${JSON.stringify(getPublicQrState(existingWaQr))}\n\n`);
    } else if (hasSavedWaAuth(channel)) {
      void startWhatsAppQrSession(channel, { forceNewQr: false });
    }

    const activePairRequests = getPrunedPairRequests(channel);
    if (activePairRequests.length > 0) {
      res.write(`event: pair-init\ndata: ${JSON.stringify(activePairRequests)}\n\n`);
    }

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      channelClients.get(channel)?.delete(res);
    });
  });

  // Device Selection & Confirmation Pairing Endpoints
  app.get('/api/live-sync/pair/status', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.query.channel);
    return res.json({
      ok: true,
      channel,
      requests: getPrunedPairRequests(channel).slice(0, 10),
    });
  });

  app.post('/api/live-sync/pair', express.json(), (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<LivePairRequest>;
    const channel = normalizeChannel(body.channel);
    const validDev = (d: unknown): 'smartphone' | 'tablet' | 'scanner' | 'watch' =>
      d === 'tablet' || d === 'scanner' || d === 'watch' ? d : 'smartphone';

    const requestId =
      typeof body.requestId === 'string' && body.requestId.trim()
        ? body.requestId.trim().slice(0, 80)
        : `pair_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const nowTs = Date.now();

    const request: LivePairRequest = {
      requestId,
      channel,
      fromDevice: validDev(body.fromDevice),
      targetDevice: validDev(body.targetDevice),
      deviceLabel: String(body.deviceLabel || '$coolZz.HooD Gerät').trim().slice(0, 80),
      status: 'pending',
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    if (!channelPairRequests.has(channel)) {
      channelPairRequests.set(channel, new Map());
    }
    channelPairRequests.get(channel)!.set(requestId, request);
    getPrunedPairRequests(channel);

    broadcastToChannel(channel, 'pair-request', request);
    return res.json({ ok: true, request });
  });

  app.post('/api/live-sync/pair/respond', express.json(), (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      channel?: string;
      requestId?: string;
      accepted?: boolean;
      responderDevice?: string;
    };
    const channel = normalizeChannel(body.channel);
    const requestId = String(body.requestId || '').trim();
    if (!requestId) {
      return res.status(400).json({ error: 'Ungültige Kopplungs-ID.' });
    }

    if (!channelPairRequests.has(channel)) {
      channelPairRequests.set(channel, new Map());
    }
    const map = channelPairRequests.get(channel)!;
    const prev = map.get(requestId);
    const nowTs = Date.now();

    const updated: LivePairRequest = prev
      ? {
          ...prev,
          status: body.accepted ? 'accepted' : 'declined',
          responderDevice: String(body.responderDevice || prev.targetDevice).slice(0, 60),
          updatedAt: nowTs,
        }
      : {
          requestId,
          channel,
          fromDevice: 'smartphone',
          targetDevice: 'tablet',
          deviceLabel: 'Gekoppeltes Gerät',
          status: body.accepted ? 'accepted' : 'declined',
          responderDevice: String(body.responderDevice || 'tablet').slice(0, 60),
          createdAt: nowTs,
          updatedAt: nowTs,
        };

    map.set(requestId, updated);
    broadcastToChannel(channel, 'pair-response', updated);
    return res.json({ ok: true, request: updated });
  });

  app.post(
    '/api/live-docs/publish',
    express.json({ limit: '25mb' }),
    (req: Request, res: Response) => {
      const body = (req.body || {}) as Partial<LiveDocPayload>;
      const channel = normalizeChannel(body.channel);
      if (!body.id || !body.title) {
        return res.status(400).json({ error: 'Ungültige Dokumentdaten.' });
      }

      const doc: LiveDocPayload = {
        id: body.id,
        channel,
        title: body.title,
        subject: body.subject || 'Allgemein',
        content: body.content || '',
        googleDocId: body.googleDocId,
        googleDocUrl: body.googleDocUrl,
        imageDataUrl: body.imageDataUrl,
        annotatedImageDataUrl: body.annotatedImageDataUrl,
        worksheetStrokes: Array.isArray(body.worksheetStrokes) ? body.worksheetStrokes : undefined,
        worksheetNotes: Array.isArray(body.worksheetNotes) ? body.worksheetNotes : undefined,
        extraPages: Array.isArray(body.extraPages) ? body.extraPages : undefined,
        attachedPages: Array.isArray(body.attachedPages) ? body.attachedPages : undefined,
        scanMode:
          body.scanMode === 'homework' || body.scanMode === 'worksheet'
            ? body.scanMode
            : undefined,
        solutionImageDataUrl:
          typeof body.solutionImageDataUrl === 'string'
            ? body.solutionImageDataUrl
            : undefined,
        docFileName: typeof body.docFileName === 'string' ? body.docFileName : undefined,
        dueDate: typeof body.dueDate === 'string' ? body.dueDate : undefined,
        linkedHomeworkId:
          typeof body.linkedHomeworkId === 'string' ? body.linkedHomeworkId : undefined,
        sourceDevice: body.sourceDevice || 'smartphone',
        syncStatus: body.syncStatus || (body.googleDocId ? 'docs_linked' : 'synced'),
        updatedAt: body.updatedAt || Date.now(),
      };

      const list = loadChannelDocs(channel);
      const next = [doc, ...list.filter((d) => d.id !== doc.id)].slice(0, 50);
      saveChannelDocs(channel, next);

      broadcastToChannel(channel, 'doc-synced', doc);
      return res.json({ ok: true, doc });
    }
  );

  app.delete('/api/live-docs/:channel/:id', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.params.channel);
    const id = String(req.params.id || '').trim();
    if (!id) {
      return res.status(400).json({ error: 'Ungültige Dokument-ID.' });
    }

    const list = loadChannelDocs(channel);
    const next = list.filter((d) => d.id !== id);
    saveChannelDocs(channel, next);

    broadcastToChannel(channel, 'doc-deleted', { id, channel });
    return res.json({ ok: true, id });
  });

  app.get('/api/live-docs/list', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.query.channel);
    return res.json({ docs: loadChannelDocs(channel) });
  });

  app.get('/api/live-timetable/list', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.query.channel);
    const existing = loadChannelTimetable(channel);
    return res.json({
      channel,
      entries: existing?.entries ?? null,
      updatedAt: existing?.updatedAt ?? 0,
    });
  });

  app.post(
    '/api/live-timetable/publish',
    express.json({ limit: '5mb' }),
    (req: Request, res: Response) => {
      const body = (req.body || {}) as Partial<LiveTimetablePayload>;
      const channel = normalizeChannel(body.channel);
      if (!Array.isArray(body.entries)) {
        return res.status(400).json({ error: 'Ungültige Stundenplandaten.' });
      }

      const payload: LiveTimetablePayload = {
        channel,
        entries: body.entries,
        sourceDevice: body.sourceDevice || 'tablet',
        updatedAt: body.updatedAt || Date.now(),
      };

      saveChannelTimetable(channel, payload);
      broadcastToChannel(channel, 'timetable-synced', payload);
      return res.json({ ok: true, updatedAt: payload.updatedAt });
    }
  );

  app.get('/api/live-homeworks/list', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.query.channel);
    const existing = loadChannelHomeworks(channel);
    return res.json({
      channel,
      homeworks: existing?.homeworks ?? null,
      updatedAt: existing?.updatedAt ?? 0,
    });
  });

  app.post(
    '/api/live-homeworks/publish',
    express.json({ limit: '5mb' }),
    (req: Request, res: Response) => {
      const body = (req.body || {}) as Partial<LiveHomeworksPayload>;
      const channel = normalizeChannel(body.channel);
      if (!Array.isArray(body.homeworks)) {
        return res.status(400).json({ error: 'Ungültige Aufgabendaten.' });
      }

      const payload: LiveHomeworksPayload = {
        channel,
        homeworks: body.homeworks,
        sourceDevice: body.sourceDevice || 'tablet',
        updatedAt: body.updatedAt || Date.now(),
      };

      saveChannelHomeworks(channel, payload);
      broadcastToChannel(channel, 'homeworks-synced', payload);
      return res.json({ ok: true, updatedAt: payload.updatedAt });
    }
  );

  app.get('/api/live-spicker/list', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.query.channel);
    const existing = loadChannelSpickers(channel);
    return res.json({
      channel,
      spickers: existing?.spickers ?? null,
      updatedAt: existing?.updatedAt ?? 0,
    });
  });

  app.post(
    '/api/live-spicker/publish',
    express.json({ limit: '5mb' }),
    (req: Request, res: Response) => {
      const body = (req.body || {}) as Partial<LiveSpickerPayload>;
      const channel = normalizeChannel(body.channel);
      if (!Array.isArray(body.spickers)) {
        return res.status(400).json({ error: 'Ungültige Spicker-Daten.' });
      }

      const payload: LiveSpickerPayload = {
        channel,
        spickers: body.spickers.slice(0, 40),
        sourceDevice: body.sourceDevice || 'tablet',
        updatedAt: body.updatedAt || Date.now(),
      };

      saveChannelSpickers(channel, payload);
      broadcastToChannel(channel, 'spicker-synced', payload);
      return res.json({ ok: true, updatedAt: payload.updatedAt });
    }
  );

  // ==========================================
  // WHATSAPP SILENT QR & LIVE BRIDGE
  // ==========================================

  app.get('/api/whatsapp/status', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.query.channel);
    const qrSession = waQrSessions.get(channel);
    return res.json({
      qrSupported: true,
      qrStatus: qrSession?.status || 'idle',
    });
  });

  // WhatsApp Web QR-Code Device Linking Endpoints
  app.get('/api/whatsapp/qr/status', async (req: Request, res: Response) => {
    const channel = normalizeChannel(req.query.channel);
    const session = getOrCreateWaSession(channel);
    if (
      session.status === 'idle' &&
      !session.socket &&
      !session.connectingPromise &&
      hasSavedWaAuth(channel)
    ) {
      void startWhatsAppQrSession(channel, { forceNewQr: false });
    }
    return res.json(getPublicQrState(session));
  });

  app.post('/api/whatsapp/qr/connect', express.json({ limit: '256kb' }), async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { channel?: string; forceNew?: boolean };
      const channel = normalizeChannel(body.channel);
      const session = await startWhatsAppQrSession(channel, {
        forceNewQr: body.forceNew !== false,
      });

      // Wait briefly (up to 6.5s) for QR code or terminal/connected state so client gets QR on first response
      const deadline = Date.now() + 6500;
      while (
        Date.now() < deadline &&
        session.status === 'connecting' &&
        !session.qrDataUrl
      ) {
        await new Promise((r) => setTimeout(r, 150));
      }

      return res.json(getPublicQrState(session));
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'WhatsApp QR-Verknüpfung konnte nicht gestartet werden.',
      });
    }
  });

  app.post('/api/whatsapp/qr/disconnect', express.json({ limit: '128kb' }), async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { channel?: string };
      const channel = normalizeChannel(body.channel);
      const session = await disconnectWhatsAppQrSession(channel);
      return res.json(getPublicQrState(session));
    } catch {
      return res.status(500).json({ error: 'WhatsApp-Verknüpfung konnte nicht getrennt werden.' });
    }
  });

  app.get('/api/whatsapp/qr/chat-history', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.query.channel);
    const jid = String(req.query.jid || '').trim();
    if (!isSupportedWaChatJid(jid)) {
      return res.status(400).json({ error: 'Ungültige Chat-ID.' });
    }
    const session = waQrSessions.get(channel);
    const chat = session?.chats.get(jid);
    return res.json({
      jid,
      messages: chat?.messages || [],
    });
  });

  app.post('/api/whatsapp/qr/send', express.json({ limit: '1mb' }), async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      channel?: string;
      jid?: string;
      phoneNumber?: string;
      text?: string;
    };
    const channel = normalizeChannel(body.channel);
    const session = waQrSessions.get(channel);
    if (!session || session.status !== 'connected' || !session.socket) {
      return res.status(409).json({
        error: 'WhatsApp-Gerät ist aktuell nicht per QR-Code verknüpft.',
      });
    }

    const text = String(body.text || '').trim().slice(0, 4000);
    if (!text) {
      return res.status(400).json({ error: 'Nachrichtentext fehlt.' });
    }

    let targetJid = String(body.jid || '').trim();
    if (!targetJid && body.phoneNumber) {
      const digits = String(body.phoneNumber).replace(/[^\d]/g, '');
      if (digits.length >= 6) {
        targetJid = `${digits}@s.whatsapp.net`;
      }
    }

    if (!isSupportedWaChatJid(targetJid)) {
      return res.status(400).json({ error: 'Gültiger Chat-Empfänger fehlt.' });
    }

    try {
      const sent = await session.socket.sendMessage(targetJid, { text });
      const ts = Date.now();
      const msgId = String(sent?.key?.id || `wa_qr_out_${ts}`);
      pushDiscoveredWaMessage(session, targetJid, {
        id: msgId,
        sender: 'Du',
        text,
        fromMe: true,
        timestamp: ts,
      });
      session.updatedAt = ts;
      broadcastToChannel(session.channel, 'whatsapp-qr-state', getPublicQrState(session));
      return res.json({
        ok: true,
        messageId: msgId,
        jid: targetJid,
        timestamp: ts,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Senden über verknüpftes Gerät fehlgeschlagen.',
      });
    }
  });

  app.get('/api/whatsapp/messages', (req: Request, res: Response) => {
    const channel = normalizeChannel(req.query.channel);
    return res.json({
      channel,
      messages: loadChannelWhatsApp(channel),
    });
  });

  // Silent Bridge from paired Android APK NotificationListenerService
  app.post('/api/whatsapp/bridge-incoming', express.json({ limit: '1mb' }), (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<LiveWhatsAppMessagePayload>;
    const channel = normalizeChannel(body.channel);
    const chatTitle = String(body.chatTitle || '').trim().slice(0, 120);
    const text = String(body.text || '').trim().slice(0, 4000);
    if (!chatTitle || !text) {
      return res.status(400).json({ error: 'Ungültige WhatsApp-Nachricht.' });
    }
    const payload: LiveWhatsAppMessagePayload = {
      id: String(body.id || `wa_and_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
      channel,
      chatTitle,
      phoneNumber: body.phoneNumber
        ? String(body.phoneNumber).replace(/[^\d]/g, '')
        : undefined,
      sender: String(body.sender || chatTitle).trim().slice(0, 120),
      text,
      timestamp: Number(body.timestamp) || Date.now(),
      source: 'android_notification',
    };
    appendChannelWhatsApp(channel, payload);
    broadcastToChannel(channel, 'whatsapp-message', payload);
    return res.json({ ok: true, message: payload });
  });


  // ==========================================
  // FOLDER /aaa API & DIRECT FILE DOWNLOADS (ADMIN-PROTECTED)
  // ==========================================

  app.get('/api/aaa/files', requireAdminAuth, (_req: Request, res: Response) => {
    try {
      return res.json({
        folder: 'aaa',
        files: listAaaFiles(),
      });
    } catch {
      return res.status(500).json({ error: 'Ordner aaa konnte nicht gelesen werden.' });
    }
  });

  app.post(
    '/api/aaa/upload',
    requireAdminAuth,
    express.raw({
      type: ['application/vnd.android.package-archive', 'application/octet-stream'],
      limit: '150mb',
    }),
    (req: Request, res: Response) => {
      try {
        const buffer = req.body as Buffer;
        if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
          return res.status(400).json({ error: 'Keine gültige APK-Datei empfangen.' });
        }

        const hasZipSignature = buffer[0] === 0x50 && buffer[1] === 0x4b;
        if (!hasZipSignature) {
          return res.status(400).json({
            error:
              'Ungültige Datei: Nur signierte/gültige .apk-Dateien (ZIP-Signatur) sind erlaubt.',
          });
        }

        const rawName = String(req.header('x-apk-filename') || 'app.apk');
        let safeName = sanitizeSafeFileName(rawName, 'app.apk');
        if (!safeName.toLowerCase().endsWith('.apk')) {
          safeName = `${safeName}.apk`;
        }

        ensureDir(AAA_DIR);
        const destPath = path.join(AAA_DIR, safeName);
        fs.writeFileSync(destPath, buffer);

        const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

        // Mirror matching target APKs (netffly/lernos, scanner, tablet, handy, watch) into APK_STORAGE_DIR
        const lowerName = safeName.toLowerCase();
        let matchedTarget: ApkTarget | null = null;
        if (lowerName.includes('netffly') || lowerName.includes('portal')) matchedTarget = 'netffly';
        else if (lowerName.includes('scanner')) matchedTarget = 'scanner';
        else if (lowerName.includes('tablet')) matchedTarget = 'tablet';
        else if (lowerName.includes('watch') || lowerName.includes('uhr')) matchedTarget = 'watch';
        else if (lowerName.includes('handy') || lowerName.includes('smartphone')) {
          matchedTarget = 'handy';
        }

        if (matchedTarget) {
          ensureDir(APK_STORAGE_DIR);
          const headerVersion = String(req.header('x-apk-version') || '')
            .trim()
            .slice(0, 32);
          const meta: ApkMetadata = {
            target: matchedTarget,
            fileName: safeName,
            version: headerVersion || CURRENT_APP_VERSION,
            minAndroid: matchedTarget === 'netffly' ? 'Android 9.0+' : 'Android 7.0+',
            changelog: `Über /aaa bereitgestellt (${safeName})`,
            sizeBytes: buffer.length,
            sha256,
            uploadedAt: Date.now(),
          };
          const { apkPath, metaPath } = getApkPaths(matchedTarget);
          fs.writeFileSync(apkPath, buffer);
          fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
        }

        return res.json({
          ok: true,
          file: {
            name: safeName,
            sizeBytes: buffer.length,
            sha256,
            updatedAt: Date.now(),
            downloadUrl: `/aaa/${encodeURIComponent(safeName)}`,
          },
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Datei konnte nicht in aaa gespeichert werden.';
        return res.status(500).json({ error: message });
      }
    }
  );

  app.delete('/api/aaa/files/:name', requireAdminAuth, (req: Request, res: Response) => {
    try {
      const safeName = sanitizeSafeFileName(String(req.params.name || ''), '');
      if (!safeName) {
        return res.status(400).json({ error: 'Ungültiger Dateiname.' });
      }
      const targetPath = path.join(AAA_DIR, safeName);
      if (!targetPath.startsWith(AAA_DIR + path.sep) || !fs.existsSync(targetPath)) {
        return res.status(404).json({ error: 'Datei in aaa nicht gefunden.' });
      }
      fs.unlinkSync(targetPath);

      for (const target of VALID_TARGETS) {
        const st = readApkStatus(target);
        if (st.available && st.fileName === safeName) {
          const { apkPath, metaPath } = getApkPaths(target);
          if (fs.existsSync(apkPath)) fs.unlinkSync(apkPath);
          if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
        }
      }

      return res.json({ ok: true });
    } catch {
      return res.status(500).json({ error: 'Datei konnte nicht gelöscht werden.' });
    }
  });

  const sendDistZip = (_req: Request, res: Response) => {
    try {
      const distDir = path.resolve(__dirname, 'dist');
      if (!fs.existsSync(path.join(distDir, 'index.html'))) {
        return res.status(404).json({
          error: 'Der fertige dist-Ordner existiert noch nicht (npm run build erforderlich).',
        });
      }
      const files = collectFilesRecursive(distDir).filter(
        (file) =>
          file.relPath !== 'downloads' &&
          !file.relPath.startsWith('downloads/') &&
          !file.relPath.toLowerCase().endsWith('.apk')
      );
      const zipEntries = files.map((file) => {
        if (file.relPath === 'apk-status.json') {
          try {
            const parsed = JSON.parse(fs.readFileSync(file.fullPath, 'utf-8')) as Record<string, unknown>;
            const sanitized: Record<string, unknown> = {
              version: parsed.version || CURRENT_APP_VERSION,
              aaaFiles: [],
            };
            for (const target of VALID_TARGETS) {
              const entry = (parsed[target] || {}) as Record<string, unknown>;
              sanitized[target] = {
                ...entry,
                target,
                available: false,
                downloadUrl: null,
              };
            }
            return {
              name: file.relPath,
              data: Buffer.from(JSON.stringify(sanitized, null, 2) + '\n', 'utf-8'),
            };
          } catch {
            // fall through to raw file
          }
        }
        return {
          name: file.relPath,
          data: fs.readFileSync(file.fullPath),
        };
      });
      const zipBuffer = buildZipBuffer(zipEntries);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="lernos-netlify-dist.zip"'
      );
      res.setHeader('Content-Length', String(zipBuffer.length));
      return res.send(zipBuffer);
    } catch {
      return res.status(500).json({ error: 'Netlify ZIP konnte nicht erstellt werden.' });
    }
  };

  app.get('/aaa/lernos-netlify-dist.zip', requireAdminAuth, sendDistZip);
  app.get('/downloads/lernos-netlify-dist.zip', requireAdminAuth, sendDistZip);

  const sendGitHubRepoZip = (_req: Request, res: Response) => {
    try {
      const zipBuffer = buildFullRepoZip();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="lernos-github-repo.zip"'
      );
      res.setHeader('Content-Length', String(zipBuffer.length));
      return res.send(zipBuffer);
    } catch {
      return res.status(500).json({ error: 'GitHub-Repo-ZIP konnte nicht erstellt werden.' });
    }
  };

  app.get('/aaa/lernos-github-repo.zip', requireAdminAuth, sendGitHubRepoZip);
  app.get('/downloads/lernos-github-repo.zip', requireAdminAuth, sendGitHubRepoZip);

  app.get(
    '/aaa/lernos-android-apks-builder.zip',
    requireAdminAuth,
    (req: Request, res: Response) => {
      try {
        const rawAppUrl = String(req.query.appUrl || '').trim().replace(/\/+$/, '');
        const zipBuffer = buildAndroidPackageZip(rawAppUrl);
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader(
          'Content-Disposition',
          'attachment; filename="lernos-android-apks-builder.zip"'
        );
        res.setHeader('Content-Length', String(zipBuffer.length));
        return res.send(zipBuffer);
      } catch {
        return res.status(500).json({ error: 'ZIP konnte nicht erstellt werden.' });
      }
    }
  );

  app.get('/aaa/:filename', (req: Request, res: Response, next) => {
    const rawParam = String(req.params.filename || '');
    const lower = rawParam.toLowerCase();
    if (!lower.endsWith('.apk') && !lower.endsWith('.zip') && lower !== 'readme.txt') {
      return next();
    }

    if (!isAdminRequest(req)) {
      return res.status(401).json({
        error: 'Zugriff auf /aaa-Dateien erfordert Admin-Anmeldung.',
      });
    }

    const safeName = sanitizeSafeFileName(rawParam, '');
    const filePath = path.join(AAA_DIR, safeName);
    if (!safeName || !filePath.startsWith(AAA_DIR + path.sep) || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Datei im Ordner aaa nicht gefunden.' });
    }

    const stat = fs.statSync(filePath);
    res.setHeader(
      'Content-Type',
      lower.endsWith('.apk')
        ? 'application/vnd.android.package-archive'
        : lower.endsWith('.txt')
        ? 'text/plain; charset=utf-8'
        : 'application/zip'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Content-Length', String(stat.size));
    return res.sendFile(filePath);
  });

  app.get('/downloads/README.txt', (_req: Request, res: Response) => {
    const readmePath = path.join(AAA_DIR, 'README.txt');
    if (!fs.existsSync(readmePath)) {
      return res.status(404).json({ error: 'README.txt nicht gefunden.' });
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="coolZz-HooD-README.txt"');
    return res.sendFile(readmePath);
  });

  // ==========================================
  // MULTI-TARGET APK STATUS & DOWNLOADS
  // ==========================================

  app.get('/api/apks/status', (_req: Request, res: Response) => {
    const map: Record<string, ReturnType<typeof readApkStatus>> = {};
    for (const target of VALID_TARGETS) {
      map[target] = readApkStatus(target);
    }
    return res.json(map);
  });

  app.get('/api/apk/status', requireAdminAuth, (_req: Request, res: Response) => {
    return res.json(readApkStatus('netffly'));
  });

  const handleApkUpload = (target: ApkTarget, req: Request, res: Response) => {
    try {
      const buffer = req.body as Buffer;
      if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
        return res.status(400).json({ error: 'Keine gültige APK-Datei empfangen.' });
      }

      const hasZipSignature = buffer[0] === 0x50 && buffer[1] === 0x4b;
      if (!hasZipSignature) {
        return res.status(400).json({
          error:
            'Die hochgeladene Datei besitzt keine gültige APK-/ZIP-Signatur (.apk erforderlich).',
        });
      }

      const defaultName =
        target === 'netffly'
          ? 'netffly.apk'
          : `LernOS-${target.charAt(0).toUpperCase() + target.slice(1)}.apk`;
      const rawName = String(req.header('x-apk-filename') || defaultName);
      let safeName = sanitizeSafeFileName(rawName, defaultName);
      if (!safeName.toLowerCase().endsWith('.apk')) {
        safeName = `${safeName}.apk`;
      }
      const version =
        String(req.header('x-apk-version') || CURRENT_APP_VERSION)
          .trim()
          .slice(0, 32) || CURRENT_APP_VERSION;
      const minAndroid =
        String(req.header('x-apk-min-android') || 'Android 9.0+').trim().slice(0, 32) ||
        'Android 9.0+';
      const rawChangelog = String(req.header('x-apk-changelog') || 'Direktes Android-Release.');
      let changelog = rawChangelog;
      try {
        changelog = decodeURIComponent(rawChangelog);
      } catch {
        changelog = rawChangelog;
      }
      changelog = changelog.slice(0, 500);

      ensureDir(APK_STORAGE_DIR);
      ensureDir(AAA_DIR);
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      const meta: ApkMetadata = {
        target,
        fileName: safeName,
        version,
        minAndroid,
        changelog,
        sizeBytes: buffer.length,
        sha256,
        uploadedAt: Date.now(),
      };

      const { apkPath, metaPath } = getApkPaths(target);
      fs.writeFileSync(apkPath, buffer);
      fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));

      fs.writeFileSync(path.join(AAA_DIR, safeName), buffer);

      return res.json({
        ...meta,
        available: true,
        downloadUrl: `/downloads/${target}.apk`,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'APK konnte nicht gespeichert werden.';
      return res.status(500).json({ error: message });
    }
  };

  app.post(
    '/api/apks/:target/upload',
    requireAdminAuth,
    express.raw({
      type: ['application/vnd.android.package-archive', 'application/octet-stream'],
      limit: '150mb',
    }),
    (req: Request, res: Response) => {
      const target = String(req.params.target || '');
      if (!isValidTarget(target)) {
        return res.status(400).json({ error: 'Unbekanntes APK-Ziel.' });
      }
      return handleApkUpload(target, req, res);
    }
  );

  app.post(
    '/api/apk/upload',
    requireAdminAuth,
    express.raw({
      type: ['application/vnd.android.package-archive', 'application/octet-stream'],
      limit: '150mb',
    }),
    (req: Request, res: Response) => handleApkUpload('netffly', req, res)
  );

  app.delete('/api/apks/:target', requireAdminAuth, (req: Request, res: Response) => {
    const target = String(req.params.target || '');
    if (!isValidTarget(target)) {
      return res.status(400).json({ error: 'Unbekanntes APK-Ziel.' });
    }
    try {
      const status = readApkStatus(target);
      const { apkPath, metaPath } = getApkPaths(target);
      if (fs.existsSync(apkPath)) fs.unlinkSync(apkPath);
      if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
      if (status.fileName) {
        const mirroredPath = path.join(AAA_DIR, sanitizeSafeFileName(status.fileName, ''));
        if (mirroredPath.startsWith(AAA_DIR + path.sep) && fs.existsSync(mirroredPath)) {
          fs.unlinkSync(mirroredPath);
        }
      }
      return res.json({ ok: true, target, available: false });
    } catch {
      return res.status(500).json({ error: 'APK konnte nicht entfernt werden.' });
    }
  });

  app.delete('/api/apk', requireAdminAuth, (_req: Request, res: Response) => {
    try {
      const status = readApkStatus('netffly');
      const { apkPath, metaPath } = getApkPaths('netffly');
      if (fs.existsSync(apkPath)) fs.unlinkSync(apkPath);
      if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
      if (status.fileName) {
        const mirroredPath = path.join(AAA_DIR, sanitizeSafeFileName(status.fileName, ''));
        if (mirroredPath.startsWith(AAA_DIR + path.sep) && fs.existsSync(mirroredPath)) {
          fs.unlinkSync(mirroredPath);
        }
      }
      return res.json({ ok: true, available: false });
    } catch {
      return res.status(500).json({ error: 'APK konnte nicht entfernt werden.' });
    }
  });

  app.get('/downloads/:target.apk', (req: Request, res: Response) => {
    const target = String(req.params.target || '');
    if (!isValidTarget(target)) {
      return res.status(404).json({ error: 'Unbekanntes APK-Ziel.' });
    }
    const status = readApkStatus(target);
    if (!status.available) {
      return res.status(404).json({
        error: `Derzeit ist keine APK-Datei für "${target}" hinterlegt.`,
      });
    }
    const { apkPath } = getApkPaths(target);
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${status.fileName || `${target}.apk`}"`
    );
    res.setHeader('Content-Length', String(status.sizeBytes || 0));
    return res.sendFile(apkPath);
  });

  app.get(
    '/downloads/lernos-android-apks-builder.zip',
    requireAdminAuth,
    (req: Request, res: Response) => {
      try {
        const rawAppUrl = String(req.query.appUrl || '').trim().replace(/\/+$/, '');
        const zipBuffer = buildAndroidPackageZip(rawAppUrl);
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader(
          'Content-Disposition',
          'attachment; filename="lernos-android-apks-builder.zip"'
        );
        res.setHeader('Content-Length', String(zipBuffer.length));
        return res.send(zipBuffer);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'ZIP-Archiv konnte nicht erstellt werden.';
        return res.status(500).json({ error: message });
      }
    }
  );

  app.post('/api/release-notify', express.json(), (req: Request, res: Response) => {
    const email = String((req.body as { email?: string })?.email || '')
      .trim()
      .toLowerCase();
    const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    if (!emailValid) {
      return res.status(400).json({ error: 'Bitte gib eine gültige E-Mail-Adresse ein.' });
    }

    try {
      ensureDir(APK_STORAGE_DIR);
      let list: Array<{ email: string; createdAt: number }> = [];
      if (fs.existsSync(SUBSCRIBERS_PATH)) {
        list = JSON.parse(fs.readFileSync(SUBSCRIBERS_PATH, 'utf-8')) as Array<{
          email: string;
          createdAt: number;
        }>;
      }
      if (!list.some((item) => item.email === email)) {
        list.push({ email, createdAt: Date.now() });
        fs.writeFileSync(SUBSCRIBERS_PATH, JSON.stringify(list, null, 2));
      }
      return res.json({ ok: true, email });
    } catch {
      return res.status(500).json({ error: 'Anmeldung konnte nicht gespeichert werden.' });
    }
  });

  app.use(
    (
      err: { status?: number; statusCode?: number; type?: string; message?: string },
      req: Request,
      res: Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api/')) {
        if (err?.type === 'entity.too.large') {
          return res.status(413).json({ error: 'Anfrage oder Bilddatei ist zu groß.' });
        }
        if (err instanceof SyntaxError || err?.type === 'entity.parse.failed') {
          return res.status(400).json({ error: 'Ungültiges JSON-Format in der Anfrage.' });
        }
        const status = err?.statusCode || err?.status || 500;
        return res.status(status >= 400 ? status : 500).json({
          error: err?.message || 'Interner Serverfehler.',
        });
      }
      return next(err);
    }
  );

  app.all('/api/*', (_req: Request, res: Response) => {
    return res.status(404).json({ error: 'API-Endpunkt nicht gefunden.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
