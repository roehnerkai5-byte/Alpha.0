import { getApiUrl, isApiReachable, probeActiveApiBase } from './apiBase';
import type { WhatsAppMessage } from '../types/os';

export type WhatsAppQrStatus =
  | 'idle'
  | 'connecting'
  | 'qr'
  | 'connected'
  | 'logged_out'
  | 'error';

export interface WhatsAppQrChatSummary {
  jid: string;
  title: string;
  phoneNumber?: string;
  isGroup: boolean;
  lastMessageAt: number;
  lastMessageText?: string;
  unreadCount: number;
}

export interface WhatsAppQrStateResponse {
  channel: string;
  status: WhatsAppQrStatus;
  qrSupported?: boolean;
  qrDataUrl: string | null;
  linkedUser: {
    id: string;
    name?: string;
    phoneNumber?: string;
  } | null;
  errorMessage: string | null;
  chats: WhatsAppQrChatSummary[];
  hasSavedAuth: boolean;
  updatedAt: number;
}

export interface WhatsAppServerStatus {
  qrSupported?: boolean;
  qrStatus?: WhatsAppQrStatus;
}

export interface IncomingWhatsAppEvent {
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

export function normalizeWhatsAppPhone(raw: string): string {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('0') && digits.length >= 8) {
    return `49${digits.slice(1)}`;
  }
  return digits;
}

export function buildWhatsAppOpenUrl(
  phoneNumber?: string,
  prefillText?: string
): string {
  const cleanPhone = normalizeWhatsAppPhone(phoneNumber || '');
  const text = (prefillText || '').trim();
  if (cleanPhone) {
    return text
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`
      : `https://wa.me/${cleanPhone}`;
  }
  return text
    ? `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`
    : 'https://web.whatsapp.com/';
}

async function readJsonSafely<T>(res: Response): Promise<T | null> {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('application/json')) {
    return null;
  }
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function fetchWhatsAppServerStatus(
  channel?: string
): Promise<WhatsAppServerStatus> {
  if (!isApiReachable()) {
    await probeActiveApiBase();
  }
  if (!isApiReachable()) {
    return { qrSupported: false };
  }
  try {
    const query = channel ? `?channel=${encodeURIComponent(channel)}` : '';
    const res = await fetch(getApiUrl(`/api/whatsapp/status${query}`), {
      cache: 'no-store',
    });
    if (!res.ok) return { qrSupported: false };
    const data = await readJsonSafely<{
      qrSupported?: boolean;
      qrStatus?: WhatsAppQrStatus;
    }>(res);
    if (!data) return { qrSupported: false };
    return {
      qrSupported: data.qrSupported !== false,
      qrStatus: data.qrStatus,
    };
  } catch {
    return { qrSupported: false };
  }
}

export async function fetchWhatsAppQrState(
  channel: string
): Promise<WhatsAppQrStateResponse | null> {
  if (!channel) return null;
  if (!isApiReachable()) {
    await probeActiveApiBase();
    if (!isApiReachable()) return null;
  }
  try {
    const res = await fetch(
      getApiUrl(`/api/whatsapp/qr/status?channel=${encodeURIComponent(channel)}`),
      { cache: 'no-store' }
    );
    if (!res.ok) return null;
    const data = await readJsonSafely<WhatsAppQrStateResponse>(res);
    if (!data || typeof data.status !== 'string') return null;
    return data;
  } catch {
    return null;
  }
}

export async function connectWhatsAppQr(
  channel: string
): Promise<WhatsAppQrStateResponse> {
  if (!isApiReachable()) {
    await probeActiveApiBase();
  }
  if (!isApiReachable()) {
    throw new Error(
      'Kein aktiver Live-Server für WhatsApp-QR verbunden. Bitte prüfe deine Server-URL oder Internetverbindung.'
    );
  }

  let res: Response;
  try {
    res = await fetch(getApiUrl('/api/whatsapp/qr/connect'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel }),
    });
  } catch {
    throw new Error(
      'Live-Server für WhatsApp-QR nicht erreichbar. Bitte Server-URL prüfen.'
    );
  }

  const data = await readJsonSafely<WhatsAppQrStateResponse & { error?: string }>(res);
  if (!data || typeof data.status !== 'string') {
    throw new Error(
      'Dieser Server unterstützt keinen WhatsApp-QR-Code (ungültige Antwort). Bitte verbinde den $coolZz.HooD Express-Server.'
    );
  }
  if (!res.ok) {
    throw new Error(
      data.error ||
        data.errorMessage ||
        'WhatsApp QR-Verbindung konnte nicht gestartet werden.'
    );
  }
  return data;
}

export async function disconnectWhatsAppQr(
  channel: string
): Promise<WhatsAppQrStateResponse | null> {
  const res = await fetch(getApiUrl('/api/whatsapp/qr/disconnect'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channel }),
  });
  if (!res.ok) return null;
  const data = await readJsonSafely<WhatsAppQrStateResponse>(res);
  return data && typeof data.status === 'string' ? data : null;
}

export async function fetchWhatsAppQrChatHistory(
  channel: string,
  jid: string
): Promise<WhatsAppMessage[]> {
  if (!isApiReachable() || !channel || !jid) return [];
  try {
    const res = await fetch(
      getApiUrl(
        `/api/whatsapp/qr/chat-history?channel=${encodeURIComponent(channel)}&jid=${encodeURIComponent(jid)}`
      ),
      { cache: 'no-store' }
    );
    if (!res.ok) return [];
    const data = await readJsonSafely<{
      messages?: Array<{
        id: string;
        sender: string;
        text: string;
        fromMe: boolean;
        timestamp: number;
      }>;
    }>(res);
    if (!data || !Array.isArray(data.messages)) return [];
    return data.messages.map((m) => ({
      id: m.id,
      sender: m.sender,
      text: m.text,
      fromMe: Boolean(m.fromMe),
      timestamp: Number(m.timestamp) || Date.now(),
      source: 'whatsapp_qr',
      deliveryStatus: m.fromMe ? 'sent' : 'received',
    }));
  } catch {
    return [];
  }
}

export async function sendWhatsAppQrMessage(params: {
  channel: string;
  jid?: string;
  phoneNumber?: string;
  text: string;
}): Promise<{ messageId?: string; jid?: string; timestamp?: number }> {
  const res = await fetch(getApiUrl('/api/whatsapp/qr/send'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      channel: params.channel,
      jid: params.jid,
      phoneNumber: params.phoneNumber ? normalizeWhatsAppPhone(params.phoneNumber) : undefined,
      text: params.text,
    }),
  });
  const data = await readJsonSafely<{
    error?: string;
    messageId?: string;
    jid?: string;
    timestamp?: number;
  }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'WhatsApp Nachricht konnte nicht gesendet werden.');
  }
  return {
    messageId: data.messageId,
    jid: data.jid,
    timestamp: data.timestamp,
  };
}

export async function fetchWhatsAppIncoming(
  channel: string
): Promise<IncomingWhatsAppEvent[]> {
  if (!isApiReachable() || !channel) return [];
  try {
    const res = await fetch(
      getApiUrl(`/api/whatsapp/messages?channel=${encodeURIComponent(channel)}`),
      { cache: 'no-store' }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { messages?: IncomingWhatsAppEvent[] };
    return Array.isArray(data.messages) ? data.messages : [];
  } catch {
    return [];
  }
}


function parseWhatsAppDateParts(
  dateStr: string,
  timeStr: string
): number {
  // Handle DD.MM.YY or DD.MM.YYYY or MM/DD/YY
  const dotParts = dateStr.trim().split('.');
  const slashParts = dateStr.trim().split('/');
  let day = 1;
  let month = 0;
  let year = new Date().getFullYear();

  if (dotParts.length === 3) {
    day = parseInt(dotParts[0], 10) || 1;
    month = Math.max(0, (parseInt(dotParts[1], 10) || 1) - 1);
    const yr = parseInt(dotParts[2], 10) || 26;
    year = yr < 100 ? 2000 + yr : yr;
  } else if (slashParts.length === 3) {
    month = Math.max(0, (parseInt(slashParts[0], 10) || 1) - 1);
    day = parseInt(slashParts[1], 10) || 1;
    const yr = parseInt(slashParts[2], 10) || 26;
    year = yr < 100 ? 2000 + yr : yr;
  }

  const timeClean = timeStr.replace(/\s*(AM|PM)\s*/i, '').trim();
  const [hStr, mStr, sStr] = timeClean.split(':');
  let hour = parseInt(hStr || '0', 10) || 0;
  const min = parseInt(mStr || '0', 10) || 0;
  const sec = parseInt(sStr || '0', 10) || 0;

  if (/PM/i.test(timeStr) && hour < 12) hour += 12;
  if (/AM/i.test(timeStr) && hour === 12) hour = 0;

  return new Date(year, month, day, hour, min, sec).getTime() || Date.now();
}

export function parseWhatsAppExportTxt(
  rawText: string,
  myNameHint = ''
): { suggestedTitle: string; messages: WhatsAppMessage[] } {
  const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
  // Matches iOS: "[15.12.26, 14:22:10] Sender: Message"
  // Matches Android: "15.12.26, 14:22 - Sender: Message" or "15.12.2026, 14:22 - Sender: Message"
  const lineRegex =
    /^(?:\[?(\d{1,2}[./]\d{1,2}[./]\d{2,4}),\s*(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)\]?\s*(?:-|\s)\s*)(.+)$/i;

  const parsed: WhatsAppMessage[] = [];
  const senderCounts = new Map<string, number>();
  const normalizedMyName = myNameHint.trim().toLowerCase();

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].replace(/^\u200E|\u200F/g, '');
    const match = rawLine.match(lineRegex);
    if (match) {
      const dateStr = match[1];
      const timeStr = match[2];
      const rest = match[3];
      const colonIdx = rest.indexOf(': ');
      if (colonIdx === -1) {
        // System notice (e.g. encryption notice) — skip
        continue;
      }
      const sender = rest.slice(0, colonIdx).trim();
      const text = rest.slice(colonIdx + 2).trim();
      if (
        !sender ||
        /ende-zu-ende|end-to-end|hat die gruppe|created group/i.test(text)
      ) {
        continue;
      }

      const ts = parseWhatsAppDateParts(dateStr, timeStr);
      senderCounts.set(sender, (senderCounts.get(sender) || 0) + 1);

      const isMe =
        (normalizedMyName && sender.toLowerCase() === normalizedMyName) ||
        sender.toLowerCase() === 'du' ||
        sender.toLowerCase() === 'you' ||
        sender.toLowerCase() === 'ich';

      parsed.push({
        id: `wa_exp_${ts}_${parsed.length}`,
        sender,
        text,
        fromMe: isMe,
        timestamp: ts,
        source: 'export_import',
        deliveryStatus: 'received',
      });
    } else if (parsed.length > 0 && rawLine.trim()) {
      parsed[parsed.length - 1].text += `\n${rawLine.trim()}`;
    }
  }

  // Pick a reasonable suggested chat title (non-self sender if 1:1)
  const otherSenders = Array.from(senderCounts.keys()).filter((s) => {
    const low = s.toLowerCase();
    return low !== normalizedMyName && low !== 'du' && low !== 'you' && low !== 'ich';
  });

  const suggestedTitle =
    otherSenders.length === 1
      ? otherSenders[0]
      : otherSenders.length > 1
      ? `WhatsApp Gruppe (${otherSenders.slice(0, 2).join(', ')})`
      : 'Importierter WhatsApp-Chat';

  return {
    suggestedTitle,
    messages: parsed.slice(-300),
  };
}
