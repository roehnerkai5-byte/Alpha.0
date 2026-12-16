import type { GmailAttachmentDraft } from '../types/os';

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

export class GmailAuthExpiredError extends Error {
  constructor(message = 'Deine Google-Sitzung ist abgelaufen. Bitte erneut anmelden.') {
    super(message);
    this.name = 'GmailAuthExpiredError';
  }
}

export class GmailInsufficientScopeError extends Error {
  constructor(
    message = 'Gmail-Berechtigungen fehlen noch. Bitte melde dich erneut mit Google an und stimme Gmail Lesen & Senden zu.'
  ) {
    super(message);
    this.name = 'GmailInsufficientScopeError';
  }
}

export interface GmailAttachmentMeta {
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface GmailMessageItem {
  id: string;
  threadId: string;
  labelIds: string[];
  snippet: string;
  internalDate: number;
  subject: string;
  from: string;
  fromName: string;
  fromEmail: string;
  to: string;
  dateHeader: string;
  messageIdHeader: string;
  isUnread: boolean;
  bodyText: string;
  attachments: GmailAttachmentMeta[];
}

export interface GmailListResponse {
  messages: GmailMessageItem[];
  nextPageToken?: string;
}

interface GmailHeader {
  name: string;
  value: string;
}

interface GmailBody {
  attachmentId?: string;
  size?: number;
  data?: string;
}

interface GmailPart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: GmailBody;
  parts?: GmailPart[];
}

interface GmailRawMessage {
  id: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: GmailPart;
}

function decodeBase64UrlUtf8(data: string): string {
  if (!data) return '';
  try {
    const normalized = data.replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLength);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

export function decodeBase64UrlToUint8Array(data: string): Uint8Array {
  const normalized = data.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLength);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodeStringToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function encodeStringToBase64Url(str: string): string {
  return encodeStringToBase64(str)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function encodeRfc2047Subject(text: string): string {
  const clean = text.replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${encodeStringToBase64(clean)}?=`;
}

function htmlToReadablePlainText(html: string): string {
  if (!html) return '';
  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');
      doc.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
      doc.querySelectorAll('br').forEach((el) => el.replaceWith('\n'));
      doc.querySelectorAll('p, div, li, tr, h1, h2, h3, h4').forEach((el) => {
        el.append('\n');
      });
      const text = doc.body?.textContent || '';
      return text.replace(/\n{3,}/g, '\n\n').trim();
    } catch {
      // fallback below
    }
  }
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>|<\/div>|<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function decodeEntities(str: string): string {
  if (!str) return '';
  return str
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

function parseAddressHeader(raw: string): { name: string; email: string } {
  const clean = raw.trim();
  const angleMatch = clean.match(/^"?([^"<]*?)"?\s*<([^>]+)>$/);
  if (angleMatch) {
    return {
      name: angleMatch[1].trim() || angleMatch[2].trim(),
      email: angleMatch[2].trim(),
    };
  }
  return {
    name: clean,
    email: clean,
  };
}

function extractParts(
  part: GmailPart | undefined,
  plainAcc: string[],
  htmlAcc: string[],
  attachments: GmailAttachmentMeta[]
): void {
  if (!part) return;
  const mime = (part.mimeType || '').toLowerCase();
  const filename = (part.filename || '').trim();

  if (filename && part.body?.attachmentId) {
    attachments.push({
      attachmentId: part.body.attachmentId,
      filename,
      mimeType: part.mimeType || 'application/octet-stream',
      size: Number(part.body.size) || 0,
    });
  } else if (mime === 'text/plain' && part.body?.data) {
    const decoded = decodeBase64UrlUtf8(part.body.data);
    if (decoded.trim()) plainAcc.push(decoded);
  } else if (mime === 'text/html' && part.body?.data) {
    const decoded = decodeBase64UrlUtf8(part.body.data);
    if (decoded.trim()) htmlAcc.push(decoded);
  }

  if (Array.isArray(part.parts)) {
    for (const child of part.parts) {
      extractParts(child, plainAcc, htmlAcc, attachments);
    }
  }
}

function parseGmailMessage(raw: GmailRawMessage): GmailMessageItem {
  const headers = raw.payload?.headers || [];
  const getHeader = (name: string) =>
    headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

  const fromRaw = getHeader('From');
  const parsedFrom = parseAddressHeader(fromRaw);
  const plainAcc: string[] = [];
  const htmlAcc: string[] = [];
  const attachments: GmailAttachmentMeta[] = [];

  extractParts(raw.payload, plainAcc, htmlAcc, attachments);

  let bodyText = plainAcc.join('\n\n').trim();
  if (!bodyText && htmlAcc.length > 0) {
    bodyText = htmlToReadablePlainText(htmlAcc.join('\n\n'));
  }
  if (!bodyText && raw.snippet) {
    bodyText = decodeEntities(raw.snippet);
  }

  const labelIds = Array.isArray(raw.labelIds) ? raw.labelIds : [];

  return {
    id: raw.id,
    threadId: raw.threadId || raw.id,
    labelIds,
    snippet: decodeEntities(raw.snippet || ''),
    internalDate: Number(raw.internalDate) || Date.now(),
    subject: getHeader('Subject') || '(Kein Betreff)',
    from: fromRaw,
    fromName: parsedFrom.name || parsedFrom.email || 'Unbekannt',
    fromEmail: parsedFrom.email || '',
    to: getHeader('To'),
    dateHeader: getHeader('Date'),
    messageIdHeader: getHeader('Message-ID'),
    isUnread: labelIds.includes('UNREAD'),
    bodyText,
    attachments,
  };
}

async function gmailFetch<T>(
  path: string,
  accessToken: string,
  init?: RequestInit
): Promise<T> {
  if (!accessToken) {
    throw new GmailAuthExpiredError();
  }

  const res = await fetch(`${GMAIL_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.headers || {}),
    },
  });

  if (res.status === 401) {
    throw new GmailAuthExpiredError();
  }

  const ct = res.headers.get('content-type') || '';
  const raw = await res.text();
  let json: Record<string, unknown> = {};
  if (ct.includes('application/json') && raw) {
    try {
      json = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      // ignore
    }
  }

  if (!res.ok) {
    const errObj = json.error as { message?: string; status?: string } | undefined;
    const msg = errObj?.message || `Gmail API Fehler (${res.status})`;
    if (
      res.status === 403 &&
      /insufficient|permission|scope/i.test(msg)
    ) {
      throw new GmailInsufficientScopeError();
    }
    throw new Error(msg);
  }

  return json as T;
}

export async function listGmailMessages(params: {
  accessToken: string;
  label?: 'INBOX' | 'SENT' | 'ALL';
  query?: string;
  maxResults?: number;
  pageToken?: string;
}): Promise<GmailListResponse> {
  const sp = new URLSearchParams();
  sp.set('maxResults', String(params.maxResults ?? 20));
  if (params.label === 'INBOX') {
    sp.set('labelIds', 'INBOX');
  } else if (params.label === 'SENT') {
    sp.set('labelIds', 'SENT');
  }
  if (params.query?.trim()) {
    sp.set('q', params.query.trim());
  }
  if (params.pageToken) {
    sp.set('pageToken', params.pageToken);
  }

  const listData = await gmailFetch<{
    messages?: Array<{ id: string; threadId: string }>;
    nextPageToken?: string;
  }>(`/messages?${sp.toString()}`, params.accessToken);

  const refs = Array.isArray(listData.messages) ? listData.messages : [];
  if (refs.length === 0) {
    return { messages: [], nextPageToken: listData.nextPageToken };
  }

  // Fetch details in small parallel batches
  const results: GmailMessageItem[] = [];
  const batchSize = 6;
  for (let i = 0; i < refs.length; i += batchSize) {
    const batch = refs.slice(i, i + batchSize);
    const fetched = await Promise.all(
      batch.map((ref) =>
        gmailFetch<GmailRawMessage>(
          `/messages/${encodeURIComponent(ref.id)}?format=full`,
          params.accessToken
        ).then(parseGmailMessage)
      )
    );
    results.push(...fetched);
  }

  results.sort((a, b) => b.internalDate - a.internalDate);
  return {
    messages: results,
    nextPageToken: listData.nextPageToken,
  };
}

export async function downloadGmailAttachment(params: {
  accessToken: string;
  messageId: string;
  attachmentId: string;
}): Promise<Uint8Array> {
  const data = await gmailFetch<{ data?: string }>(
    `/messages/${encodeURIComponent(params.messageId)}/attachments/${encodeURIComponent(
      params.attachmentId
    )}`,
    params.accessToken
  );
  if (!data.data) {
    throw new Error('Anhang enthält keine Daten.');
  }
  return decodeBase64UrlToUint8Array(data.data);
}

function wrapBase64Lines(b64: string, lineLen = 76): string {
  const clean = b64.replace(/\s+/g, '');
  const lines: string[] = [];
  for (let i = 0; i < clean.length; i += lineLen) {
    lines.push(clean.slice(i, i + lineLen));
  }
  return lines.join('\r\n');
}

function stripDataUrlPrefix(b64OrDataUrl: string): string {
  if (b64OrDataUrl.includes(',')) {
    return b64OrDataUrl.split(',')[1] || '';
  }
  return b64OrDataUrl;
}

export async function sendGmailMessage(params: {
  accessToken: string;
  to: string;
  subject: string;
  body: string;
  threadId?: string;
  inReplyTo?: string;
  attachments?: GmailAttachmentDraft[];
}): Promise<{ id: string; threadId: string }> {
  const cleanTo = params.to.replace(/[\r\n]+/g, ' ').trim();
  if (!cleanTo) {
    throw new Error('Bitte gib mindestens eine Empfänger-Adresse an.');
  }

  const headers: string[] = [
    `To: ${cleanTo}`,
    `Subject: ${encodeRfc2047Subject(params.subject || 'Nachricht von $coolZz.HooD')}`,
    'MIME-Version: 1.0',
  ];

  if (params.inReplyTo) {
    headers.push(`In-Reply-To: ${params.inReplyTo.replace(/[\r\n]+/g, '')}`);
    headers.push(`References: ${params.inReplyTo.replace(/[\r\n]+/g, '')}`);
  }

  const attachments = (params.attachments || []).filter((a) => Boolean(a.base64Data));
  let mimePayload = '';

  if (attachments.length === 0) {
    headers.push('Content-Type: text/plain; charset="UTF-8"');
    headers.push('Content-Transfer-Encoding: base64');
    mimePayload = `${headers.join('\r\n')}\r\n\r\n${wrapBase64Lines(
      encodeStringToBase64(params.body || '')
    )}`;
  } else {
    const boundary = `lernos_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);

    const parts: string[] = [];
    parts.push(
      `--${boundary}\r\n` +
        'Content-Type: text/plain; charset="UTF-8"\r\n' +
        'Content-Transfer-Encoding: base64\r\n\r\n' +
        wrapBase64Lines(encodeStringToBase64(params.body || ''))
    );

    for (const att of attachments) {
      const safeName = att.filename.replace(/["\r\n]+/g, '_');
      const cleanB64 = stripDataUrlPrefix(att.base64Data);
      parts.push(
        `--${boundary}\r\n` +
          `Content-Type: ${att.mimeType || 'application/octet-stream'}; name="${safeName}"\r\n` +
          `Content-Disposition: attachment; filename="${safeName}"\r\n` +
          'Content-Transfer-Encoding: base64\r\n\r\n' +
          wrapBase64Lines(cleanB64)
      );
    }

    parts.push(`--${boundary}--`);
    mimePayload = `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`;
  }

  const raw = encodeStringToBase64Url(mimePayload);
  const bodyPayload: Record<string, string> = { raw };
  if (params.threadId) {
    bodyPayload.threadId = params.threadId;
  }

  return gmailFetch<{ id: string; threadId: string }>(
    '/messages/send',
    params.accessToken,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(bodyPayload),
    }
  );
}
