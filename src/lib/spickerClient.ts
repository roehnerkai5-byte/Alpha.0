import {
  formatApiError,
  getApiUrl,
  isApiReachable,
  isEmbeddedApkHost,
} from './apiBase';
import type { SpickerCard, SpickerLayoutStyle, SpickerSection } from '../types/os';

export interface SpickerAttachmentPayload {
  id: string;
  name: string;
  mimeType: string;
  base64: string;
  sizeBytes: number;
}

export interface GenerateSpickerRequest {
  topic: string;
  subject: string;
  style: SpickerLayoutStyle;
  notes?: string;
  bookExcerpt?: string;
  worksheetTexts?: string[];
  attachments?: Array<{
    name: string;
    mimeType: string;
    base64: string;
  }>;
}

export interface GeneratedSpickerDraft {
  title: string;
  subject: string;
  keyFormulaOrMnemonic: string;
  quickFacts: string[];
  sections: SpickerSection[];
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
    reader.readAsDataURL(blob);
  });
}

async function compressImageBlobForAi(blob: Blob): Promise<string> {
  const dataUrl = await readBlobAsDataUrl(blob);
  if (typeof document === 'undefined') return dataUrl;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1400;
      let { width, height } = img;
      if (width <= maxDim && height <= maxDim && dataUrl.length < 700_000) {
        resolve(dataUrl);
        return;
      }
      if (width > height && width > maxDim) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else if (height > maxDim) {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export async function prepareSpickerAttachment(
  file: File
): Promise<SpickerAttachmentPayload> {
  const mime = (file.type || '').toLowerCase();
  const lowerName = file.name.toLowerCase();

  if (mime.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(lowerName)) {
    const dataUrl = await compressImageBlobForAi(file);
    return {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: file.name,
      mimeType: 'image/jpeg',
      base64: dataUrl,
      sizeBytes: file.size,
    };
  }

  if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    if (file.size > 12 * 1024 * 1024) {
      throw new Error(
        `"${file.name}" ist größer als 12 MB. Bitte lade für große Bücher die Seiten über „Aus Fachbuch“ rein.`
      );
    }
    const dataUrl = await readBlobAsDataUrl(file);
    return {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: file.name,
      mimeType: 'application/pdf',
      base64: dataUrl,
      sizeBytes: file.size,
    };
  }

  if (
    mime.startsWith('text/') ||
    /\.(txt|md|csv|json|rtf)$/i.test(lowerName)
  ) {
    const text = (await file.text()).slice(0, 12000);
    const b64 = btoa(unescape(encodeURIComponent(text)));
    return {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: file.name,
      mimeType: 'text/plain',
      base64: b64,
      sizeBytes: file.size,
    };
  }

  throw new Error(
    `Dateityp von "${file.name}" wird nicht unterstützt (erlaubt: PDF, Bilder, TXT/MD/CSV).`
  );
}

export async function prepareBookPageImageAttachment(
  blob: Blob,
  label: string
): Promise<SpickerAttachmentPayload> {
  const dataUrl = await compressImageBlobForAi(blob);
  return {
    id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: label,
    mimeType: 'image/jpeg',
    base64: dataUrl,
    sizeBytes: blob.size,
  };
}

export async function generateAiSpicker(
  req: GenerateSpickerRequest
): Promise<GeneratedSpickerDraft> {
  const embeddedApk = isEmbeddedApkHost();
  if (embeddedApk && !isApiReachable()) {
    throw new Error(
      'Der KI-Spicker-Designer benötigt eine Live-Server-Verbindung. Prüfe deine Server-URL oder lege den Spickzettel manuell an.'
    );
  }

  let res: Response;
  try {
    res = await fetch(getApiUrl('/api/generate-spicker'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
  } catch (err) {
    throw new Error(formatApiError(err, embeddedApk));
  }

  const ct = res.headers.get('content-type') || '';
  const raw = await res.text();
  let data: { spicker?: Partial<GeneratedSpickerDraft>; error?: string } = {};
  if (ct.includes('application/json')) {
    try {
      data = JSON.parse(raw) as { spicker?: Partial<GeneratedSpickerDraft>; error?: string };
    } catch {
      // ignore
    }
  } else {
    throw new Error(
      'KI-Spicker-Designer benötigt einen aktiven Backend-Server mit Gemini-API-Key.'
    );
  }

  if (!res.ok) {
    throw new Error(
      data.error || 'KI-Spickzettel konnte nicht erstellt werden.'
    );
  }

  const sp = data.spicker;
  if (!sp || (!sp.title && !sp.sections?.length)) {
    throw new Error('Die KI hat keinen gültigen Spickzettel zurückgegeben.');
  }

  return {
    title: String(sp.title || req.topic || 'Spickzettel').trim(),
    subject: String(sp.subject || req.subject || 'Allgemein').trim(),
    keyFormulaOrMnemonic: String(sp.keyFormulaOrMnemonic || '').trim(),
    quickFacts: Array.isArray(sp.quickFacts) ? sp.quickFacts : [],
    sections: Array.isArray(sp.sections) ? sp.sections : [],
  };
}

export function buildSpickerCardFromDraft(params: {
  id?: string;
  draft: GeneratedSpickerDraft;
  accentColor: string;
  layoutStyle: SpickerLayoutStyle;
  sourceLabel?: string;
  createdAt?: number;
}): SpickerCard {
  const now = Date.now();
  return {
    id:
      params.id ||
      `sp_${now}_${Math.random().toString(36).slice(2, 6)}`,
    title: params.draft.title.trim() || 'Spickzettel',
    subject: params.draft.subject.trim() || 'Allgemein',
    sourceLabel: params.sourceLabel?.trim() || undefined,
    accentColor: params.accentColor || '#0EA5E9',
    layoutStyle: params.layoutStyle,
    quickFacts: params.draft.quickFacts.filter((q) => q.trim().length > 0),
    sections: params.draft.sections
      .map((s) => ({
        heading: s.heading.trim() || 'Überblick',
        points: s.points.map((p) => p.trim()).filter(Boolean),
      }))
      .filter((s) => s.points.length > 0),
    keyFormulaOrMnemonic: params.draft.keyFormulaOrMnemonic.trim() || undefined,
    sentToWatchAt: now,
    createdAt: params.createdAt ?? now,
    updatedAt: now,
  };
}
