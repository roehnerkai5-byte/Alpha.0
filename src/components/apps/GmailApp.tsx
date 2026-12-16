import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckSquare,
  Download,
  FileText,
  FolderOpen,
  Forward,
  Inbox,
  Loader2,
  LogOut,
  Mail,
  Paperclip,
  PenSquare,
  Presentation,
  RefreshCw,
  Reply,
  ScanLine,
  Search,
  Send,
  SendHorizontal,
  Users,
  X,
} from 'lucide-react';
import type { CloudUser } from '../../lib/firebase';
import {
  downloadGmailAttachment,
  GmailAuthExpiredError,
  GmailInsufficientScopeError,
  listGmailMessages,
  sendGmailMessage,
  type GmailAttachmentMeta,
  type GmailMessageItem,
} from '../../lib/gmailClient';
import { triggerBlobDownload } from '../../lib/docExport';
import { buildGroupPresentationPptxBlob } from '../../lib/pptxExport';
import type {
  GmailAttachmentDraft,
  GmailComposePrefill,
  GroupPresentation,
  OrdnerMappe,
  ScannedDocRecord,
} from '../../types/os';
import { GoogleSignInButton } from '../os/GoogleSignInButton';

interface GmailAppProps {
  googleUser: CloudUser | null;
  googleAccessToken: string | null;
  isSigningIn: boolean;
  authError: string | null;
  isPhoneLayout: boolean;
  scannedDocs: ScannedDocRecord[];
  mappen: OrdnerMappe[];
  groupPresentations: GroupPresentation[];
  composePrefill?: GmailComposePrefill | null;
  onComposePrefillConsumed?: () => void;
  onGoogleLogin: () => Promise<void>;
  onGoogleLogout: () => Promise<void>;
  onGoogleTokenExpired: () => void;
  onClearAuthError: () => void;
  onCreateHomeworkFromEmail?: (draft: {
    title: string;
    subject: string;
    notes: string;
  }) => Promise<void>;
  onOpenGruppenarbeitFromEmail?: (topic: string, description: string) => void;
}

type MailboxTab = 'INBOX' | 'SENT' | 'ALL';

function formatEmailTime(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  if (isToday) {
    return new Intl.DateTimeFormat('de-DE', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  }
  return new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  }).format(date);
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function blobToBase64DataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Anhang konnte nicht gelesen werden.'));
    reader.readAsDataURL(blob);
  });
}

function textToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export const GmailApp: React.FC<GmailAppProps> = ({
  googleUser,
  googleAccessToken,
  isSigningIn,
  authError,
  isPhoneLayout,
  scannedDocs,
  mappen,
  groupPresentations,
  composePrefill,
  onComposePrefillConsumed,
  onGoogleLogin,
  onGoogleLogout,
  onGoogleTokenExpired,
  onClearAuthError,
  onCreateHomeworkFromEmail,
  onOpenGruppenarbeitFromEmail,
}) => {
  const [mailbox, setMailbox] = useState<MailboxTab>('INBOX');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [messages, setMessages] = useState<GmailMessageItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [needsScopeReauth, setNeedsScopeReauth] = useState(false);
  const [downloadingAttId, setDownloadingAttId] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  // Composer state
  const [composerOpen, setComposerOpen] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeThreadId, setComposeThreadId] = useState<string | undefined>(undefined);
  const [composeInReplyTo, setComposeInReplyTo] = useState<string | undefined>(undefined);
  const [composeAttachments, setComposeAttachments] = useState<GmailAttachmentDraft[]>(
    []
  );
  const [showLernOsPicker, setShowLernOsPicker] = useState(false);
  const [attachingBusy, setAttachingBusy] = useState(false);
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const isGmailReady = Boolean(googleUser && googleAccessToken);

  const loadMessages = useCallback(async () => {
    if (!googleAccessToken) return;
    setLoadingList(true);
    setListError(null);
    setNeedsScopeReauth(false);
    try {
      const res = await listGmailMessages({
        accessToken: googleAccessToken,
        label: mailbox,
        query: activeQuery,
        maxResults: 25,
      });
      setMessages(res.messages);
      setSelectedId((prev) => {
        if (prev && res.messages.some((m) => m.id === prev)) return prev;
        return isPhoneLayout ? null : res.messages[0]?.id ?? null;
      });
    } catch (err) {
      if (err instanceof GmailAuthExpiredError) {
        onGoogleTokenExpired();
        setListError(err.message);
      } else if (err instanceof GmailInsufficientScopeError) {
        setNeedsScopeReauth(true);
        setListError(err.message);
      } else {
        setListError(
          err instanceof Error
            ? err.message
            : 'E-Mails konnten nicht geladen werden.'
        );
      }
    } finally {
      setLoadingList(false);
    }
  }, [activeQuery, googleAccessToken, isPhoneLayout, mailbox, onGoogleTokenExpired]);

  useEffect(() => {
    if (isGmailReady) {
      void loadMessages();
    } else {
      setMessages([]);
      setSelectedId(null);
    }
  }, [isGmailReady, loadMessages]);

  // Apply external compose prefill (e.g. from Gruppenarbeit or Scanner)
  useEffect(() => {
    if (!composePrefill) return;
    setComposeTo(composePrefill.to || '');
    setComposeSubject(composePrefill.subject || '');
    setComposeBody(composePrefill.body || '');
    setComposeAttachments(composePrefill.attachments || []);
    setComposeThreadId(undefined);
    setComposeInReplyTo(undefined);
    setSendError(null);
    setConfirmSendOpen(false);
    setComposerOpen(true);
    onComposePrefillConsumed?.();
  }, [composePrefill, onComposePrefillConsumed]);

  const selectedMessage = useMemo(
    () => messages.find((m) => m.id === selectedId) ?? null,
    [messages, selectedId]
  );

  const openBlankComposer = () => {
    setComposeTo('');
    setComposeSubject('');
    setComposeBody('');
    setComposeThreadId(undefined);
    setComposeInReplyTo(undefined);
    setComposeAttachments([]);
    setShowLernOsPicker(false);
    setSendError(null);
    setConfirmSendOpen(false);
    setComposerOpen(true);
  };

  const openReplyComposer = (msg: GmailMessageItem) => {
    const cleanSubj = msg.subject.replace(/^Re:\s*/i, '');
    setComposeTo(msg.fromEmail || msg.from);
    setComposeSubject(`Re: ${cleanSubj}`);
    setComposeBody(
      `\n\n--- Ursprüngliche Nachricht von ${msg.fromName} ---\n${msg.bodyText.slice(0, 1200)}`
    );
    setComposeThreadId(msg.threadId);
    setComposeInReplyTo(msg.messageIdHeader || undefined);
    setComposeAttachments([]);
    setShowLernOsPicker(false);
    setSendError(null);
    setConfirmSendOpen(false);
    setComposerOpen(true);
  };

  const openForwardComposer = (msg: GmailMessageItem) => {
    const cleanSubj = msg.subject.replace(/^Fwd:\s*/i, '');
    setComposeTo('');
    setComposeSubject(`Fwd: ${cleanSubj}`);
    setComposeBody(
      `\n\n--- Weitergeleitete Nachricht ---\nVon: ${msg.from}\nBetreff: ${msg.subject}\n\n${msg.bodyText.slice(0, 2000)}`
    );
    setComposeThreadId(undefined);
    setComposeInReplyTo(undefined);
    setComposeAttachments([]);
    setShowLernOsPicker(false);
    setSendError(null);
    setConfirmSendOpen(false);
    setComposerOpen(true);
  };

  const handleDownloadAttachment = async (
    msgId: string,
    att: GmailAttachmentMeta
  ) => {
    if (!googleAccessToken) return;
    setDownloadingAttId(att.attachmentId);
    try {
      const bytes = await downloadGmailAttachment({
        accessToken: googleAccessToken,
        messageId: msgId,
        attachmentId: att.attachmentId,
      });
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy.buffer], {
        type: att.mimeType || 'application/octet-stream',
      });
      await triggerBlobDownload(blob, att.filename || 'Anhang');
    } catch (err) {
      if (err instanceof GmailAuthExpiredError) {
        onGoogleTokenExpired();
      } else {
        setStatusBanner({
          ok: false,
          text:
            err instanceof Error
              ? err.message
              : 'Anhang konnte nicht heruntergeladen werden.',
        });
      }
    } finally {
      setDownloadingAttId(null);
    }
  };

  const handleAttachLocalFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setAttachingBusy(true);
    setSendError(null);
    try {
      const next: GmailAttachmentDraft[] = [];
      for (const file of Array.from(files)) {
        if (file.size > 12 * 1024 * 1024) {
          throw new Error(`"${file.name}" ist größer als 12 MB.`);
        }
        const dataUrl = await blobToBase64DataUrl(file);
        next.push({
          id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          filename: file.name,
          mimeType: file.type || 'application/octet-stream',
          base64Data: dataUrl,
          sizeBytes: file.size,
        });
      }
      setComposeAttachments((prev) => [...prev, ...next]);
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : 'Datei konnte nicht angehängt werden.'
      );
    } finally {
      setAttachingBusy(false);
    }
  };

  const handleAttachScannedDoc = async (doc: ScannedDocRecord) => {
    setAttachingBusy(true);
    setSendError(null);
    try {
      const imgUrl = doc.annotatedImageDataUrl || doc.imageDataUrl;
      if (imgUrl && imgUrl.startsWith('data:')) {
        const mimeMatch = imgUrl.match(/^data:([^;]+);/);
        const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
        const ext = mime.includes('png') ? 'png' : 'jpg';
        const safeName = (doc.title || 'Arbeitsblatt').replace(/[\\/:*?"<>|]+/g, '_');
        const approxBytes = Math.round((imgUrl.length * 3) / 4);
        setComposeAttachments((prev) => [
          ...prev,
          {
            id: `scan_${doc.id}_${Date.now()}`,
            filename: `${safeName}.${ext}`,
            mimeType: mime,
            base64Data: imgUrl,
            sizeBytes: approxBytes,
          },
        ]);
      } else {
        const txt = `${doc.title}\nFach: ${doc.subject}\n\n${doc.content || ''}`;
        const safeName = (doc.title || 'Arbeitsblatt').replace(/[\\/:*?"<>|]+/g, '_');
        setComposeAttachments((prev) => [
          ...prev,
          {
            id: `scan_${doc.id}_${Date.now()}`,
            filename: `${safeName}.txt`,
            mimeType: 'text/plain',
            base64Data: textToBase64(txt),
            sizeBytes: txt.length,
          },
        ]);
      }
      if (!composeSubject.trim()) {
        setComposeSubject(`Erledigte Aufgabe: ${doc.title} (${doc.subject})`);
      }
      setShowLernOsPicker(false);
    } finally {
      setAttachingBusy(false);
    }
  };

  const handleAttachMappeNote = (mappe: OrdnerMappe, noteIdx: number) => {
    const note = mappe.notes[noteIdx];
    if (!note) return;
    const safeName = (note.title || 'Notiz').replace(/[\\/:*?"<>|]+/g, '_');
    if (note.imageDataUrl && note.imageDataUrl.startsWith('data:')) {
      const mimeMatch = note.imageDataUrl.match(/^data:([^;]+);/);
      const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
      const ext = mime.includes('png') ? 'png' : 'jpg';
      setComposeAttachments((prev) => [
        ...prev,
        {
          id: `note_${note.id}_${Date.now()}`,
          filename: `${safeName}.${ext}`,
          mimeType: mime,
          base64Data: note.imageDataUrl!,
          sizeBytes: Math.round((note.imageDataUrl!.length * 3) / 4),
        },
      ]);
    } else {
      const txt = `${mappe.ce} · ${mappe.subject}\n${note.title}\n\n${note.content}`;
      setComposeAttachments((prev) => [
        ...prev,
        {
          id: `note_${note.id}_${Date.now()}`,
          filename: `${safeName}.txt`,
          mimeType: 'text/plain',
          base64Data: textToBase64(txt),
          sizeBytes: txt.length,
        },
      ]);
    }
    if (!composeSubject.trim()) {
      setComposeSubject(`${mappe.ce} · ${note.title}`);
    }
    setShowLernOsPicker(false);
  };

  const handleAttachGroupPresentation = async (deck: GroupPresentation) => {
    setAttachingBusy(true);
    setSendError(null);
    try {
      const blob = await buildGroupPresentationPptxBlob(deck);
      const dataUrl = await blobToBase64DataUrl(blob);
      const safeName = (deck.title || 'Gruppenarbeit').replace(/[\\/:*?"<>|]+/g, '_');
      setComposeAttachments((prev) => [
        ...prev,
        {
          id: `pptx_${deck.id}_${Date.now()}`,
          filename: `${safeName}.pptx`,
          mimeType:
            'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          base64Data: dataUrl,
          sizeBytes: blob.size,
        },
      ]);
      if (!composeSubject.trim()) {
        setComposeSubject(`Präsentation: ${deck.title}`);
      }
      if (!composeBody.trim()) {
        setComposeBody(
          `Hallo,\n\nanbei unsere Gruppenpräsentation "${deck.title}" (${deck.members.length} Personen, farblich aufgeteilt inkl. Sprechernotizen zum Vorlesen).\n\nViele Grüße`
        );
      }
      setShowLernOsPicker(false);
    } catch (err) {
      setSendError(
        err instanceof Error
          ? err.message
          : 'PowerPoint-Datei konnte nicht erstellt werden.'
      );
    } finally {
      setAttachingBusy(false);
    }
  };

  const handleRequestSend = (e: React.FormEvent) => {
    e.preventDefault();
    setSendError(null);
    if (!composeTo.trim() || !composeTo.includes('@')) {
      setSendError('Bitte gib eine gültige Empfänger-E-Mail-Adresse ein.');
      return;
    }
    if (!composeSubject.trim() && !composeBody.trim() && composeAttachments.length === 0) {
      setSendError('Bitte gib einen Betreff, Text oder mindestens einen Anhang an.');
      return;
    }
    setConfirmSendOpen(true);
  };

  const handleConfirmedSend = async () => {
    if (!googleAccessToken || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await sendGmailMessage({
        accessToken: googleAccessToken,
        to: composeTo.trim(),
        subject: composeSubject.trim() || 'Nachricht von $coolZz.HooD',
        body: composeBody,
        threadId: composeThreadId,
        inReplyTo: composeInReplyTo,
        attachments: composeAttachments,
      });
      setConfirmSendOpen(false);
      setComposerOpen(false);
      setStatusBanner({
        ok: true,
        text: `E-Mail an ${composeTo.trim()} wurde gesendet.`,
      });
      if (mailbox === 'SENT' || mailbox === 'ALL') {
        void loadMessages();
      }
    } catch (err) {
      setConfirmSendOpen(false);
      if (err instanceof GmailAuthExpiredError) {
        onGoogleTokenExpired();
        setSendError(err.message);
      } else if (err instanceof GmailInsufficientScopeError) {
        setNeedsScopeReauth(true);
        setSendError(err.message);
      } else {
        setSendError(
          err instanceof Error ? err.message : 'E-Mail konnte nicht gesendet werden.'
        );
      }
    } finally {
      setSending(false);
    }
  };

  // SIGNED-OUT OR TOKEN-MISSING STATE
  if (!isGmailReady) {
    return (
      <div className="h-full flex items-center justify-center p-5 bg-slate-50/70 dark:bg-slate-950/70 overflow-y-auto">
        <div className="coolzz-enter w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
          <div className="relative h-36 w-full bg-slate-950 overflow-hidden">
            <img
              src="/src/assets/images/feature_gmail_teacher_1797374819815.jpg"
              alt="Lehrer-Mails in $coolZz.HooD empfangen und Aufgaben senden"
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/35 to-transparent flex items-end p-5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/25 border border-rose-400/40 text-rose-300 flex items-center justify-center shrink-0">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Gmail in $coolZz.HooD
                  </h2>
                  <p className="text-xs text-slate-300">
                    Lehrer-Mails lesen & Aufgaben direkt weiterschicken
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="p-6 space-y-5">
          <div className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <p>
              Verbinde dein Google-Konto, um echte E-Mails von Lehrkräften direkt im $coolZz.HooD-Posteingang zu lesen und ausgefüllte Arbeitsblätter, Mappen-Notizen oder Gruppen-PowerPoints zu verschicken.
            </p>
            {googleUser && !googleAccessToken && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 px-3 py-2 text-amber-800 dark:text-amber-200">
                Du bist als <strong>{googleUser.email || googleUser.displayName}</strong> angemeldet. Aus Sicherheitsgründen wird der Gmail-Zugriff nach dem Neuladen einmalig über Google-Login bestätigt.
              </div>
            )}
          </div>

          {authError && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="flex-1">{authError}</div>
              <button
                type="button"
                onClick={onClearAuthError}
                className="text-rose-500 hover:text-rose-700 cursor-pointer"
                aria-label="Fehlermeldung schließen"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="pt-1 flex flex-col gap-2">
            <GoogleSignInButton
              onClick={() => void onGoogleLogin()}
              loading={isSigningIn}
              label={
                googleUser
                  ? 'Gmail-Zugriff jetzt autorisieren'
                  : 'Mit Google für Gmail anmelden'
              }
            />
            {googleUser && (
              <button
                type="button"
                onClick={() => void onGoogleLogout()}
                className="min-h-[38px] text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                Abmelden ({googleUser.email || googleUser.displayName})
              </button>
            )}
          </div>
          </div>
        </div>
      </div>
    );
  }

  // SIGNED-IN GMAIL CLIENT
  return (
    <div className="h-full flex flex-col bg-white dark:bg-slate-900 overflow-hidden">
      {/* Top Toolbar */}
      <div className="px-3 sm:px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-slate-50/70 dark:bg-slate-900/90">
        <div className="flex items-center gap-1.5">
          {(
            [
              { id: 'INBOX', label: 'Posteingang', icon: Inbox },
              { id: 'SENT', label: 'Gesendet', icon: SendHorizontal },
              { id: 'ALL', label: 'Alle', icon: Mail },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = mailbox === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMailbox(tab.id);
                  if (isPhoneLayout) setSelectedId(null);
                }}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setActiveQuery(searchInput.trim());
          }}
          className="flex items-center gap-1.5 flex-1 min-w-[180px] max-w-sm"
        >
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Suchen (Lehrer, Fach, Betreff)…"
              className="w-full h-9 pl-8 pr-7 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setActiveQuery('');
                }}
                aria-label="Suche löschen"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => void loadMessages()}
            disabled={loadingList}
            aria-label="Postfach aktualisieren"
            className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 cursor-pointer shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
          </button>
        </form>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openBlankComposer}
            className="min-h-[38px] px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer shadow-xs"
          >
            <PenSquare className="w-3.5 h-3.5" />
            <span>Schreiben / Aufgabe senden</span>
          </button>

          <button
            type="button"
            onClick={() => void onGoogleLogout()}
            title={`Abmelden (${googleUser?.email || ''})`}
            aria-label="Von Gmail abmelden"
            className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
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
            Schließen
          </button>
        </div>
      )}

      {listError && (
        <div className="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/40 border-b border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{listError}</span>
          </span>
          {needsScopeReauth && (
            <button
              type="button"
              onClick={() => void onGoogleLogin()}
              className="px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold cursor-pointer"
            >
              Gmail-Rechte erteilen
            </button>
          )}
        </div>
      )}

      {/* Main Split Pane */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Email List Pane */}
        <div
          className={`${
            isPhoneLayout
              ? selectedMessage
                ? 'hidden'
                : 'w-full'
              : 'w-[330px] lg:w-[370px] border-r border-slate-200 dark:border-slate-800 shrink-0'
          } h-full overflow-y-auto os-scroll divide-y divide-slate-100 dark:divide-slate-800/80`}
        >
          {loadingList && messages.length === 0 ? (
            <div className="p-8 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-sky-600" />
              <span>Lade E-Mails aus Gmail…</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <Mail className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Keine Nachrichten gefunden
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {activeQuery
                  ? `Keine Treffer für „${activeQuery}“.`
                  : 'Dieser Ordner enthält aktuell keine E-Mails.'}
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const selected = msg.id === selectedId;
              return (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => setSelectedId(msg.id)}
                  className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                    selected
                      ? 'bg-sky-50/90 dark:bg-sky-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <div className="flex items-center gap-2 min-w-0">
                      {msg.isUnread && (
                        <span className="w-2 h-2 rounded-full bg-sky-600 shrink-0" />
                      )}
                      <span
                        className={`text-xs truncate ${
                          msg.isUnread
                            ? 'font-bold text-slate-900 dark:text-white'
                            : 'font-medium text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {mailbox === 'SENT' ? `An: ${msg.to || '—'}` : msg.fromName}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono-tabular text-slate-400 shrink-0">
                      {formatEmailTime(msg.internalDate)}
                    </span>
                  </div>
                  <div
                    className={`text-xs truncate ${
                      msg.isUnread
                        ? 'font-semibold text-slate-900 dark:text-white'
                        : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {msg.subject}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {msg.snippet}
                  </div>
                  {msg.attachments.length > 0 && (
                    <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <Paperclip className="w-3 h-3" />
                      <span>
                        {msg.attachments.length}{' '}
                        {msg.attachments.length === 1 ? 'Anhang' : 'Anhänge'}
                      </span>
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Message Reading Pane */}
        <div
          className={`${
            isPhoneLayout ? (selectedMessage ? 'w-full' : 'hidden') : 'flex-1 min-w-0'
          } h-full overflow-y-auto os-scroll bg-white dark:bg-slate-950/40`}
        >
          {selectedMessage ? (
            <div key={selectedMessage.id} className="coolzz-enter p-4 sm:p-6 max-w-3xl space-y-5">
              {isPhoneLayout && (
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-600 dark:text-sky-400 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Zurück zur Liste</span>
                </button>
              )}

              <div className="space-y-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-white">
                  {selectedMessage.subject}
                </h2>
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white truncate">
                      {selectedMessage.fromName}
                      {selectedMessage.fromEmail && (
                        <span className="font-normal text-slate-500 dark:text-slate-400 ml-1.5">
                          &lt;{selectedMessage.fromEmail}&gt;
                        </span>
                      )}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 mt-0.5 font-mono-tabular">
                      {new Intl.DateTimeFormat('de-DE', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      }).format(new Date(selectedMessage.internalDate))}
                      {selectedMessage.to ? ` · An: ${selectedMessage.to}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openReplyComposer(selectedMessage)}
                      className="min-h-[36px] px-3 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Reply className="w-3.5 h-3.5" />
                      <span>Antworten</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openForwardComposer(selectedMessage)}
                      className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Forward className="w-3.5 h-3.5" />
                      <span>Weiterleiten</span>
                    </button>
                  </div>
                </div>

                {/* LernOS Quick Actions from Teacher Email */}
                {(onCreateHomeworkFromEmail || onOpenGruppenarbeitFromEmail) && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {onCreateHomeworkFromEmail && (
                      <button
                        type="button"
                        onClick={() =>
                          void onCreateHomeworkFromEmail({
                            title: selectedMessage.subject.slice(0, 120),
                            subject: selectedMessage.fromName.slice(0, 60) || 'E-Mail',
                            notes: selectedMessage.bodyText.slice(0, 600),
                          }).then(() =>
                            setStatusBanner({
                              ok: true,
                              text: 'Als Hausaufgabe in $coolZz.HooD übernommen.',
                            })
                          )
                        }
                        className="min-h-[34px] px-3 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <CheckSquare className="w-3.5 h-3.5" />
                        <span>Als Hausaufgabe merken</span>
                      </button>
                    )}
                    {onOpenGruppenarbeitFromEmail && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenGruppenarbeitFromEmail(
                            selectedMessage.subject,
                            selectedMessage.bodyText.slice(0, 2000)
                          )
                        }
                        className="min-h-[34px] px-3 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Users className="w-3.5 h-3.5" />
                        <span>Gruppenarbeit daraus erstellen</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Attachments */}
              {selectedMessage.attachments.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Anhänge ({selectedMessage.attachments.length})
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {selectedMessage.attachments.map((att) => (
                      <button
                        key={att.attachmentId}
                        type="button"
                        disabled={downloadingAttId === att.attachmentId}
                        onClick={() =>
                          void handleDownloadAttachment(selectedMessage.id, att)
                        }
                        className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs text-slate-800 dark:text-slate-100 inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        {downloadingAttId === att.attachmentId ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
                        ) : (
                          <Download className="w-3.5 h-3.5 text-sky-600" />
                        )}
                        <span className="truncate max-w-[200px]">{att.filename}</span>
                        <span className="text-[11px] text-slate-400 font-mono-tabular">
                          {formatBytes(att.size)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Body */}
              <div className="text-sm text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed select-text font-sans">
                {selectedMessage.bodyText || '(Kein Textinhalt)'}
              </div>
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center text-slate-400">
              <Mail className="w-10 h-10 mb-2 opacity-40" />
              <p className="text-xs">
                Wähle links eine E-Mail aus oder klicke auf „Schreiben / Aufgabe senden“.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Composer Modal */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="coolzz-enter w-full max-w-2xl max-h-[92vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-rose-600" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  E-Mail schreiben · Aufgabe an Lehrkraft senden
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                aria-label="Entwurf schließen"
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleRequestSend} className="flex-1 min-h-0 flex flex-col">
              <div className="flex-1 overflow-y-auto os-scroll p-4 sm:p-5 space-y-3.5">
                {sendError && (
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{sendError}</span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    An (Empfänger E-Mail)
                  </label>
                  <input
                    type="email"
                    required
                    value={composeTo}
                    onChange={(e) => setComposeTo(e.target.value)}
                    placeholder="z. B. lehrkraft@schule.de"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Betreff
                  </label>
                  <input
                    type="text"
                    value={composeSubject}
                    onChange={(e) => setComposeSubject(e.target.value)}
                    placeholder="z. B. Erledigte Aufgabe / Präsentation"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Nachricht
                  </label>
                  <textarea
                    rows={6}
                    value={composeBody}
                    onChange={(e) => setComposeBody(e.target.value)}
                    placeholder="Sehr geehrte/r …, anbei sende ich meine erledigte Aufgabe…"
                    className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>

                {/* Attach completed LernOS assignments or local files */}
                <div className="space-y-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void handleAttachLocalFiles(e.target.files);
                        e.currentTarget.value = '';
                      }}
                    />
                    <button
                      type="button"
                      disabled={attachingBusy}
                      onClick={() => setShowLernOsPicker((v) => !v)}
                      className="min-h-[38px] px-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Erledigte $coolZz.HooD-Aufgabe anhängen</span>
                    </button>
                    <button
                      type="button"
                      disabled={attachingBusy}
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Paperclip className="w-3.5 h-3.5" />
                      <span>Datei vom Gerät</span>
                    </button>
                    {attachingBusy && (
                      <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
                    )}
                  </div>

                  {showLernOsPicker && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3 space-y-3 max-h-56 overflow-y-auto os-scroll">
                      {/* Scanned Docs */}
                      <div>
                        <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1.5 flex items-center gap-1.5">
                          <ScanLine className="w-3.5 h-3.5" />
                          <span>Arbeitsblätter ({scannedDocs.length})</span>
                        </div>
                        {scannedDocs.length === 0 ? (
                          <div className="text-xs text-slate-400">Keine Scans vorhanden.</div>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {scannedDocs.slice(0, 8).map((doc) => (
                              <button
                                key={doc.id}
                                type="button"
                                onClick={() => void handleAttachScannedDoc(doc)}
                                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-sky-500 text-xs text-slate-800 dark:text-slate-100 cursor-pointer truncate max-w-[220px]"
                              >
                                {doc.title}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Gruppenarbeit PowerPoints */}
                      <div>
                        <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1.5 flex items-center gap-1.5">
                          <Presentation className="w-3.5 h-3.5" />
                          <span>Gruppenarbeit PowerPoints ({groupPresentations.length})</span>
                        </div>
                        {groupPresentations.length === 0 ? (
                          <div className="text-xs text-slate-400">
                            Noch keine Präsentationen erstellt.
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {groupPresentations.slice(0, 8).map((deck) => (
                              <button
                                key={deck.id}
                                type="button"
                                onClick={() => void handleAttachGroupPresentation(deck)}
                                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-xs text-slate-800 dark:text-slate-100 cursor-pointer truncate max-w-[220px]"
                              >
                                {deck.title}.pptx
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Mein Ordner */}
                      <div>
                        <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1.5 flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5" />
                          <span>Mein Ordner Notizen</span>
                        </div>
                        {mappen.every((m) => m.notes.length === 0) ? (
                          <div className="text-xs text-slate-400">
                            Keine Mappen-Einträge vorhanden.
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {mappen.flatMap((m) =>
                              m.notes.slice(0, 3).map((n, idx) => (
                                <button
                                  key={n.id}
                                  type="button"
                                  onClick={() => handleAttachMappeNote(m, idx)}
                                  className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-emerald-500 text-xs text-slate-800 dark:text-slate-100 cursor-pointer truncate max-w-[220px]"
                                >
                                  {m.ce}: {n.title}
                                </button>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {composeAttachments.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {composeAttachments.map((att) => (
                        <div
                          key={att.id}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs flex items-center gap-2"
                        >
                          <Paperclip className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span className="truncate max-w-[180px] text-slate-800 dark:text-slate-100">
                            {att.filename}
                          </span>
                          <span className="text-[11px] text-slate-400 font-mono-tabular">
                            {formatBytes(att.sizeBytes)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setComposeAttachments((prev) =>
                                prev.filter((item) => item.id !== att.id)
                              )
                            }
                            aria-label={`${att.filename} entfernen`}
                            className="text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 shrink-0 bg-slate-50/60 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => setComposerOpen(false)}
                  className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Prüfen & Senden</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mandatory Send Confirmation Dialog */}
      {confirmSendOpen && (
        <div className="fixed inset-0 z-[60] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-rose-500/12 text-rose-600 flex items-center justify-center shrink-0">
                <Send className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                  E-Mail wirklich absenden?
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Bitte Empfänger, Betreff und Anhänge kurz prüfen.
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 space-y-1.5 text-xs">
              <div>
                <span className="text-slate-500 dark:text-slate-400">Empfänger: </span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {composeTo}
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Betreff: </span>
                <span className="font-medium text-slate-900 dark:text-white">
                  {composeSubject || 'Nachricht von $coolZz.HooD'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Anhänge: </span>
                <span className="text-slate-800 dark:text-slate-200">
                  {composeAttachments.length > 0
                    ? composeAttachments.map((a) => a.filename).join(', ')
                    : 'Keine'}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={sending}
                onClick={() => setConfirmSendOpen(false)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Zurück
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => void handleConfirmedSend()}
                className="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {sending ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Sende…</span>
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" />
                    <span>Jetzt endgültig senden</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
