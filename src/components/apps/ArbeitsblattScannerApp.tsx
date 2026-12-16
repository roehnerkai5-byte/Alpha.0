import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Camera,
  Check,
  ClipboardCheck,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  FileText,
  Folder,
  ImageUp,
  Loader2,
  LogOut,
  Paperclip,
  PenTool,
  RefreshCw,
  Save,
  Search,
  Share2,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  UploadCloud,
  WifiOff,
  X,
  ZoomIn,
} from 'lucide-react';
import { useOnlineStatus } from '../../hooks/usePWAInstall';
import {
  buildChromeScannerUrl,
  formatApiError,
  getActiveRemoteBase,
  getApiUrl,
  getCustomApiBase,
  isApiReachable,
  isEmbeddedApkHost,
  normalizeServerUrl,
  REMOTE_LERNOS_URL,
} from '../../lib/apiBase';
import { renderNotebookPageToDataUrl } from '../../lib/collegeblockRenderer';
import {
  buildHomeworkWordDocFileName,
  exportHomeworkSolutionAsWord,
  exportMappeNoteAsWord,
  exportScannedDocBundleAsPdf,
  renderHomeworkDocPreviewDataUrl,
} from '../../lib/docExport';
import {
  createGoogleDocFromScan,
  fetchGoogleDocContent,
  GoogleAuthExpiredError,
  listGoogleDocsFiles,
  updateGoogleDocContent,
} from '../../lib/googleDocs';
import {
  deleteScannedDocInCloud,
  upsertScannedDocToCloud,
} from '../../lib/cloudSync';
import { type CloudUser } from '../../lib/firebase';
import { deleteScannedDoc, saveMappe, saveScannedDoc, setSyncChannelCode } from '../../lib/storage';
import {
  rankCollegeblockPagesForWorksheet,
  renderAnnotatedWorksheetToDataUrl,
} from '../../lib/worksheetRenderer';
import type {
  AttachedCollegeblockPage,
  HomeworkItem,
  LivePairRequest,
  MappeNote,
  Notebook,
  NotebookPage,
  OrdnerMappe,
  ScannedDocRecord,
  Stroke,
  WorksheetExtraPage,
  WorksheetNoteBox,
} from '../../types/os';
import { GoogleSignInButton } from '../os/GoogleSignInButton';
import { PWAInstallButton } from '../os/PWAInstallButton';
import { LernOsLogo } from '../netffly/LernOsLogo';
import { WorksheetDirectEditor } from './WorksheetDirectEditor';

const HERO_IMAGE_PATH = '/src/assets/images/worksheet_scanner_hero_1796931379995.jpg';

export type LiveSyncConnectionState = 'connected' | 'local' | 'reconnecting' | 'offline' | 'unreachable';

interface ArbeitsblattScannerAppProps {
  scannedDocs: ScannedDocRecord[];
  activeDocId: string | null;
  syncChannel: string;
  liveSyncState?: LiveSyncConnectionState;
  googleUser: CloudUser | null;
  googleAccessToken: string | null;
  isSigningIn: boolean;
  authError: string | null;
  isPhoneLayout: boolean;
  dedicatedMobileMode: boolean;
  mappen?: OrdnerMappe[];
  notebooks?: Notebook[];
  notebookPages?: NotebookPage[];
  pairRequests?: LivePairRequest[];
  pairedDeviceLabel?: string | null;
  onSelectDoc: (id: string | null) => void;
  onSyncChannelChange: (next: string) => void;
  onGoogleLogin: () => Promise<void>;
  onGoogleDocsLogin?: () => Promise<void>;
  onGoogleLogout: () => Promise<void>;
  onGoogleTokenExpired: () => void;
  onClearAuthError: () => void;
  onDocsChanged: () => Promise<void>;
  onMappenChanged?: () => Promise<void>;
  onCloudSyncMappe?: (mappe: OrdnerMappe) => Promise<void>;
  onOpenOrdner?: () => void;
  onCreateCalendarEntryFromScan?: (item: HomeworkItem) => Promise<void>;
  onOpenSchulkalender?: () => void;
  onRespondPairRequest?: (req: LivePairRequest, accepted: boolean) => Promise<void>;
  onForceSyncPoll?: () => Promise<void>;
  onRecheckServer?: (customUrl?: string) => Promise<boolean>;
  onFlushPendingDocs?: () => Promise<{ synced: number; remaining: number }>;
  onToggleDedicatedMobileMode: () => void;
}

async function compressImageFile(file: File): Promise<{ dataUrl: string; mimeType: string }> {
  const maxDim = 1800;

  let source: ImageBitmap | HTMLImageElement;
  let origW = 0;
  let origH = 0;
  let objectUrlToRevoke: string | null = null;

  try {
    const bitmap = await createImageBitmap(file);
    source = bitmap;
    origW = bitmap.width;
    origH = bitmap.height;
  } catch {
    objectUrlToRevoke = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Bild konnte nicht dekodiert werden.'));
      el.src = objectUrlToRevoke!;
    });
    source = img;
    origW = img.naturalWidth || img.width;
    origH = img.naturalHeight || img.height;
  }

  let w = origW;
  let h = origH;
  if (w > maxDim || h > maxDim) {
    if (w >= h) {
      h = Math.round((h * maxDim) / w);
      w = maxDim;
    } else {
      w = Math.round((w * maxDim) / h);
      h = maxDim;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    if ('close' in source) source.close();
    if (objectUrlToRevoke) URL.revokeObjectURL(objectUrlToRevoke);
    throw new Error('Bild konnte nicht verarbeitet werden.');
  }

  ctx.drawImage(source, 0, 0, w, h);
  if ('close' in source) source.close();
  if (objectUrlToRevoke) URL.revokeObjectURL(objectUrlToRevoke);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
  canvas.width = 0;
  canvas.height = 0;
  return { dataUrl, mimeType: 'image/jpeg' };
}

export const ArbeitsblattScannerApp: React.FC<ArbeitsblattScannerAppProps> = ({
  scannedDocs,
  activeDocId,
  syncChannel,
  liveSyncState = 'local',
  googleUser,
  googleAccessToken,
  isSigningIn,
  authError,
  isPhoneLayout,
  dedicatedMobileMode,
  mappen = [],
  notebooks = [],
  notebookPages = [],
  pairRequests = [],
  pairedDeviceLabel = null,
  onSelectDoc,
  onSyncChannelChange,
  onGoogleLogin,
  onGoogleDocsLogin,
  onGoogleLogout,
  onGoogleTokenExpired,
  onClearAuthError,
  onDocsChanged,
  onMappenChanged,
  onCloudSyncMappe,
  onOpenOrdner,
  onCreateCalendarEntryFromScan,
  onOpenSchulkalender,
  onRespondPairRequest,
  onForceSyncPoll,
  onRecheckServer,
  onFlushPendingDocs,
  onToggleDedicatedMobileMode,
}) => {
  const isOnline = useOnlineStatus();
  const embeddedApk = isEmbeddedApkHost();
  const safeDocs = Array.isArray(scannedDocs)
    ? scannedDocs.filter((d): d is ScannedDocRecord => Boolean(d && d.id))
    : [];
  const safeMappen = Array.isArray(mappen)
    ? mappen.filter((m): m is OrdnerMappe => Boolean(m && m.id))
    : [];
  const safeNotebooks = Array.isArray(notebooks)
    ? notebooks.filter((nb): nb is Notebook => Boolean(nb && nb.id))
    : [];
  const safeNotebookPages = Array.isArray(notebookPages)
    ? notebookPages.filter((p): p is NotebookPage => Boolean(p && p.id))
    : [];
  const safePairRequests = Array.isArray(pairRequests)
    ? pairRequests.filter((r): r is LivePairRequest => Boolean(r && typeof r === 'object'))
    : [];
  const activeDoc = safeDocs.find((d) => d.id === activeDocId) ?? safeDocs[0] ?? null;

  const [editTitle, setEditTitle] = useState(activeDoc?.title ?? '');
  const [editSubject, setEditSubject] = useState(activeDoc?.subject ?? '');
  const [editContent, setEditContent] = useState(activeDoc?.content ?? '');

  const [scanning, setScanning] = useState(false);
  const [retryingOcr, setRetryingOcr] = useState(false);
  const [flushingQueue, setFlushingQueue] = useState(false);
  const [scanStatusText, setScanStatusText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const [channelInput, setChannelInput] = useState(syncChannel);
  const [syncingDrive, setSyncingDrive] = useState(false);

  // Device selection & confirmation pairing
  const [targetPairDevice, setTargetPairDevice] = useState<'tablet' | 'smartphone' | 'scanner' | 'watch'>(
    () => (dedicatedMobileMode || isPhoneLayout ? 'tablet' : 'scanner')
  );
  const [pairingBusy, setPairingBusy] = useState(false);
  const [syncBoxExpanded, setSyncBoxExpanded] = useState<boolean>(() => !isPhoneLayout);

  // APK server connection check & optional custom published URL
  const [recheckingServer, setRecheckingServer] = useState(false);
  const [showCustomServerUrl, setShowCustomServerUrl] = useState(false);
  const [customServerUrlInput, setCustomServerUrlInput] = useState(
    () => getCustomApiBase() || REMOTE_LERNOS_URL || ''
  );
  const [serverCheckFeedback, setServerCheckFeedback] = useState<string | null>(null);
  const serverUrlInputRef = useRef<HTMLInputElement>(null);

  // Direct staple to Mappe
  const [showStapleModal, setShowStapleModal] = useState(false);
  const [selectedMappeId, setSelectedMappeId] = useState('');
  const [stapleBusy, setStapleBusy] = useState(false);

  // 1:1 Worksheet Editor, Multi-Page & Büroklammer Attachments
  const [activePageIndex, setActivePageIndex] = useState<number>(0);
  const [worksheetViewMode, setWorksheetViewMode] = useState<'edit' | 'preview'>('edit');
  const [phonePanelTab, setPhonePanelTab] = useState<'sheet' | 'docs'>('sheet');
  const [draftStrokes, setDraftStrokes] = useState<Stroke[]>([]);
  const [draftNotes, setDraftNotes] = useState<WorksheetNoteBox[]>([]);
  const [savingAnnotated, setSavingAnnotated] = useState(false);
  const [showPaperclipModal, setShowPaperclipModal] = useState(false);
  const [paperclipSearch, setPaperclipSearch] = useState('');
  const [attachingPageId, setAttachingPageId] = useState<string | null>(null);
  const [previewAttachment, setPreviewAttachment] = useState<AttachedCollegeblockPage | null>(null);

  // Explicit Confirmation Dialog state before mutating/updating Google Docs
  const [confirmGoogleSyncDoc, setConfirmGoogleSyncDoc] = useState<ScannedDocRecord | null>(
    null
  );
  const [mutatingGoogleDoc, setMutatingGoogleDoc] = useState(false);
  const [previewDocImageUrl, setPreviewDocImageUrl] = useState<string | null>(null);

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const hwCameraInputRef = useRef<HTMLInputElement>(null);
  const hwFileInputRef = useRef<HTMLInputElement>(null);
  const appendCameraInputRef = useRef<HTMLInputElement>(null);
  const appendFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setChannelInput(syncChannel);
  }, [syncChannel]);

  useEffect(() => {
    setActivePageIndex(0);
  }, [activeDoc?.id]);

  useEffect(() => {
    if (activeDoc) {
      setEditTitle(activeDoc.title);
      setEditSubject(activeDoc.subject);
      setEditContent(activeDoc.content);
    } else {
      setEditTitle('');
      setEditSubject('');
      setEditContent('');
    }
  }, [activeDoc?.id, activeDoc?.updatedAt]);

  useEffect(() => {
    if (!activeDoc) {
      setDraftStrokes([]);
      setDraftNotes([]);
      return;
    }
    if (activePageIndex === 0) {
      setDraftStrokes(Array.isArray(activeDoc.worksheetStrokes) ? activeDoc.worksheetStrokes : []);
      setDraftNotes(Array.isArray(activeDoc.worksheetNotes) ? activeDoc.worksheetNotes : []);
    } else {
      const ep = Array.isArray(activeDoc.extraPages)
        ? activeDoc.extraPages[activePageIndex - 1]
        : undefined;
      setDraftStrokes(Array.isArray(ep?.worksheetStrokes) ? ep.worksheetStrokes : []);
      setDraftNotes(Array.isArray(ep?.worksheetNotes) ? ep.worksheetNotes : []);
    }
  }, [activeDoc?.id, activeDoc?.updatedAt, activePageIndex]);

  const effectiveChannel = googleUser?.email ? googleUser.email.toLowerCase() : syncChannel;

  const handleShareDoc = async (docItem: { title: string; subject: string; content: string }) => {
    const shareText = `${docItem.title}${docItem.subject ? ` (${docItem.subject})` : ''}\n\n${docItem.content || 'Gescanntes Arbeitsblatt aus $coolZz.HooD'}`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: docItem.title,
          text: shareText,
        });
        setSuccessMsg('Arbeitsblatt geteilt.');
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(shareText);
      setSuccessMsg('Inhalt in die Zwischenablage kopiert.');
    } catch {
      setErrorMsg('Teilen/Kopieren wird auf diesem Gerät nicht unterstützt.');
    }
  };

  const publishLiveToChannel = async (doc: ScannedDocRecord): Promise<boolean> => {
    let ok = false;
    if (googleUser?.uid && googleUser.emailVerified) {
      try {
        await upsertScannedDocToCloud(googleUser.uid, doc);
        ok = true;
      } catch {
        // continue to Express fallback
      }
    }
    if (isApiReachable()) {
      try {
        const res = await fetch(getApiUrl('/api/live-docs/publish'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: doc.id,
            channel: effectiveChannel,
            title: doc.title,
            subject: doc.subject,
            content: doc.content,
            googleDocId: doc.googleDocId,
            googleDocUrl: doc.googleDocUrl,
            imageDataUrl: doc.imageDataUrl,
            annotatedImageDataUrl: doc.annotatedImageDataUrl,
            worksheetStrokes: doc.worksheetStrokes,
            worksheetNotes: doc.worksheetNotes,
            extraPages: doc.extraPages,
            attachedPages: doc.attachedPages,
            scanMode: doc.scanMode,
            solutionImageDataUrl: doc.solutionImageDataUrl,
            docFileName: doc.docFileName,
            dueDate: doc.dueDate,
            linkedHomeworkId: doc.linkedHomeworkId,
            sourceDevice: doc.sourceDevice,
            syncStatus: doc.syncStatus,
            updatedAt: doc.updatedAt,
          }),
        });
        if (res.ok) ok = true;
      } catch {
        // ignore if already synced
      }
    }
    return ok;
  };

  const syncDocToCloudIfSignedIn = async (doc: ScannedDocRecord) => {
    if (!googleUser?.uid || !googleUser.emailVerified) return;
    try {
      await upsertScannedDocToCloud(googleUser.uid, doc);
    } catch (err) {
      console.error('Cloud scan sync error:', err);
    }
  };

  const handleImageFile = async (file: File) => {
    if (
      !file ||
      (!file.type.startsWith('image/') &&
        !/\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(file.name))
    ) {
      setErrorMsg('Bitte wähle eine Bilddatei (JPG, PNG, HEIC, WebP) aus.');
      return;
    }

    setErrorMsg(null);
    setSuccessMsg(null);
    setScanning(true);
    setScanStatusText('Foto wird optimiert und sofort ans Tablet gesendet...');

    const docId = `scan_${Date.now()}`;
    const createdAt = Date.now();
    const baseTitle = file.name
      ? file.name.replace(/\.[^.]+$/, '').slice(0, 120) || 'Foto-Scan'
      : 'Foto-Scan';
    const deviceSource: 'smartphone' | 'tablet' =
      isPhoneLayout || dedicatedMobileMode ? 'smartphone' : 'tablet';

    try {
      const { dataUrl, mimeType } = await compressImageFile(file);

      // Phase 1: Immediately save & mirror photo to Tablet BEFORE OCR completes
      let docRecord: ScannedDocRecord = {
        id: docId,
        title: baseTitle,
        subject: 'Texterkennung läuft…',
        content: 'Foto wurde direkt übertragen. Die KI erkennt gerade den Inhalt…',
        imageDataUrl: dataUrl,
        sourceDevice: deviceSource,
        syncStatus: 'scanning',
        createdAt,
        updatedAt: Date.now(),
      };

      await saveScannedDoc(docRecord);
      await onDocsChanged();
      onSelectDoc(docRecord.id);

      const instantPublished = await publishLiveToChannel(docRecord);
      if (instantPublished) {
        setSuccessMsg('Foto sofort ans Tablet gesendet — KI erkennt Text...');
      }
      void syncDocToCloudIfSignedIn(docRecord);

      // Phase 2: Extract worksheet text via Gemini (when Express backend is available)
      let title = baseTitle;
      let subject = 'Allgemein';
      let content = '';
      let aiErrorMsg: string | null = null;
      let ocrNotice: string | null = null;

      if (isApiReachable()) {
        setScanStatusText('KI wandelt Arbeitsblatt in bearbeitbaren Text um...');
        try {
          const scanRes = await fetch(getApiUrl('/api/scan-worksheet'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageBase64: dataUrl,
              mimeType,
              fileName: file.name,
            }),
          });

          const ct = scanRes.headers.get('content-type') || '';
          const rawText = await scanRes.text();
          let scanJson: {
            title?: string;
            subject?: string;
            content?: string;
            ocrUnavailable?: boolean;
            notice?: string;
            error?: string;
          } = {};
          if (ct.includes('application/json')) {
            try {
              scanJson = JSON.parse(rawText) as typeof scanJson;
            } catch {
              throw new Error('Server-Antwort beim Scannen konnte nicht gelesen werden.');
            }
          } else {
            throw new Error('KI-Texterkennung auf diesem Host nicht aktiv.');
          }

          if (!scanRes.ok) {
            throw new Error(scanJson.error || 'Arbeitsblatt konnte nicht analysiert werden.');
          }

          title = scanJson.title?.trim() || baseTitle;
          subject = scanJson.subject?.trim() || 'Allgemein';
          content = scanJson.content?.trim() || '';
          if (scanJson.ocrUnavailable && scanJson.notice) {
            ocrNotice = scanJson.notice;
          }
        } catch (scanErr) {
          aiErrorMsg = formatApiError(scanErr, embeddedApk);
          content = docRecord.content;
        }
      } else {
        subject = 'Foto-Scan';
        content = '';
        ocrNotice = instantPublished
          ? 'Foto direkt in der Cloud gesichert & gespiegelt — Text kannst du im Editor direkt ergänzen.'
          : 'Foto lokal gespeichert — Text kannst du im Editor ergänzen, als PDF/.DOC exportieren oder teilen.';
      }

      const finalDelivered = instantPublished;
      docRecord = {
        ...docRecord,
        title,
        subject: aiErrorMsg ? 'Foto-Scan' : subject,
        content: aiErrorMsg ? '' : content,
        syncStatus: finalDelivered ? 'synced' : 'local',
        updatedAt: Date.now(),
      };

      await saveScannedDoc(docRecord);
      const publishedPhase2 = await publishLiveToChannel(docRecord);
      const anyLiveDelivered = instantPublished || publishedPhase2;
      if (publishedPhase2 && docRecord.syncStatus === 'local') {
        docRecord = { ...docRecord, syncStatus: 'synced', updatedAt: Date.now() };
        await saveScannedDoc(docRecord);
      }
      await syncDocToCloudIfSignedIn(docRecord);
      await onDocsChanged();
      onSelectDoc(docRecord.id);

      let docsWarning: string | null = null;
      if (!aiErrorMsg && !ocrNotice && googleAccessToken) {
        setScanStatusText('Google Docs-Dokument wird erstellt...');
        try {
          const gDoc = await createGoogleDocFromScan(googleAccessToken, title, content);
          docRecord = {
            ...docRecord,
            googleDocId: gDoc.googleDocId,
            googleDocUrl: gDoc.googleDocUrl,
            syncStatus: 'docs_linked',
            updatedAt: Date.now(),
          };
          await saveScannedDoc(docRecord);
          await publishLiveToChannel(docRecord);
          await syncDocToCloudIfSignedIn(docRecord);
          await onDocsChanged();
        } catch (docsErr) {
          if (docsErr instanceof GoogleAuthExpiredError) {
            onGoogleTokenExpired();
          }
          docsWarning =
            docsErr instanceof Error
              ? docsErr.message
              : 'Google Doc konnte nicht automatisch erstellt werden.';
        }
      }

      if (aiErrorMsg) {
        setErrorMsg(
          anyLiveDelivered
            ? `Foto gesichert & gespiegelt, Texterkennung später erneut möglich: ${aiErrorMsg}`
            : `Foto lokal gespeichert. ${aiErrorMsg}`
        );
      } else if (ocrNotice) {
        setSuccessMsg(ocrNotice);
      } else if (docsWarning) {
        setErrorMsg(
          anyLiveDelivered
            ? `Arbeitsblatt lokal & live gespeichert, aber Google Docs fehlgeschlagen: ${docsWarning}`
            : `Arbeitsblatt lokal gespeichert, Google Docs fehlgeschlagen: ${docsWarning}`
        );
      } else {
        setSuccessMsg(
          docRecord.googleDocId
            ? 'Arbeitsblatt gescannt, als Google Docs erstellt und live auf deinem Tablet.'
            : anyLiveDelivered
            ? 'Foto & Text live an dein Tablet übertragen.'
            : 'Foto & Text lokal auf diesem Gerät gespeichert.'
        );
      }
    } catch (err) {
      setErrorMsg(formatApiError(err, embeddedApk));
    } finally {
      setScanning(false);
      setScanStatusText('');
    }
  };

  const handleHomeworkScanFile = async (file: File) => {
    if (
      !file ||
      (!file.type.startsWith('image/') &&
        !/\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(file.name))
    ) {
      setErrorMsg('Bitte wähle eine Bilddatei (JPG, PNG, HEIC, WebP) der Hausaufgabe aus.');
      return;
    }

    setErrorMsg(null);
    setSuccessMsg(null);
    setScanning(true);
    setScanStatusText('Hausaufgabe wird erfasst & direkt ans Tablet übertragen...');

    const docId = `scan_${Date.now()}`;
    const hwId = `hw_${docId}`;
    const createdAt = Date.now();
    const baseTitle = file.name
      ? file.name.replace(/\.[^.]+$/, '').slice(0, 120) || 'Gescannte Hausaufgabe'
      : 'Gescannte Hausaufgabe';
    const deviceSource: 'smartphone' | 'tablet' =
      isPhoneLayout || dedicatedMobileMode ? 'smartphone' : 'tablet';

    const nowDate = new Date();
    const todayIso = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(nowDate.getDate()).padStart(2, '0')}`;
    const tomorrow = new Date(nowDate.getTime() + 86400000);
    const defaultDueDate = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(tomorrow.getDate()).padStart(2, '0')}`;

    try {
      const { dataUrl, mimeType } = await compressImageFile(file);

      let docRecord: ScannedDocRecord = {
        id: docId,
        title: baseTitle,
        subject: 'Hausaufgaben-KI läuft…',
        content: 'Hausaufgabe wird automatisch bearbeitet und als .DOC + Bild erstellt…',
        imageDataUrl: dataUrl,
        scanMode: 'homework',
        dueDate: defaultDueDate,
        linkedHomeworkId: hwId,
        sourceDevice: deviceSource,
        syncStatus: 'scanning',
        createdAt,
        updatedAt: Date.now(),
      };

      await saveScannedDoc(docRecord);
      await onDocsChanged();
      onSelectDoc(docRecord.id);

      const instantPublished = await publishLiveToChannel(docRecord);
      if (instantPublished) {
        setSuccessMsg('Foto live ans Tablet gesendet — KI erstellt .DOC & Schulkalender-Eintrag...');
      }
      void syncDocToCloudIfSignedIn(docRecord);

      let title = baseTitle;
      let subject = 'Hausaufgabe';
      let ce = '';
      let dueDate = defaultDueDate;
      let summary = '';
      let docBodyText = `Aufgabe: ${baseTitle}\n\nNotizen / Lösung:\n(Manuell ergänzen oder später per KI auswerten)`;
      let ocrNotice: string | null = null;
      let aiErrorMsg: string | null = null;

      if (isApiReachable()) {
        setScanStatusText('KI erstellt komplette Hausaufgaben-Lösung (.DOC & Bild)...');
        try {
          const res = await fetch(getApiUrl('/api/scan-homework'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageBase64: dataUrl,
              mimeType,
              fileName: file.name,
              todayIso,
            }),
          });
          const ct = res.headers.get('content-type') || '';
          const rawText = await res.text();
          let json: {
            title?: string;
            subject?: string;
            ce?: string;
            dueDate?: string;
            summary?: string;
            docBodyText?: string;
            ocrUnavailable?: boolean;
            notice?: string;
            error?: string;
          } = {};
          if (ct.includes('application/json')) {
            json = JSON.parse(rawText) as typeof json;
          } else {
            throw new Error('KI-Hausaufgaben-Dienst auf diesem Host nicht erreichbar.');
          }
          if (!res.ok) {
            throw new Error(json.error || 'Hausaufgabe konnte nicht verarbeitet werden.');
          }
          title = json.title?.trim() || baseTitle;
          subject = json.subject?.trim() || 'Hausaufgabe';
          ce = json.ce?.trim() || '';
          dueDate =
            json.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(json.dueDate.trim())
              ? json.dueDate.trim()
              : defaultDueDate;
          summary = json.summary?.trim() || '';
          if (json.docBodyText?.trim()) {
            docBodyText = json.docBodyText.trim();
          }
          if (json.ocrUnavailable && json.notice) {
            ocrNotice = json.notice;
          }
        } catch (scanErr) {
          aiErrorMsg = formatApiError(scanErr, embeddedApk);
        }
      } else {
        ocrNotice =
          'Hausaufgabe lokal & im Schulkalender gespeichert (ohne Live-Server wird die Vorlage als .DOC & Bild erstellt).';
      }

      const docFileName = buildHomeworkWordDocFileName(title, subject);
      const solutionImageDataUrl = renderHomeworkDocPreviewDataUrl({
        title,
        subject,
        ce: ce || undefined,
        dueDate,
        summary: summary || undefined,
        bodyText: docBodyText,
        createdAt,
      });

      docRecord = {
        ...docRecord,
        title,
        subject,
        content: docBodyText,
        scanMode: 'homework',
        solutionImageDataUrl,
        docFileName,
        dueDate,
        linkedHomeworkId: hwId,
        syncStatus: instantPublished ? 'synced' : 'local',
        updatedAt: Date.now(),
      };

      await saveScannedDoc(docRecord);
      const liveOk = await publishLiveToChannel(docRecord);
      if (liveOk && docRecord.syncStatus === 'local') {
        docRecord = { ...docRecord, syncStatus: 'synced', updatedAt: Date.now() };
        await saveScannedDoc(docRecord);
      }
      await syncDocToCloudIfSignedIn(docRecord);
      await onDocsChanged();
      onSelectDoc(docRecord.id);

      const hwItem: HomeworkItem = {
        id: hwId,
        title,
        subject,
        ce: ce || undefined,
        entryType: 'hausaufgabe',
        dueDate,
        notes: summary || 'Aus Hausaufgaben-Scan als .DOC & Bild erstellt.',
        priority: 'normal',
        completed: false,
        color: '#0284C7',
        linkedDocId: docId,
        docFileName,
        docBodyText: docBodyText.slice(0, 15500),
        createdAt,
        updatedAt: Date.now(),
      };

      if (onCreateCalendarEntryFromScan) {
        await onCreateCalendarEntryFromScan(hwItem);
      }

      if (aiErrorMsg) {
        setErrorMsg(
          `Hausaufgabe im Schulkalender & als Vorlage-Bild gesichert, aber KI-Text pausiert: ${aiErrorMsg}`
        );
      } else if (ocrNotice) {
        setSuccessMsg(`${ocrNotice} · Schulkalender-Eintrag angelegt.`);
      } else {
        setSuccessMsg(
          liveOk || instantPublished
            ? 'Hausaufgabe als .DOC & Bild erstellt, live ans Tablet gesendet & im Schulkalender eingetragen!'
            : 'Hausaufgabe als .DOC & Bild erstellt und im Schulkalender eingetragen.'
        );
      }
    } catch (err) {
      setErrorMsg(formatApiError(err, embeddedApk));
    } finally {
      setScanning(false);
      setScanStatusText('');
    }
  };

  const handleAppendWorksheetPage = async (file: File) => {
    if (!activeDoc) {
      await handleImageFile(file);
      return;
    }
    if (
      !file ||
      (!file.type.startsWith('image/') &&
        !/\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(file.name))
    ) {
      setErrorMsg('Bitte wähle eine Bilddatei (JPG, PNG, HEIC, WebP) aus.');
      return;
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setScanning(true);
    setScanStatusText('Weitere Arbeitsblatt-Seite wird angefügt...');
    try {
      const { dataUrl, mimeType } = await compressImageFile(file);
      const newExtraPage: WorksheetExtraPage = {
        id: `page_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        imageDataUrl: dataUrl,
      };
      const nextExtraPages = [...(activeDoc.extraPages ?? []), newExtraPage];
      let updatedDoc: ScannedDocRecord = {
        ...activeDoc,
        extraPages: nextExtraPages,
        updatedAt: Date.now(),
      };

      await saveScannedDoc(updatedDoc);
      await onDocsChanged();
      setActivePageIndex(nextExtraPages.length);
      setWorksheetViewMode('edit');
      const liveOk = await publishLiveToChannel(updatedDoc);

      if (isApiReachable()) {
        setScanStatusText('Text der neuen Seite wird zusätzlich erkannt...');
        try {
          const scanRes = await fetch(getApiUrl('/api/scan-worksheet'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageBase64: dataUrl,
              mimeType,
              fileName: `${activeDoc.title}_Seite_${nextExtraPages.length + 1}`,
            }),
          });
          const ct = scanRes.headers.get('content-type') || '';
          if (scanRes.ok && ct.includes('application/json')) {
            const scanJson = (await scanRes.json()) as {
              content?: string;
              ocrUnavailable?: boolean;
            };
            const extraText = scanJson.content?.trim();
            if (extraText && !scanJson.ocrUnavailable) {
              const combinedContent = editContent.trim()
                ? `${editContent.trim()}\n\n--- Seite ${nextExtraPages.length + 1} ---\n${extraText}`
                : extraText;
              setEditContent(combinedContent);
              updatedDoc = {
                ...updatedDoc,
                content: combinedContent,
                updatedAt: Date.now(),
              };
              await saveScannedDoc(updatedDoc);
              await publishLiveToChannel(updatedDoc);
              await onDocsChanged();
            }
          }
        } catch {
          // Image page was already saved & mirrored cleanly
        }
      }

      setSuccessMsg(
        liveOk
          ? `Seite ${nextExtraPages.length + 1} angefügt und live an das Tablet gesendet.`
          : `Seite ${nextExtraPages.length + 1} lokal angefügt.`
      );
    } catch (err) {
      setErrorMsg(formatApiError(err, embeddedApk));
    } finally {
      setScanning(false);
      setScanStatusText('');
    }
  };

  const handleRemoveExtraPage = async (extraIdx: number) => {
    if (!activeDoc || !activeDoc.extraPages) return;
    const nextExtra = activeDoc.extraPages.filter((_, i) => i !== extraIdx);
    const updated: ScannedDocRecord = {
      ...activeDoc,
      extraPages: nextExtra.length > 0 ? nextExtra : undefined,
      updatedAt: Date.now(),
    };
    await saveScannedDoc(updated);
    await publishLiveToChannel(updated);
    await syncDocToCloudIfSignedIn(updated);
    await onDocsChanged();
    setActivePageIndex((prev) => (prev > nextExtra.length ? nextExtra.length : prev));
    setSuccessMsg('Zusatzseite entfernt.');
  };

  const handleSaveAnnotatedWorksheet = async (
    nextStrokes: Stroke[],
    nextNotes: WorksheetNoteBox[]
  ) => {
    if (!activeDoc) return;
    const baseImage =
      activePageIndex === 0
        ? activeDoc.imageDataUrl
        : activeDoc.extraPages?.[activePageIndex - 1]?.imageDataUrl;
    if (!baseImage) return;

    setSavingAnnotated(true);
    setErrorMsg(null);
    try {
      const renderedUrl = await renderAnnotatedWorksheetToDataUrl(
        baseImage,
        nextStrokes,
        nextNotes
      );

      let updated: ScannedDocRecord;
      if (activePageIndex === 0) {
        updated = {
          ...activeDoc,
          title: editTitle.trim() || activeDoc.title,
          subject: editSubject.trim() || activeDoc.subject,
          content: editContent,
          worksheetStrokes: nextStrokes,
          worksheetNotes: nextNotes,
          annotatedImageDataUrl: renderedUrl,
          syncStatus: activeDoc.googleDocId ? 'docs_linked' : 'synced',
          updatedAt: Date.now(),
        };
      } else {
        const extraIdx = activePageIndex - 1;
        const nextExtra = (activeDoc.extraPages ?? []).map((ep, idx) =>
          idx === extraIdx
            ? {
                ...ep,
                worksheetStrokes: nextStrokes,
                worksheetNotes: nextNotes,
                annotatedImageDataUrl: renderedUrl,
              }
            : ep
        );
        updated = {
          ...activeDoc,
          title: editTitle.trim() || activeDoc.title,
          subject: editSubject.trim() || activeDoc.subject,
          content: editContent,
          extraPages: nextExtra,
          syncStatus: activeDoc.googleDocId ? 'docs_linked' : 'synced',
          updatedAt: Date.now(),
        };
      }

      await saveScannedDoc(updated);
      const liveOk = await publishLiveToChannel(updated);
      if (!liveOk && !updated.googleDocId) {
        await saveScannedDoc({ ...updated, syncStatus: 'local' });
      }
      await syncDocToCloudIfSignedIn(updated);
      await onDocsChanged();
      setSuccessMsg(
        liveOk
          ? '1:1 Arbeitsblatt gespeichert & live ans Tablet übertragen.'
          : '1:1 Arbeitsblatt lokal auf diesem Gerät gespeichert.'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '1:1 Arbeitsblatt konnte nicht gespeichert werden.'
      );
    } finally {
      setSavingAnnotated(false);
    }
  };

  const handleToggleAttachCollegeblockPage = async (
    notebook: Notebook,
    page: NotebookPage
  ) => {
    if (!activeDoc) return;
    const currentAttached = activeDoc.attachedPages ?? [];
    const exists = currentAttached.some((a) => a.pageId === page.id);

    setAttachingPageId(page.id);
    setErrorMsg(null);
    try {
      let nextAttached: AttachedCollegeblockPage[];
      if (exists) {
        nextAttached = currentAttached.filter((a) => a.pageId !== page.id);
      } else {
        let thumb = page.thumbnailDataUrl;
        if (!thumb) {
          thumb =
            renderNotebookPageToDataUrl(page, {
              mimeType: 'image/jpeg',
              quality: 0.84,
              scale: 0.72,
            }) || undefined;
        }
        const entry: AttachedCollegeblockPage = {
          id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          notebookId: notebook.id,
          notebookName: notebook.name,
          pageId: page.id,
          pageNumber: page.pageNumber,
          title: page.title || `Seite ${page.pageNumber}`,
          dateLabel: page.dateLabel || '',
          thumbnailDataUrl: thumb,
          attachedAt: Date.now(),
        };
        nextAttached = [...currentAttached, entry];
      }

      const updated: ScannedDocRecord = {
        ...activeDoc,
        attachedPages: nextAttached.length > 0 ? nextAttached : undefined,
        updatedAt: Date.now(),
      };
      await saveScannedDoc(updated);
      const liveOk = await publishLiveToChannel(updated);
      await syncDocToCloudIfSignedIn(updated);
      await onDocsChanged();

      setSuccessMsg(
        exists
          ? `Blatt „${page.title || `Seite ${page.pageNumber}`}“ vom Arbeitsblatt gelöst.`
          : liveOk
          ? `Collegeblock-Blatt (${notebook.name} · S. ${page.pageNumber}) mit Büroklammer angeheftet & live synchronisiert.`
          : `Collegeblock-Blatt (${notebook.name} · S. ${page.pageNumber}) mit Büroklammer angeheftet.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Blatt konnte nicht angeheftet werden.'
      );
    } finally {
      setAttachingPageId(null);
    }
  };

  const handleSaveLocalEdits = async () => {
    if (!activeDoc) return;
    setErrorMsg(null);
    try {
      const nextTitle = editTitle.trim() || activeDoc.title;
      const nextSubject = editSubject.trim() || activeDoc.subject;
      const updatedSolutionImage =
        activeDoc.scanMode === 'homework'
          ? renderHomeworkDocPreviewDataUrl({
              title: nextTitle,
              subject: nextSubject,
              dueDate: activeDoc.dueDate,
              bodyText: editContent,
              createdAt: activeDoc.createdAt,
            }) || activeDoc.solutionImageDataUrl
          : activeDoc.solutionImageDataUrl;
      const updated: ScannedDocRecord = {
        ...activeDoc,
        title: nextTitle,
        subject: nextSubject,
        content: editContent,
        solutionImageDataUrl: updatedSolutionImage,
        syncStatus: activeDoc.googleDocId ? 'docs_linked' : 'synced',
        updatedAt: Date.now(),
      };
      await saveScannedDoc(updated);
      const liveOk = await publishLiveToChannel(updated);
      if (!liveOk && !updated.googleDocId) {
        await saveScannedDoc({ ...updated, syncStatus: 'local' });
      }
      await syncDocToCloudIfSignedIn(updated);
      await onDocsChanged();
      setSuccessMsg(
        liveOk
          ? 'Änderungen lokal gespeichert und live gespiegelt.'
          : isApiReachable() || Boolean(getCustomApiBase()) || Boolean(googleUser?.emailVerified)
          ? 'Änderungen lokal auf diesem Gerät gespeichert (Live-Server nicht erreichbar).'
          : 'Änderungen lokal auf diesem Gerät gespeichert.'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Änderungen konnten nicht gespeichert werden.'
      );
    }
  };

  const handleConfirmPushToGoogleDocs = async () => {
    if (!confirmGoogleSyncDoc || !googleAccessToken) return;
    setMutatingGoogleDoc(true);
    setErrorMsg(null);
    try {
      const updatedDoc: ScannedDocRecord = {
        ...confirmGoogleSyncDoc,
        title: editTitle.trim() || confirmGoogleSyncDoc.title,
        subject: editSubject.trim() || confirmGoogleSyncDoc.subject,
        content: editContent,
        updatedAt: Date.now(),
      };

      if (updatedDoc.googleDocId) {
        await updateGoogleDocContent(
          googleAccessToken,
          updatedDoc.googleDocId,
          updatedDoc.content
        );
      } else {
        const created = await createGoogleDocFromScan(
          googleAccessToken,
          updatedDoc.title,
          updatedDoc.content
        );
        updatedDoc.googleDocId = created.googleDocId;
        updatedDoc.googleDocUrl = created.googleDocUrl;
        updatedDoc.syncStatus = 'docs_linked';
      }

      await saveScannedDoc(updatedDoc);
      await publishLiveToChannel(updatedDoc);
      await syncDocToCloudIfSignedIn(updatedDoc);
      await onDocsChanged();
      setConfirmGoogleSyncDoc(null);
      setSuccessMsg('Änderungen in deinem Google Docs-Dokument gespeichert.');
    } catch (err) {
      if (err instanceof GoogleAuthExpiredError) {
        onGoogleTokenExpired();
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Google Docs konnte nicht aktualisiert werden.'
      );
      setConfirmGoogleSyncDoc(null);
    } finally {
      setMutatingGoogleDoc(false);
    }
  };

  const handlePullFromGoogleDocs = async () => {
    if (!activeDoc?.googleDocId || !googleAccessToken) return;
    setSyncingDrive(true);
    setErrorMsg(null);
    try {
      const remote = await fetchGoogleDocContent(googleAccessToken, activeDoc.googleDocId);
      const updated: ScannedDocRecord = {
        ...activeDoc,
        title: remote.title || activeDoc.title,
        content: remote.content,
        updatedAt: Date.now(),
      };
      await saveScannedDoc(updated);
      await onDocsChanged();
      setEditTitle(updated.title);
      setEditContent(updated.content);
      setSuccessMsg('Aktueller Stand aus Google Docs übernommen.');
    } catch (err) {
      if (err instanceof GoogleAuthExpiredError) {
        onGoogleTokenExpired();
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Google Docs konnte nicht abgerufen werden.'
      );
    } finally {
      setSyncingDrive(false);
    }
  };

  const handleSyncDriveDocsList = async () => {
    if (!googleAccessToken) return;
    setSyncingDrive(true);
    setErrorMsg(null);
    try {
      const files = await listGoogleDocsFiles(googleAccessToken);
      for (const f of files.slice(0, 6)) {
        const exists = safeDocs.some((d) => d.googleDocId === f.id);
        if (!exists) {
          const remote = await fetchGoogleDocContent(googleAccessToken, f.id);
          const imported: ScannedDocRecord = {
            id: `gdoc_${f.id}`,
            title: remote.title || f.name,
            subject: 'Google Docs',
            content: remote.content,
            googleDocId: f.id,
            googleDocUrl:
              f.webViewLink || `https://docs.google.com/document/d/${f.id}/edit`,
            sourceDevice: 'tablet',
            syncStatus: 'docs_linked',
            createdAt: Date.now(),
            updatedAt: f.modifiedTime ? new Date(f.modifiedTime).getTime() : Date.now(),
          };
          await saveScannedDoc(imported);
        }
      }
      await onDocsChanged();
      setSuccessMsg('Google Docs-Dokumente aktualisiert.');
    } catch (err) {
      if (err instanceof GoogleAuthExpiredError) {
        onGoogleTokenExpired();
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Google Drive Abruf fehlgeschlagen.'
      );
    } finally {
      setSyncingDrive(false);
    }
  };

  const handleDeleteDoc = async (id: string) => {
    await deleteScannedDoc(id);
    if (isApiReachable()) {
      try {
        await fetch(
          getApiUrl(
            `/api/live-docs/${encodeURIComponent(effectiveChannel)}/${encodeURIComponent(id)}`
          ),
          { method: 'DELETE' }
        );
      } catch {
        // best effort delete broadcast
      }
    }
    if (googleUser?.uid && googleUser.emailVerified) {
      try {
        await deleteScannedDocInCloud(googleUser.uid, id);
      } catch (err) {
        console.error('Cloud doc delete error:', err);
      }
    }
    if (activeDoc?.id === id) {
      onSelectDoc(null);
    }
    await onDocsChanged();
  };

  const currentDeviceRole: 'smartphone' | 'tablet' | 'scanner' = dedicatedMobileMode
    ? 'scanner'
    : isPhoneLayout
    ? 'smartphone'
    : 'tablet';

  const currentDeviceLabel =
    currentDeviceRole === 'scanner'
      ? '$coolZz.HooD Scanner'
      : currentDeviceRole === 'smartphone'
      ? '$coolZz.HooD Handy'
      : '$coolZz.HooD Tablet';

  const openServerUrlPanel = () => {
    setSyncBoxExpanded(true);
    setShowCustomServerUrl(true);
    setCustomServerUrlInput((prev: string) => prev.trim() || getCustomApiBase() || REMOTE_LERNOS_URL || '');
    window.setTimeout(() => serverUrlInputRef.current?.focus(), 60);
  };

  const handleRequestPair = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!isApiReachable()) {
      if (googleUser?.emailVerified) {
        setSuccessMsg(
          `Über Firebase Cloud (${googleUser.email}) sind alle deine Geräte bereits automatisch gekoppelt.`
        );
        return;
      }
      openServerUrlPanel();
      setErrorMsg(
        'Noch kein Live-Server erreichbar. Prüfe die Server-URL im Feld „Live-Server URL“ und tippe auf „OK“ bzw. „Speichern & testen“.'
      );
      return;
    }
    setPairingBusy(true);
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
          fromDevice: currentDeviceRole,
          targetDevice: targetPairDevice,
          deviceLabel: currentDeviceLabel,
        }),
      });
      if (!res.ok) {
        throw new Error('Kopplungsanfrage konnte nicht gesendet werden.');
      }

      setSuccessMsg(
        `Kopplungsanfrage an ${
          targetPairDevice === 'tablet'
            ? 'Tablet'
            : targetPairDevice === 'scanner'
            ? 'Scanner'
            : targetPairDevice === 'watch'
            ? 'Watch'
            : 'Handy'
        } gesendet — dort bestätigen.`
      );
      if (onForceSyncPoll) {
        void onForceSyncPoll();
      }
    } catch (err) {
      setErrorMsg(formatApiError(err, embeddedApk));
    } finally {
      setPairingBusy(false);
    }
  };

  const handleRetryOcr = async () => {
    if (!activeDoc?.imageDataUrl) return;
    if (!isApiReachable()) {
      setErrorMsg(
        'Automatische KI-Texterkennung benötigt einen verbundenen $coolZz.HooD-Server. Du kannst das Foto direkt bearbeiten, exportieren oder teilen.'
      );
      return;
    }
    setRetryingOcr(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(getApiUrl('/api/scan-worksheet'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: activeDoc.imageDataUrl,
          mimeType: 'image/jpeg',
          fileName: activeDoc.title,
        }),
      });
      const ct = res.headers.get('content-type') || '';
      const rawText = await res.text();
      let scanJson: {
        title?: string;
        subject?: string;
        content?: string;
        ocrUnavailable?: boolean;
        notice?: string;
        error?: string;
      } = {};
      if (ct.includes('application/json')) {
        try {
          scanJson = JSON.parse(rawText) as typeof scanJson;
        } catch {
          throw new Error('Server-Antwort beim Scannen ungültig.');
        }
      } else {
        throw new Error('KI-Texterkennung auf diesem Host nicht verfügbar.');
      }
      if (!res.ok) {
        throw new Error(scanJson.error || 'Texterkennung fehlgeschlagen.');
      }
      if (scanJson.ocrUnavailable && scanJson.notice) {
        setSuccessMsg(scanJson.notice);
        return;
      }
      const updated: ScannedDocRecord = {
        ...activeDoc,
        title: scanJson.title?.trim() || activeDoc.title,
        subject: scanJson.subject?.trim() || activeDoc.subject,
        content: scanJson.content?.trim() || activeDoc.content,
        syncStatus: activeDoc.googleDocId ? 'docs_linked' : 'synced',
        updatedAt: Date.now(),
      };
      await saveScannedDoc(updated);
      const liveOk = await publishLiveToChannel(updated);
      await syncDocToCloudIfSignedIn(updated);
      await onDocsChanged();
      setEditTitle(updated.title);
      setEditSubject(updated.subject);
      setEditContent(updated.content);
      setSuccessMsg(
        liveOk
          ? 'Texterkennung erfolgreich abgeschlossen und live gespiegelt.'
          : 'Texterkennung abgeschlossen und lokal gespeichert.'
      );
    } catch (err) {
      setErrorMsg(formatApiError(err, embeddedApk));
    } finally {
      setRetryingOcr(false);
    }
  };

  const handleStapleToMappe = async (mappeId: string) => {
    if (!activeDoc) return;
    const target = safeMappen.find((m) => m.id === mappeId);
    if (!target) return;
    setStapleBusy(true);
    setErrorMsg(null);
    try {
      const extraImages = (Array.isArray(activeDoc.extraPages) ? activeDoc.extraPages : [])
        .map((ep) => ep?.annotatedImageDataUrl || ep?.imageDataUrl)
        .filter((u): u is string => Boolean(u));
      const note: MappeNote = {
        id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        title: editTitle.trim() || activeDoc.title,
        content: editContent.trim() || `Fach: ${editSubject.trim() || activeDoc.subject}`,
        imageDataUrl: activeDoc.annotatedImageDataUrl || activeDoc.imageDataUrl,
        extraPageImages: extraImages.length > 0 ? extraImages : undefined,
        attachedPages: Array.isArray(activeDoc.attachedPages) ? activeDoc.attachedPages : undefined,
        attachmentType: 'scan',
        createdAt: Date.now(),
      };
      const updatedMappe: OrdnerMappe = {
        ...target,
        notes: [note, ...(Array.isArray(target.notes) ? target.notes : [])],
        updatedAt: Date.now(),
      };
      await saveMappe(updatedMappe);
      if (onCloudSyncMappe) void onCloudSyncMappe(updatedMappe);
      if (onMappenChanged) await onMappenChanged();
      setShowStapleModal(false);
      setSuccessMsg(`In „${target.ce} - ${target.teacher}“ abgeheftet.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Konnte nicht in die Mappe geheftet werden.'
      );
    } finally {
      setStapleBusy(false);
    }
  };

  const pendingQueueDocs = safeDocs.filter(
    (d) => d.syncStatus === 'pending' || d.syncStatus === 'local'
  );

  const handleFlushQueue = async () => {
    if (!onFlushPendingDocs || pendingQueueDocs.length === 0) return;
    setFlushingQueue(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const result = await onFlushPendingDocs();
      if (result.synced > 0 && result.remaining === 0) {
        setSuccessMsg(`${result.synced} vorgemerkte(r) Scan(s) erfolgreich synchronisiert.`);
      } else if (result.synced > 0) {
        setSuccessMsg(
          `${result.synced} Scan(s) übertragen, ${result.remaining} noch in der Warteschlange.`
        );
      } else {
        setErrorMsg(
          formatApiError(new TypeError('Failed to fetch'), embeddedApk)
        );
      }
    } finally {
      setFlushingQueue(false);
    }
  };

  const activePendingRequest = safePairRequests.find(
    (r) => r.status === 'pending' && r.fromDevice === currentDeviceRole
  );
  const incomingPairForMe = safePairRequests.find(
    (r) => r.status === 'pending' && r.fromDevice !== currentDeviceRole
  );

  const chromeScannerHref = buildChromeScannerUrl(effectiveChannel);

  const handleRecheckServer = async (overrideUrl?: string) => {
    setRecheckingServer(true);
    setServerCheckFeedback(null);
    setErrorMsg(null);
    try {
      let nextOverride = overrideUrl;
      if (overrideUrl !== undefined) {
        const trimmed = overrideUrl.trim();
        if (!trimmed) {
          if (onRecheckServer) {
            await onRecheckServer('');
          }
          setCustomServerUrlInput('');
          setSuccessMsg('Server-URL zurückgesetzt. App ist lokal bereit.');
          setShowCustomServerUrl(false);
          return;
        }
        const normalized = normalizeServerUrl(trimmed);
        if (!normalized) {
          setServerCheckFeedback(
            'Bitte eine gültige Web-Adresse eingeben (z. B. https://deine-lernos-url.de).'
          );
          return;
        }
        nextOverride = normalized;
        setCustomServerUrlInput(normalized);
      }

      const ok = onRecheckServer ? await onRecheckServer(nextOverride) : false;
      if (ok) {
        setCustomServerUrlInput(getCustomApiBase() || '');
        const remote = getActiveRemoteBase();
        setSuccessMsg(
          remote
            ? `Live-Server verbunden: ${remote}`
            : googleUser?.email
            ? `Firebase Cloud aktiv: ${googleUser.email}`
            : 'Live-Verbindung aktiv.'
        );
        setShowCustomServerUrl(false);
      } else if (getCustomApiBase()) {
        const msg =
          'Dieser Host antwortet nicht auf /api/health (kein Live-Server aktiv). Scannen, PDF/DOC-Export und Google-Login funktionieren trotzdem normal.';
        setServerCheckFeedback(msg);
        if (!showCustomServerUrl) {
          setErrorMsg(msg);
        }
      } else if (overrideUrl === undefined) {
        setSuccessMsg(
          'Lokal bereit — Scannen, PDF/DOC-Export und Teilen funktionieren direkt auf diesem Gerät.'
        );
      } else {
        setServerCheckFeedback(
          'Keine Live-Server-URL eingetragen — alle Scans werden zuverlässig lokal gespeichert.'
        );
      }
    } finally {
      setRecheckingServer(false);
    }
  };

  const liveStatusShort =
    liveSyncState === 'connected'
      ? googleUser?.email
        ? 'Cloud aktiv'
        : 'Live verbunden'
      : liveSyncState === 'local'
      ? 'Lokal bereit'
      : liveSyncState === 'reconnecting'
      ? 'Verbinde…'
      : liveSyncState === 'unreachable'
      ? 'Server nicht erreichbar'
      : 'Offline';

  const liveDotClass =
    liveSyncState === 'connected'
      ? 'bg-emerald-500'
      : liveSyncState === 'local'
      ? 'bg-sky-500'
      : liveSyncState === 'reconnecting'
      ? 'bg-amber-500'
      : 'bg-rose-500';

  const rankedCollegeblockPages = rankCollegeblockPagesForWorksheet(
    editTitle || activeDoc?.title || '',
    editSubject || activeDoc?.subject || '',
    safeNotebooks,
    safeNotebookPages
  );

  const activeExtraPages = Array.isArray(activeDoc?.extraPages) ? activeDoc.extraPages : [];
  const activeAttachedPages = Array.isArray(activeDoc?.attachedPages)
    ? activeDoc.attachedPages
    : [];
  const totalWorksheetPages = activeDoc
    ? (activeDoc.imageDataUrl ? 1 : 0) + activeExtraPages.length
    : 0;
  const currentWorksheetBaseImage =
    activeDoc && activePageIndex === 0
      ? activeDoc.imageDataUrl
      : activeExtraPages[activePageIndex - 1]?.imageDataUrl;
  const currentWorksheetDisplayImage =
    activeDoc && activePageIndex === 0
      ? activeDoc.annotatedImageDataUrl || activeDoc.imageDataUrl
      : activeExtraPages[activePageIndex - 1]?.annotatedImageDataUrl ||
        activeExtraPages[activePageIndex - 1]?.imageDataUrl;

  // ========================================================
  // DEDICATED PHONE SCANNER APP MODE (PWA / ?mode=scanner)
  // ========================================================
  if (dedicatedMobileMode) {
    return (
      <div className="flex flex-col h-full bg-slate-50 dark:bg-[#07080c] text-slate-900 dark:text-slate-100 overflow-hidden">
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImageFile(f);
            e.target.value = '';
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImageFile(f);
            e.target.value = '';
          }}
        />
        <input
          ref={hwCameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleHomeworkScanFile(f);
            e.target.value = '';
          }}
        />
        <input
          ref={hwFileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleHomeworkScanFile(f);
            e.target.value = '';
          }}
        />

        {/* Compact Top Header (non-truncating Sync-Code + Brand Photo Logo) */}
        <div className="px-4 py-3 bg-white dark:bg-[#0b0d14] border-b border-slate-200 dark:border-cyan-400/20 flex items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <LernOsLogo size={32} />
            <div className="min-w-0 flex-1">
              <h1 className="text-base font-semibold text-slate-900 dark:text-white leading-tight truncate">
                $coolZz.HooD Scanner
              </h1>
              <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5 leading-snug">
                <span className={`w-2 h-2 rounded-full shrink-0 ${liveDotClass}`} />
                <span>{liveStatusShort}</span>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <span className="font-mono-tabular font-medium text-slate-700 dark:text-cyan-300">
                  {effectiveChannel}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {(onForceSyncPoll || onRecheckServer) && (
              <button
                type="button"
                onClick={() =>
                  void (onRecheckServer ? handleRecheckServer() : onForceSyncPoll?.())
                }
                title="Verbindung prüfen & sofort abgleichen"
                className="min-h-[40px] w-10 rounded-xl bg-slate-100 dark:bg-slate-800/90 flex items-center justify-center cursor-pointer"
              >
                <RefreshCw
                  className={`w-4 h-4 text-slate-700 dark:text-cyan-300 ${
                    recheckingServer ? 'animate-spin' : ''
                  }`}
                />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleDedicatedMobileMode}
              className="min-h-[40px] px-3 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              Zu $coolZz.HooD
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto os-scroll p-4 space-y-4">
          {/* High-craft Hero Visual */}
          <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            {!heroImgFailed ? (
              <img
                src={HERO_IMAGE_PATH}
                alt="Arbeitsblatt scannen und direkt auf dem Tablet als Dokument bearbeiten"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="w-full h-44 object-cover block"
              />
            ) : (
              <div className="w-full h-36 bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400">
                <Camera className="w-8 h-8" />
              </div>
            )}
            <div className="p-4">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                Foto machen · Sofort auf Tablet & Docs
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                Fotografiere dein Arbeitsblatt ab. Es wird automatisch als bearbeitbares
                Docs-Dokument erstellt und live an dein Tablet übertragen.
              </p>
            </div>
          </div>

          {/* Firebase Cloud Account & Sync Card */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {googleUser ? (
                <div className="flex items-center justify-between w-full gap-2">
                  <div className="text-xs text-slate-700 dark:text-slate-300 truncate">
                    {googleAccessToken ? 'Google & Cloud:' : 'Firebase Cloud:'}{' '}
                    <strong>{googleUser.email}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={onGoogleLogout}
                    className="min-h-[36px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Abmelden</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                  <span className="text-xs text-slate-600 dark:text-slate-400">
                    Cloud-Sync & Google Docs:
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <GoogleSignInButton onClick={onGoogleLogin} loading={isSigningIn} />
                    {(embeddedApk || !isApiReachable() || Boolean(getCustomApiBase())) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!showCustomServerUrl) {
                            openServerUrlPanel();
                          } else {
                            setShowCustomServerUrl(false);
                          }
                        }}
                        className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <span>
                          {showCustomServerUrl
                            ? 'Schließen'
                            : getCustomApiBase()
                            ? 'Server-URL'
                            : 'Live-Server verbinden'}
                        </span>
                      </button>
                    )}
                    {embeddedApk && chromeScannerHref && (
                      <a
                        href={chromeScannerHref}
                        target="_blank"
                        rel="noreferrer"
                        className="min-h-[40px] px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-1.5"
                      >
                        <span>Web-App öffnen</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>

            {(embeddedApk || !isApiReachable() || Boolean(getCustomApiBase())) &&
              (showCustomServerUrl || liveSyncState === 'unreachable') && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                <div className="font-medium text-slate-800 dark:text-slate-100">
                  Live-Server / Web-App URL
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  Scannen, Bearbeiten, PDF/DOC-Export und Teilen funktionieren direkt auf deinem
                  Gerät. Mit einer verbundenen $coolZz.HooD-Server-URL überträgst du Fotos zusätzlich live
                  ans Tablet.
                </p>
                <div className="space-y-1.5">
                  <input
                    ref={serverUrlInputRef}
                    type="url"
                    value={customServerUrlInput}
                    onChange={(e) => setCustomServerUrlInput(e.target.value)}
                    placeholder="https://ais-pre-rvkt4ioj76inbxuhuil6ck-560842682919.europe-west2.run.app"
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono-tabular"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={recheckingServer}
                      onClick={() => void handleRecheckServer(customServerUrlInput)}
                      className="h-9 px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {recheckingServer ? 'Prüfe…' : 'Speichern & testen'}
                    </button>
                    {getCustomApiBase() && (
                      <button
                        type="button"
                        disabled={recheckingServer}
                        onClick={() => {
                          setCustomServerUrlInput('');
                          setServerCheckFeedback(null);
                          void handleRecheckServer('');
                        }}
                        className="h-9 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs cursor-pointer"
                      >
                        Zurücksetzen
                      </button>
                    )}
                  </div>
                </div>
                {serverCheckFeedback && (
                  <div className="text-[11px] text-amber-700 dark:text-amber-300">
                    {serverCheckFeedback}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <PWAInstallButton compact={true} />
                {!googleUser && (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Sync-Code:
                    </span>
                    <input
                      type="text"
                      value={channelInput}
                      onChange={(e) => setChannelInput(e.target.value)}
                      onBlur={() => {
                        const next = setSyncChannelCode(channelInput);
                        setChannelInput(next);
                        onSyncChannelChange(next);
                      }}
                      aria-label="Sync-Code"
                      className="w-32 h-10 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono-tabular uppercase"
                    />
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Zielgerät für Live-Koppelung:</span>
                  {pairedDeviceLabel && (
                    <span className="text-emerald-600 dark:text-emerald-400 font-medium truncate max-w-[140px]">
                      {pairedDeviceLabel}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: 'tablet', label: 'Tablet', icon: <Tablet className="w-3.5 h-3.5" /> },
                      { id: 'smartphone', label: 'Handy', icon: <Smartphone className="w-3.5 h-3.5" /> },
                      { id: 'scanner', label: 'Scanner', icon: <Camera className="w-3.5 h-3.5" /> },
                      { id: 'watch', label: 'Watch', icon: <Smartphone className="w-3.5 h-3.5" /> },
                    ] as const
                  ).map((dev) => (
                    <button
                      key={dev.id}
                      type="button"
                      onClick={() => setTargetPairDevice(dev.id)}
                      className={`h-9 rounded-xl text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer ${
                        targetPairDevice === dev.id
                          ? 'bg-teal-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {dev.icon}
                      <span>{dev.label}</span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={pairingBusy}
                  onClick={() => void handleRequestPair()}
                  className="w-full min-h-[38px] rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {pairingBusy
                    ? 'Sende Anfrage…'
                    : activePendingRequest
                    ? 'Warte auf Bestätigung… (erneut senden)'
                    : 'Gerät koppeln & bestätigen'}
                </button>
              </div>
            </div>
          </div>

          {/* Status Feedback */}
          {!isOnline && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>Offline — Scans landen lokal in der Warteschlange.</span>
            </div>
          )}

          {pendingQueueDocs.length > 0 && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2 text-amber-900 dark:text-amber-100 font-medium">
                <span>
                  Lokal gespeichert · {pendingQueueDocs.length}{' '}
                  {pendingQueueDocs.length === 1 ? 'Scan' : 'Scans'} bereit
                </span>
              </div>
              {onFlushPendingDocs && (isApiReachable() || Boolean(googleUser?.emailVerified)) && (
                <button
                  type="button"
                  disabled={!isOnline || flushingQueue}
                  onClick={() => void handleFlushQueue()}
                  className="w-full min-h-[38px] px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${flushingQueue ? 'animate-spin' : ''}`} />
                  <span>
                    {flushingQueue ? 'Synchronisiere…' : 'Alle jetzt synchronisieren'}
                  </span>
                </button>
              )}
            </div>
          )}

          {authError && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 p-3 text-xs text-rose-700 dark:text-rose-200 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <span>{authError}</span>
                <button type="button" onClick={onClearAuthError} className="cursor-pointer shrink-0">
                  <X className="w-4 h-4" />
                </button>
              </div>
              {embeddedApk && chromeScannerHref && (
                <a
                  href={chromeScannerHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white font-medium"
                >
                  <span>Im Browser öffnen</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}

          {scanning && (
            <div className="rounded-2xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 p-4 flex items-center gap-3 text-sm text-sky-900 dark:text-sky-100">
              <Loader2 className="w-5 h-5 animate-spin text-sky-600 shrink-0" />
              <span>{scanStatusText}</span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 p-3 text-xs text-rose-700 dark:text-rose-200 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <span className="leading-relaxed">{errorMsg}</span>
                <button
                  type="button"
                  onClick={() => setErrorMsg(null)}
                  className="cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {/chrome|browser|web-app|url|publish|veröffentlicht|server|erreichbar/i.test(
                errorMsg
              ) && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={openServerUrlPanel}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-medium cursor-pointer"
                  >
                    <span>Server-URL eingeben</span>
                  </button>
                  {embeddedApk && chromeScannerHref && (
                    <a
                      href={chromeScannerHref}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-rose-200 dark:border-rose-700 text-rose-700 dark:text-rose-200 font-medium"
                    >
                      <span>In Chrome öffnen</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                  {onRecheckServer && (
                    <button
                      type="button"
                      disabled={recheckingServer}
                      onClick={() => void handleRecheckServer()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-rose-200 dark:border-rose-700 text-rose-700 dark:text-rose-200 font-medium cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${recheckingServer ? 'animate-spin' : ''}`}
                      />
                      <span>Erneut prüfen</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {successMsg && (
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 p-3 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0" />
                {successMsg}
              </span>
              <button
                type="button"
                onClick={() => setSuccessMsg(null)}
                className="cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Thumb-Zone Primary Camera & Upload Actions */}
          <div className="grid grid-cols-1 gap-2.5 pt-1">
            <button
              type="button"
              disabled={scanning}
              onClick={() => cameraInputRef.current?.click()}
              className="w-full min-h-[54px] px-5 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold flex items-center justify-center gap-2.5 shadow-md transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Camera className="w-5 h-5" />
              <span>Arbeitsblatt abfotografieren</span>
            </button>

            <button
              type="button"
              disabled={scanning}
              onClick={() => hwCameraInputRef.current?.click()}
              className="w-full min-h-[54px] px-5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold flex items-center justify-center gap-2.5 shadow-md transition-colors disabled:opacity-50 cursor-pointer"
            >
              <ClipboardCheck className="w-5 h-5" />
              <span>Hausaufgaben scannen (KI → .DOC & Bild)</span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={scanning}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[44px] px-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <ImageUp className="w-4 h-4 shrink-0" />
                <span>Blatt-Datei</span>
              </button>
              <button
                type="button"
                disabled={scanning}
                onClick={() => hwFileInputRef.current?.click()}
                className="min-h-[44px] px-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <ImageUp className="w-4 h-4 shrink-0" />
                <span>Hausaufg.-Bild</span>
              </button>
            </div>
          </div>

          {/* Active Homework .DOC Image Preview directly on Phone Scanner */}
          {activeDoc && activeDoc.scanMode === 'homework' && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800/70 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                    Hausaufgabe · .DOC als Bild
                  </div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {activeDoc.title}
                  </div>
                </div>
                {typeof activeDoc.dueDate === 'string' && activeDoc.dueDate && (
                  <span className="px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[11px] font-mono-tabular font-semibold shrink-0">
                    {activeDoc.dueDate.split('-').reverse().join('.')}
                  </span>
                )}
              </div>

              {(() => {
                const imgSrc =
                  activeDoc.solutionImageDataUrl ||
                  renderHomeworkDocPreviewDataUrl({
                    title: activeDoc.title,
                    subject: activeDoc.subject,
                    dueDate: activeDoc.dueDate,
                    bodyText: activeDoc.content,
                    createdAt: activeDoc.createdAt,
                  });
                return imgSrc ? (
                  <button
                    type="button"
                    onClick={() => setPreviewDocImageUrl(imgSrc)}
                    className="w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-white cursor-pointer block"
                  >
                    <img
                      src={imgSrc}
                      alt={`${activeDoc.title} DOC Bildansicht`}
                      className="w-full max-h-72 object-contain bg-white"
                    />
                  </button>
                ) : null;
              })()}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void exportHomeworkSolutionAsWord({
                      title: activeDoc.title,
                      subject: activeDoc.subject,
                      dueDate: activeDoc.dueDate,
                      bodyText: activeDoc.content,
                      createdAt: activeDoc.createdAt,
                    })
                  }
                  className="flex-1 min-h-[40px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>.DOC laden</span>
                </button>
                {onOpenSchulkalender && (
                  <button
                    type="button"
                    onClick={onOpenSchulkalender}
                    className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Calendar className="w-3.5 h-3.5 text-sky-600" />
                    <span>Schulkalender</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Recent Mobile Scans */}
          {safeDocs.length > 0 && (
            <div className="space-y-2 pt-2">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Zuletzt gesendet ({safeDocs.length})
              </div>
              {safeDocs.slice(0, 5).map((doc) => (
                <div
                  key={doc.id}
                  className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectDoc(doc.id);
                      if (doc.scanMode !== 'homework') {
                        onToggleDedicatedMobileMode();
                      }
                    }}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {doc.title}
                      </span>
                      {doc.scanMode === 'homework' && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold shrink-0">
                          HA · .DOC
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {doc.subject} · {doc.googleDocId ? 'Google Docs verknüpft' : 'Tippen für Vorschau/Bearbeiten'}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShareDoc(doc)}
                    title="Teilen"
                    aria-label={`${doc.title} teilen`}
                    className="min-h-[38px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                  </button>
                  {doc.googleDocUrl && (
                    <a
                      href={doc.googleDocUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="min-h-[38px] px-3 rounded-lg bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 text-xs font-medium inline-flex items-center gap-1 shrink-0"
                    >
                      <span>Docs</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ========================================================
  // FULL TABLET / SMARTPHONE WORKSPACE SCANNER & DOCS MIRROR
  // ========================================================
  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 relative overflow-hidden">
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImageFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImageFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={hwCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleHomeworkScanFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={hwFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleHomeworkScanFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={appendCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleAppendWorksheetPage(f);
          e.target.value = '';
        }}
      />
      <input
        ref={appendFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleAppendWorksheetPage(f);
          e.target.value = '';
        }}
      />

      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <button
            type="button"
            disabled={scanning}
            onClick={() => cameraInputRef.current?.click()}
            className="min-h-[40px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Camera className="w-4 h-4" />
            <span>Arbeitsblatt scannen</span>
          </button>

          <button
            type="button"
            disabled={scanning}
            onClick={() => hwCameraInputRef.current?.click()}
            className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <ClipboardCheck className="w-4 h-4" />
            <span>Hausaufgaben scannen</span>
          </button>

          <button
            type="button"
            disabled={scanning}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <ImageUp className="w-4 h-4" />
            <span>Bild</span>
          </button>

          <button
            type="button"
            disabled={scanning}
            onClick={() => hwFileInputRef.current?.click()}
            className="min-h-[40px] px-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>HA-Datei</span>
          </button>

          <button
            type="button"
            onClick={onToggleDedicatedMobileMode}
            className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium hidden sm:flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Smartphone className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <span>Handy-Scanner-Ansicht</span>
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {googleUser ? (
            <div className="flex items-center gap-2">
              {googleAccessToken && (
                <button
                  type="button"
                  disabled={syncingDrive}
                  onClick={handleSyncDriveDocsList}
                  title="Google Docs abrufen"
                  className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingDrive ? 'animate-spin' : ''}`} />
                  <span className="hidden md:inline">Docs syncen</span>
                </button>
              )}
              <button
                type="button"
                onClick={onGoogleLogout}
                title={`Angemeldet als ${googleUser.email}`}
                className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden lg:inline truncate max-w-[140px]">
                  {googleUser.email}
                </span>
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <GoogleSignInButton
                onClick={onGoogleLogin}
                loading={isSigningIn}
                label="Google Docs & Cloud"
              />
              {(embeddedApk || !isApiReachable() || Boolean(getCustomApiBase())) && (
                <button
                  type="button"
                  onClick={() => {
                    if (!showCustomServerUrl) {
                      openServerUrlPanel();
                    } else {
                      setShowCustomServerUrl(false);
                    }
                  }}
                  className="min-h-[40px] max-w-full px-3.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center justify-center text-center gap-1.5 whitespace-normal cursor-pointer"
                >
                  <span>
                    {showCustomServerUrl
                      ? 'URL schließen'
                      : getCustomApiBase()
                      ? 'Server-URL'
                      : 'Live-Server verbinden'}
                  </span>
                </button>
              )}
              {embeddedApk && chromeScannerHref && (
                <a
                  href={chromeScannerHref}
                  target="_blank"
                  rel="noreferrer"
                  className="min-h-[40px] max-w-full px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center justify-center text-center gap-1.5 whitespace-normal"
                >
                  <span>Web-App öffnen</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Status & Error Banners */}
      {scanning && (
        <div className="px-4 py-2.5 bg-sky-50 dark:bg-sky-950/60 border-b border-sky-200 dark:border-sky-800 flex items-center gap-2.5 text-xs font-medium text-sky-900 dark:text-sky-100 shrink-0">
          <Loader2 className="w-4 h-4 animate-spin text-sky-600 shrink-0" />
          <span>{scanStatusText}</span>
        </div>
      )}

      {authError && (
        <div className="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/50 border-b border-rose-200 dark:border-rose-800 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-200 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <span>{authError}</span>
            {embeddedApk && chromeScannerHref && (
              <a
                href={chromeScannerHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-medium"
              >
                <span>In Chrome öffnen</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
          <button type="button" onClick={onClearAuthError} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/50 border-b border-rose-200 dark:border-rose-800 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-200 shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
            <span>{errorMsg}</span>
            {/chrome|browser|web-app|url|publish|veröffentlicht|server|erreichbar/i.test(
              errorMsg
            ) && (
              <>
                <button
                  type="button"
                  onClick={openServerUrlPanel}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-medium shrink-0 cursor-pointer"
                >
                  <span>Server-URL eingeben</span>
                </button>
                {embeddedApk && chromeScannerHref && (
                  <a
                    href={chromeScannerHref}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-rose-200 dark:border-rose-700 text-rose-700 dark:text-rose-200 font-medium shrink-0"
                  >
                    <span>In Chrome öffnen</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </>
            )}
          </div>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="px-4 py-2.5 bg-emerald-50 dark:bg-emerald-950/50 border-b border-emerald-200 dark:border-emerald-800 flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-200 shrink-0">
          <span className="flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            {successMsg}
          </span>
          <button type="button" onClick={() => setSuccessMsg(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Split Area: Left List / Upload + Right Live Docs Mirror */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* Left Sidebar: Scanned Docs List + PWA Handy-Sync Card */}
        <aside
          className={`${
            isPhoneLayout
              ? showCustomServerUrl || syncBoxExpanded
                ? 'max-h-[68%] border-b overflow-y-auto os-scroll'
                : 'max-h-[46%] border-b overflow-hidden'
              : 'lg:w-80 border-r overflow-hidden'
          } border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/70 flex flex-col shrink-0`}
        >
          {/* Handy-Scanner App & Live Sync Box */}
          <div
            className={`p-3 border-b border-slate-200 dark:border-slate-800 space-y-2 ${
              isPhoneLayout ? '' : 'shrink-0'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className={`w-2 h-2 rounded-full shrink-0 ${liveDotClass}`} />
                <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  {liveStatusShort}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[11px] font-mono-tabular text-sky-600 dark:text-sky-400">
                  {effectiveChannel}
                </span>
                {(onForceSyncPoll || onRecheckServer) && (
                  <button
                    type="button"
                    onClick={() =>
                      void (onRecheckServer ? handleRecheckServer() : onForceSyncPoll?.())
                    }
                    title="Verbindung prüfen & jetzt abgleichen"
                    className="p-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-500 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${recheckingServer ? 'animate-spin' : ''}`} />
                  </button>
                )}
                {isPhoneLayout && (
                  <button
                    type="button"
                    onClick={() => setSyncBoxExpanded((v) => !v)}
                    className="px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    {syncBoxExpanded ? 'Weniger' : 'Koppeln'}
                  </button>
                )}
              </div>
            </div>

            {(embeddedApk || !isApiReachable() || Boolean(getCustomApiBase())) &&
              (showCustomServerUrl || liveSyncState === 'unreachable') && (
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2 text-[11px]">
                <div className="text-slate-800 dark:text-slate-100 font-medium leading-snug">
                  Live-Server URL (für Tablet-Übertragung):
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    ref={serverUrlInputRef}
                    type="url"
                    value={customServerUrlInput}
                    onChange={(e) => setCustomServerUrlInput(e.target.value)}
                    placeholder="https://ais-pre-rvkt4ioj76inbxuhuil6ck-560842682919.europe-west2.run.app"
                    className="flex-1 min-w-0 h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono-tabular"
                  />
                  <button
                    type="button"
                    disabled={recheckingServer}
                    onClick={() => void handleRecheckServer(customServerUrlInput)}
                    className="h-8 px-2.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    {recheckingServer ? '…' : 'OK'}
                  </button>
                  {getCustomApiBase() && (
                    <button
                      type="button"
                      disabled={recheckingServer}
                      onClick={() => {
                        setCustomServerUrlInput('');
                        setServerCheckFeedback(null);
                        void handleRecheckServer('');
                      }}
                      className="h-8 px-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] cursor-pointer shrink-0"
                    >
                      Reset
                    </button>
                  )}
                </div>
                {serverCheckFeedback && (
                  <div className="text-[11px] text-amber-700 dark:text-amber-300">
                    {serverCheckFeedback}
                  </div>
                )}
              </div>
            )}

            {syncBoxExpanded && (
              <>
                {!googleUser && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={channelInput}
                      onChange={(e) => setChannelInput(e.target.value)}
                      placeholder="Kopplungscode"
                      className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono-tabular uppercase"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const next = setSyncChannelCode(channelInput);
                        setChannelInput(next);
                        onSyncChannelChange(next);
                        setErrorMsg(null);
                        setSuccessMsg(`Sync-Code ${next} aktiviert.`);
                        if (isApiReachable() && onForceSyncPoll) {
                          void onForceSyncPoll();
                        }
                      }}
                      className="h-9 px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium cursor-pointer shrink-0"
                    >
                      Code setzen
                    </button>
                  </div>
                )}

                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Gerät wählen:</span>
                    {pairedDeviceLabel && (
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium truncate max-w-[140px]">
                        {pairedDeviceLabel}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {(
                      [
                        { id: 'tablet', label: 'Tablet' },
                        { id: 'smartphone', label: 'Handy' },
                        { id: 'scanner', label: 'Scanner' },
                        { id: 'watch', label: 'Watch' },
                      ] as const
                    ).map((dev) => (
                      <button
                        key={dev.id}
                        type="button"
                        onClick={() => setTargetPairDevice(dev.id)}
                        className={`h-8 rounded-lg text-[11px] font-medium cursor-pointer ${
                          targetPairDevice === dev.id
                            ? 'bg-teal-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {dev.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={pairingBusy}
                    onClick={() => void handleRequestPair()}
                    className="w-full h-8 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {pairingBusy
                      ? 'Verbinde…'
                      : activePendingRequest
                      ? 'Warte auf Bestätigung…'
                      : 'Gerät koppeln'}
                  </button>

                  {incomingPairForMe && onRespondPairRequest && (
                    <div className="p-2 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 space-y-1.5">
                      <div className="text-[11px] font-medium text-teal-900 dark:text-teal-100">
                        Anfrage: {incomingPairForMe.deviceLabel}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void onRespondPairRequest(incomingPairForMe, true)}
                          className="flex-1 h-7 rounded bg-teal-600 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Bestätigen
                        </button>
                        <button
                          type="button"
                          onClick={() => void onRespondPairRequest(incomingPairForMe, false)}
                          className="px-2 h-7 rounded bg-white dark:bg-slate-800 text-[11px] cursor-pointer"
                        >
                          Nein
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <PWAInstallButton compact={true} />
              </>
            )}
          </div>

          {/* Scanned Docs List & Offline Queue */}
          <div className="flex-1 min-h-[84px] overflow-y-auto os-scroll p-3 space-y-2">
            {pendingQueueDocs.length > 0 && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-amber-900 dark:text-amber-100">
                  <span>
                    Offline-Warteschlange ({pendingQueueDocs.length})
                  </span>
                  {onFlushPendingDocs && (
                    <button
                      type="button"
                      disabled={!isOnline || flushingQueue}
                      onClick={() => void handleFlushQueue()}
                      className="px-2 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${flushingQueue ? 'animate-spin' : ''}`}
                      />
                      <span>{flushingQueue ? 'Sendet…' : 'Alle syncen'}</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {safeDocs.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                Noch keine Arbeitsblätter gescannt.
              </p>
            ) : (
              safeDocs.map((doc) => {
                const selected = activeDoc?.id === doc.id;
                return (
                  <div
                    key={doc.id}
                    className={`rounded-xl border p-2.5 transition-colors flex items-start justify-between gap-2 ${
                      selected
                        ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectDoc(doc.id)}
                      className="flex items-start gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
                    >
                      {(doc.annotatedImageDataUrl || doc.imageDataUrl) ? (
                        <img
                          src={doc.annotatedImageDataUrl || doc.imageDataUrl}
                          alt={doc.title}
                          referrerPolicy="no-referrer"
                          className="w-10 h-12 object-cover rounded border border-slate-200 dark:border-slate-700 shrink-0 bg-white"
                        />
                      ) : (
                        <div className="w-10 h-12 rounded bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                          <FileText className="w-4 h-4 text-sky-600" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {doc.title}
                          </span>
                          {doc.scanMode === 'homework' && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold shrink-0">
                              HA · .DOC
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {doc.subject} ·{' '}
                          {doc.sourceDevice === 'smartphone' ? 'Handy' : 'Tablet'}
                          {(doc.extraPages?.length ?? 0) > 0
                            ? ` · ${1 + (doc.extraPages?.length ?? 0)} S.`
                            : ''}
                          {(doc.attachedPages?.length ?? 0) > 0
                            ? ` · ${doc.attachedPages?.length} angeheftet`
                            : ''}
                        </div>
                        {doc.googleDocId ? (
                          <div className="text-[11px] text-sky-600 dark:text-sky-400 mt-0.5">
                            Google Docs aktiv
                          </div>
                        ) : (doc.syncStatus === 'pending' || doc.syncStatus === 'local') ? (
                          <div className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">
                            Lokal vorgemerkt (Warteschlange)
                          </div>
                        ) : null}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteDoc(doc.id)}
                      aria-label="Scan entfernen"
                      className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Area: High-Craft Showcase / Upload OR Live Docs Mirror Editor */}
        <div
          className="flex-1 overflow-y-auto overflow-x-hidden os-scroll p-3 sm:p-6"
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handleImageFile(f);
          }}
        >
          {!activeDoc ? (
            <div className="max-w-3xl mx-auto space-y-5">
              {/* High-Craft Editorial Showcase Card */}
              <div className="rounded-2xl overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm grid grid-cols-1 md:grid-cols-2 items-stretch">
                <div className="relative min-h-[220px] bg-slate-100 dark:bg-slate-800">
                  {!heroImgFailed ? (
                    <img
                      src={HERO_IMAGE_PATH}
                      alt="Arbeitsblatt scannen mit Smartphone und direkt auf dem Tablet in Google Docs bearbeiten"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgFailed(true)}
                      className="w-full h-full object-cover block"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-400">
                      <UploadCloud className="w-10 h-10" />
                    </div>
                  )}
                </div>

                <div className="p-6 flex flex-col justify-center space-y-4">
                  <h2 className="text-xl font-semibold text-slate-900 dark:text-white text-balance">
                    Arbeitsblatt scannen & direkt in Docs bearbeiten
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    Fotografiere ein Arbeitsblatt mit dem Handy oder lade eine Bilddatei hoch.
                    $coolZz.HooD überträgt alle Aufgaben und Lückentexte automatisch in ein
                    bearbeitbares Google Docs-Dokument und spiegelt es live auf dein Tablet.
                  </p>

                  <div
                    className={`rounded-xl border-2 border-dashed p-4 text-center transition-colors ${
                      dragOver
                        ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        disabled={scanning}
                        onClick={() => cameraInputRef.current?.click()}
                        className="min-h-[42px] px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Camera className="w-4 h-4" />
                        <span>Arbeitsblatt scannen</span>
                      </button>
                      <button
                        type="button"
                        disabled={scanning}
                        onClick={() => hwCameraInputRef.current?.click()}
                        className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ClipboardCheck className="w-4 h-4" />
                        <span>Hausaufgaben scannen (.DOC + Bild)</span>
                      </button>
                      <button
                        type="button"
                        disabled={scanning}
                        onClick={() => fileInputRef.current?.click()}
                        className="min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ImageUp className="w-4 h-4" />
                        <span>Bild auswählen</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Live Docs Mirror Editor */
            <div className="max-w-5xl mx-auto space-y-4">
              {/* Mirror Action Bar */}
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3 overflow-hidden">
                <div className="w-full sm:flex-1 sm:min-w-[220px] min-w-0 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    placeholder="Dokumenttitel"
                    className="sm:col-span-2 h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  <input
                    type="text"
                    value={editSubject}
                    onChange={(e) => setEditSubject(e.target.value)}
                    placeholder="Fach"
                    className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
                  <button
                    type="button"
                    onClick={handleSaveLocalEdits}
                    className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 max-w-full cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5 shrink-0" />
                    <span>Lokal & Live sichern</span>
                  </button>

                  {activeDoc.imageDataUrl && (
                    <button
                      type="button"
                      disabled={retryingOcr}
                      onClick={() => void handleRetryOcr()}
                      className={`min-h-[40px] px-3.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 max-w-full cursor-pointer disabled:opacity-50 ${
                        !editContent.trim()
                          ? 'bg-amber-500 hover:bg-amber-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {retryingOcr ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {retryingOcr ? 'Erkennt Text…' : 'Texterkennung erneut starten'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setPaperclipSearch('');
                      setShowPaperclipModal(true);
                    }}
                    className="min-h-[40px] px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Paperclip className="w-3.5 h-3.5 shrink-0" />
                      <span>
                      Blatt anheften
                      {activeAttachedPages.length > 0
                        ? ` (${activeAttachedPages.length})`
                        : ''}
                    </span>
                  </button>

                  {activeDoc.imageDataUrl && (
                    <button
                      type="button"
                      disabled={scanning}
                      onClick={() => appendFileInputRef.current?.click()}
                      className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      <FilePlus2 className="w-3.5 h-3.5 shrink-0" />
                      <span>+ Seite anfügen</span>
                    </button>
                  )}

                  {safeMappen.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMappeId(safeMappen[0]?.id ?? '');
                        setShowStapleModal(true);
                      }}
                      className="min-h-[40px] px-3.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Folder className="w-3.5 h-3.5 shrink-0" />
                      <span>In Mappe</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={async () => {
                      setErrorMsg(null);
                      try {
                        await exportScannedDocBundleAsPdf(
                          activeDoc,
                          editTitle.trim() || activeDoc.title,
                          editSubject.trim() || activeDoc.subject
                        );
                      } catch (err) {
                        setErrorMsg(
                          err instanceof Error ? err.message : 'PDF-Export fehlgeschlagen.'
                        );
                      }
                    }}
                    className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>PDF</span>
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      setErrorMsg(null);
                      try {
                        if (activeDoc.scanMode === 'homework') {
                          await exportHomeworkSolutionAsWord({
                            title: editTitle.trim() || activeDoc.title,
                            subject: editSubject.trim() || activeDoc.subject,
                            dueDate: activeDoc.dueDate,
                            bodyText: editContent,
                            createdAt: activeDoc.createdAt,
                          });
                        } else {
                          await exportMappeNoteAsWord(
                            {
                              id: activeDoc.id,
                              title: editTitle.trim() || activeDoc.title,
                              content: editContent,
                              createdAt: activeDoc.updatedAt,
                            },
                            editSubject.trim() || activeDoc.subject || 'Arbeitsblatt'
                          );
                        }
                      } catch (err) {
                        setErrorMsg(
                          err instanceof Error ? err.message : '.DOC-Export fehlgeschlagen.'
                        );
                      }
                    }}
                    className={`min-h-[40px] px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                      activeDoc.scanMode === 'homework'
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white font-semibold'
                        : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span>.DOC</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      void handleShareDoc({
                        title: editTitle.trim() || activeDoc.title,
                        subject: editSubject.trim() || activeDoc.subject,
                        content: editContent,
                      })
                    }
                    className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Teilen</span>
                  </button>

                  {googleAccessToken ? (
                    <>
                      {activeDoc.googleDocId && (
                        <button
                          type="button"
                          disabled={syncingDrive}
                          onClick={handlePullFromGoogleDocs}
                          className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 max-w-full cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 shrink-0 ${syncingDrive ? 'animate-spin' : ''}`}
                          />
                          <span>Aus Docs laden</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setConfirmGoogleSyncDoc(activeDoc)}
                        className="min-h-[40px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-1.5 max-w-full cursor-pointer"
                      >
                        <UploadCloud className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {activeDoc.googleDocId
                            ? 'In Google Docs aktualisieren'
                            : 'Als Google Doc erstellen'}
                        </span>
                      </button>

                      {activeDoc.googleDocUrl && (
                        <a
                          href={activeDoc.googleDocUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium inline-flex items-center gap-1.5 max-w-full"
                        >
                          <span>In Docs öffnen</span>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        </a>
                      )}
                    </>
                  ) : (
                    <GoogleSignInButton
                      onClick={onGoogleDocsLogin ?? onGoogleLogin}
                      loading={isSigningIn}
                      label="Mit Google Docs verknüpfen"
                    />
                  )}
                </div>
              </div>

              {/* Multi-Page Switcher & Phone Mode Switch */}
              {(totalWorksheetPages > 0 || isPhoneLayout) && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {totalWorksheetPages > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {Array.from({ length: totalWorksheetPages }).map((_, idx) => {
                        const isSelected = activePageIndex === idx;
                        return (
                          <div key={idx} className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setActivePageIndex(idx)}
                              className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              Blatt {idx + 1}
                            </button>
                            {idx > 0 && (
                              <button
                                type="button"
                                onClick={() => void handleRemoveExtraPage(idx - 1)}
                                title={`Blatt ${idx + 1} entfernen`}
                                className="min-h-[38px] w-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                      <button
                        type="button"
                        disabled={scanning}
                        onClick={() => appendCameraInputRef.current?.click()}
                        className="min-h-[38px] px-3 rounded-xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Seite fotografieren</span>
                      </button>
                    </div>
                  )}

                  {isPhoneLayout && activeDoc.imageDataUrl && (
                    <div className="inline-flex rounded-xl bg-slate-200/80 dark:bg-slate-800 p-1">
                      <button
                        type="button"
                        onClick={() => setPhonePanelTab('sheet')}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-medium cursor-pointer ${
                          phonePanelTab === 'sheet'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        1:1 Blatt
                      </button>
                      <button
                        type="button"
                        onClick={() => setPhonePanelTab('docs')}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-medium cursor-pointer ${
                          phonePanelTab === 'docs'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Docs-Text
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Generated Homework .DOC Image Preview Card (in-app display + 1-click download + Calendar link) */}
              {activeDoc.scanMode === 'homework' && (() => {
                const docImgUrl =
                  activeDoc.solutionImageDataUrl ||
                  renderHomeworkDocPreviewDataUrl({
                    title: editTitle.trim() || activeDoc.title,
                    subject: editSubject.trim() || activeDoc.subject,
                    dueDate: activeDoc.dueDate,
                    bodyText: editContent,
                    createdAt: activeDoc.createdAt,
                  });
                return (
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800/70 p-4 space-y-3 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                          <ClipboardCheck className="w-3.5 h-3.5" />
                          <span>KI-Hausaufgaben (.DOC Dokument als Bildansicht)</span>
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                          {activeDoc.docFileName ||
                            buildHomeworkWordDocFileName(
                              editTitle.trim() || activeDoc.title,
                              editSubject.trim() || activeDoc.subject
                            )}
                          {typeof activeDoc.dueDate === 'string' && activeDoc.dueDate
                            ? ` · Abgabe: ${activeDoc.dueDate.split('-').reverse().join('.')}`
                            : ''}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {docImgUrl && (
                          <button
                            type="button"
                            onClick={() => setPreviewDocImageUrl(docImgUrl)}
                            className="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <ZoomIn className="w-3.5 h-3.5" />
                            <span>Vergrößern</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void exportHomeworkSolutionAsWord({
                              title: editTitle.trim() || activeDoc.title,
                              subject: editSubject.trim() || activeDoc.subject,
                              dueDate: activeDoc.dueDate,
                              bodyText: editContent,
                              createdAt: activeDoc.createdAt,
                            })
                          }
                          className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>.DOC herunterladen</span>
                        </button>
                        {onOpenSchulkalender && (
                          <button
                            type="button"
                            onClick={onOpenSchulkalender}
                            className="min-h-[38px] px-3 rounded-xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Calendar className="w-3.5 h-3.5" />
                            <span>Schulkalender</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {docImgUrl && (
                      <button
                        type="button"
                        onClick={() => setPreviewDocImageUrl(docImgUrl)}
                        className="w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 cursor-pointer block"
                      >
                        <img
                          src={docImgUrl}
                          alt={`${editTitle || activeDoc.title} Word-Dokument als Bild`}
                          className="w-full max-h-[520px] object-contain mx-auto bg-white"
                        />
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* Side-by-Side 1:1 Worksheet Editor & Editable Docs Mirror */}
              <div
                className={`grid gap-4 ${
                  currentWorksheetBaseImage && !isPhoneLayout
                    ? 'grid-cols-1 xl:grid-cols-2'
                    : 'grid-cols-1'
                }`}
              >
                {currentWorksheetBaseImage &&
                  (!isPhoneLayout || phonePanelTab === 'sheet') && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2 px-1">
                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          1:1 Arbeitsblatt ({activeDoc.sourceDevice === 'smartphone' ? 'Handy-Scan' : 'Tablet-Scan'})
                        </span>
                        <div className="inline-flex rounded-lg bg-slate-200/80 dark:bg-slate-800 p-0.5">
                          <button
                            type="button"
                            onClick={() => setWorksheetViewMode('edit')}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                              worksheetViewMode === 'edit'
                                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            <PenTool className="w-3 h-3" />
                            <span>1:1 Bearbeiten</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setWorksheetViewMode('preview')}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                              worksheetViewMode === 'preview'
                                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            <Eye className="w-3 h-3" />
                            <span>Endansicht</span>
                          </button>
                        </div>
                      </div>

                      {worksheetViewMode === 'edit' ? (
                        <WorksheetDirectEditor
                          imageDataUrl={currentWorksheetBaseImage}
                          strokes={draftStrokes}
                          notes={draftNotes}
                          pageLabel={`Blatt ${activePageIndex + 1}`}
                          saving={savingAnnotated}
                          onChange={(nextStrokes, nextNotes) => {
                            setDraftStrokes(nextStrokes);
                            setDraftNotes(nextNotes);
                          }}
                          onSaveAnnotated={handleSaveAnnotatedWorksheet}
                        />
                      ) : (
                        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
                          <img
                            src={currentWorksheetDisplayImage || currentWorksheetBaseImage}
                            alt={`${activeDoc.title} Blatt ${activePageIndex + 1}`}
                            referrerPolicy="no-referrer"
                            className="w-full h-auto max-h-[640px] object-contain rounded-xl bg-slate-50 dark:bg-slate-950"
                          />
                        </div>
                      )}
                    </div>
                  )}

                {(!isPhoneLayout || !currentWorksheetBaseImage || phonePanelTab === 'docs') && (
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col">
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Docs-Dokument (bearbeitbare Spiegelung)
                      </span>
                      <span className="text-[11px] font-mono-tabular text-slate-400">
                        {editContent.length} Zeichen
                      </span>
                    </div>
                    <textarea
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      rows={18}
                      placeholder="Inhalt des Arbeitsblatts bearbeiten..."
                      className="flex-1 w-full p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-500 resize-y min-h-[380px]"
                    />
                  </div>
                )}
              </div>

              {/* Mit Büroklammer angeheftete Collegeblock-Blätter */}
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Paperclip className="w-4 h-4 text-amber-600 shrink-0" />
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      Mit Büroklammer angeheftete Collegeblock-Blätter (
                      {activeAttachedPages.length})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPaperclipSearch('');
                      setShowPaperclipModal(true);
                    }}
                    className="min-h-[38px] px-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/70 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    <span>Passendes Blatt anheften</span>
                  </button>
                </div>

                {activeAttachedPages.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Noch keine Collegeblock-Blätter an dieses Arbeitsblatt geheftet. Tippe auf
                    „Passendes Blatt anheften“, um eigene Mitschriften direkt mit einer Büroklammer
                    anzuhängen.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {activeAttachedPages.map((att) => (
                      <div
                        key={att.id}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2.5 flex items-start gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => setPreviewAttachment(att)}
                          className="w-16 h-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-white overflow-hidden shrink-0 cursor-pointer"
                          title="Blatt vergrößern"
                        >
                          {att.thumbnailDataUrl ? (
                            <img
                              src={att.thumbnailDataUrl}
                              alt={att.title}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-slate-400">
                              <FileText className="w-5 h-5" />
                            </div>
                          )}
                        </button>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {att.title || `Seite ${att.pageNumber}`}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {att.notebookName} · Seite {att.pageNumber}
                          </div>
                          {att.dateLabel && (
                            <div className="text-[11px] text-slate-400">{att.dateLabel}</div>
                          )}
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setPreviewAttachment(att)}
                              className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                            >
                              Ansehen
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const fakeNb: Notebook = {
                                  id: att.notebookId,
                                  name: att.notebookName,
                                  color: '#0284C7',
                                  createdAt: 0,
                                  updatedAt: 0,
                                };
                                const fakePage: NotebookPage = {
                                  id: att.pageId,
                                  notebookId: att.notebookId,
                                  pageNumber: att.pageNumber,
                                  title: att.title,
                                  dateLabel: att.dateLabel,
                                  paperType: 'liniert',
                                  paperTone: 'weiss',
                                  strokes: [],
                                  updatedAt: 0,
                                };
                                void handleToggleAttachCollegeblockPage(fakeNb, fakePage);
                              }}
                              className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                            >
                              Lösen
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Explicit Confirmation Dialog before writing/updating Google Docs */}
      {confirmGoogleSyncDoc && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {confirmGoogleSyncDoc.googleDocId
                ? 'Google Docs-Dokument aktualisieren?'
                : 'Neues Google Docs-Dokument erstellen?'}
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {confirmGoogleSyncDoc.googleDocId
                ? `Möchtest du den Inhalt von „${editTitle || confirmGoogleSyncDoc.title}“ in deinem Google Docs-Dokument wirklich überschreiben und aktualisieren?`
                : `Möchtest du das gescannte Arbeitsblatt „${editTitle || confirmGoogleSyncDoc.title}“ als neues Google Docs-Dokument in deinem Google Drive anlegen?`}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={mutatingGoogleDoc}
                onClick={() => setConfirmGoogleSyncDoc(null)}
                className="min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
              >
                Abbrechen
              </button>
              <button
                type="button"
                disabled={mutatingGoogleDoc}
                onClick={handleConfirmPushToGoogleDocs}
                className="min-h-[42px] px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {mutatingGoogleDoc && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Bestätigen & Speichern</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Büroklammer Modal: Passende Collegeblock-Blätter ans Arbeitsblatt heften */}
      {showPaperclipModal && activeDoc && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4 max-h-[88vh] flex flex-col">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Paperclip className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Blatt mit Büroklammer anheften</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Wähle passende Collegeblock-Blätter für „{editTitle || activeDoc.title}“.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPaperclipModal(false)}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={paperclipSearch}
                onChange={(e) => setPaperclipSearch(e.target.value)}
                placeholder="Collegeblock oder Thema filtern…"
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="flex-1 overflow-y-auto os-scroll space-y-4 pr-1">
              {rankedCollegeblockPages.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-500 dark:text-slate-400">
                  Noch keine Collegeblock-Blätter vorhanden. Öffne den Collegeblock und schreibe
                  zuerst eine Seite.
                </div>
              ) : (
                (() => {
                  const q = paperclipSearch.trim().toLowerCase();
                  const filtered = rankedCollegeblockPages.filter(
                    (item) =>
                      !q ||
                      item.notebook.name.toLowerCase().includes(q) ||
                      item.page.title.toLowerCase().includes(q) ||
                      `seite ${item.page.pageNumber}`.includes(q)
                  );
                  const matches = filtered.filter((item) => item.isMatch);
                  const others = filtered.filter((item) => !item.isMatch);
                  const attachedSet = new Set(
                    (activeDoc.attachedPages ?? []).map((a) => a.pageId)
                  );

                  const renderItem = (item: (typeof rankedCollegeblockPages)[number]) => {
                    const isClipped = attachedSet.has(item.page.id);
                    const busy = attachingPageId === item.page.id;
                    return (
                      <div
                        key={item.page.id}
                        className={`rounded-xl border p-2.5 flex items-center justify-between gap-3 ${
                          isClipped
                            ? 'border-amber-400 bg-amber-50/70 dark:bg-amber-950/30'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-11 h-14 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                            {item.page.thumbnailDataUrl ? (
                              <img
                                src={item.page.thumbnailDataUrl}
                                alt={item.page.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <FileText className="w-4 h-4 text-slate-400" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {item.page.title || `Seite ${item.page.pageNumber}`}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {item.notebook.name} · Seite {item.page.pageNumber}
                              {item.page.dateLabel ? ` · ${item.page.dateLabel}` : ''}
                            </div>
                            {item.isMatch && (
                              <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300 mt-0.5 truncate">
                                {item.matchReason}
                              </div>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleToggleAttachCollegeblockPage(item.notebook, item.page)
                          }
                          className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50 ${
                            isClipped
                              ? 'bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
                              : 'bg-amber-600 hover:bg-amber-700 text-white'
                          }`}
                        >
                          {busy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Paperclip className="w-3.5 h-3.5" />
                          )}
                          <span>{isClipped ? 'Lösen' : 'Anheften'}</span>
                        </button>
                      </div>
                    );
                  };

                  return (
                    <>
                      {matches.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                            Passende Collegeblock-Blätter ({matches.length})
                          </div>
                          <div className="space-y-2">{matches.map(renderItem)}</div>
                        </div>
                      )}
                      {others.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                            {matches.length > 0
                              ? `Weitere Collegeblock-Blätter (${others.length})`
                              : `Alle Collegeblock-Blätter (${others.length})`}
                          </div>
                          <div className="space-y-2">{others.map(renderItem)}</div>
                        </div>
                      )}
                      {filtered.length === 0 && (
                        <div className="text-center py-6 text-xs text-slate-500">
                          Keine passenden Blätter gefunden.
                        </div>
                      )}
                    </>
                  );
                })()
              )}
            </div>

            <div className="flex items-center justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowPaperclipModal(false)}
                className="min-h-[40px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
              >
                Fertig
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox für angeheftetes Collegeblock-Blatt */}
      {previewAttachment && (
        <div
          onClick={() => setPreviewAttachment(null)}
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {previewAttachment.title || `Seite ${previewAttachment.pageNumber}`}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {previewAttachment.notebookName} · Seite {previewAttachment.pageNumber}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewAttachment(null)}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {previewAttachment.thumbnailDataUrl ? (
              <img
                src={previewAttachment.thumbnailDataUrl}
                alt={previewAttachment.title}
                className="w-full max-h-[72vh] object-contain rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
            ) : (
              <div className="py-12 text-center text-xs text-slate-500">
                Keine Vorschau verfügbar.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Direct Staple Scan to Ordner Mappe Modal */}
      {showStapleModal && activeDoc && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Arbeitsblatt in Mappe heften
              </h3>
              <button
                type="button"
                onClick={() => setShowStapleModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5 max-h-56 overflow-y-auto os-scroll pr-1">
              {safeMappen.map((m) => {
                const selected = m.id === selectedMappeId;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMappeId(m.id)}
                    className={`w-full flex items-center justify-between gap-2.5 p-2.5 rounded-xl border text-left cursor-pointer ${
                      selected
                        ? 'border-violet-500 bg-violet-50/70 dark:bg-violet-950/30'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-white shrink-0"
                        style={{ backgroundColor: m.color || '#0284C7' }}
                      >
                        <Folder className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {m.ce} - {m.teacher}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {m.subject} · {Array.isArray(m.notes) ? m.notes.length : 0} Eintr.
                        </div>
                      </div>
                    </div>
                    {selected && <Check className="w-4 h-4 text-violet-600 shrink-0" />}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2">
              {onOpenOrdner ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowStapleModal(false);
                    onOpenOrdner();
                  }}
                  className="text-xs text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                >
                  Mein Ordner öffnen
                </button>
              ) : (
                <div />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowStapleModal(false)}
                  className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
                >
                  Abbrechen
                </button>
                <button
                  type="button"
                  disabled={!selectedMappeId || stapleBusy}
                  onClick={() => void handleStapleToMappe(selectedMappeId)}
                  className="min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>{stapleBusy ? 'Heftet…' : 'Einheften'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Lightbox for Generated Homework .DOC Image */}
      {previewDocImageUrl && (
        <div
          onClick={() => setPreviewDocImageUrl(null)}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                {activeDoc?.title || 'Hausaufgaben .DOC'} · Bildansicht
              </div>
              <div className="flex items-center gap-2">
                {activeDoc && (
                  <button
                    type="button"
                    onClick={() =>
                      void exportHomeworkSolutionAsWord({
                        title: editTitle.trim() || activeDoc.title,
                        subject: editSubject.trim() || activeDoc.subject,
                        dueDate: activeDoc.dueDate,
                        bodyText: editContent,
                        createdAt: activeDoc.createdAt,
                      })
                    }
                    className="min-h-[36px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>.DOC laden</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewDocImageUrl(null)}
                  className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <img
              src={previewDocImageUrl}
              alt="Hausaufgaben .DOC Vorschau"
              className="w-full max-h-[78vh] object-contain rounded-xl bg-white border border-slate-200 dark:border-slate-800"
            />
          </div>
        </div>
      )}
    </div>
  );
};
