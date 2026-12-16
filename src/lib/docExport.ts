import { isEmbeddedApkHost } from './apiBase';
import type { MappeNote, OrdnerMappe, ScannedDocRecord } from '../types/os';

function sanitizeFileName(raw: string, fallback = 'Dokument'): string {
  const cleaned = String(raw || fallback)
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 96);
  return cleaned || fallback;
}

export async function triggerBlobDownload(blob: Blob, fileName: string): Promise<void> {
  if (
    isEmbeddedApkHost() &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof File !== 'undefined'
  ) {
    try {
      const file = new File([blob], fileName, {
        type: blob.type || 'application/octet-stream',
      });
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: fileName,
        });
        return;
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      // Fall back to anchor download if share sheet fails
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 30000);
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  if (!dataUrl || !dataUrl.includes(',')) {
    throw new Error('Ungültiges Dateiformat für den Export.');
  }
  const parts = dataUrl.split(',');
  const base64 = (parts[1] || '').trim();
  if (!base64) {
    throw new Error('Leere Bilddaten für den Export.');
  }
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    throw new Error('Exportdaten konnten nicht dekodiert werden.');
  }
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface NormalizedJpeg {
  jpegBytes: Uint8Array;
  width: number;
  height: number;
}

async function normalizeImageDataUrlToJpeg(dataUrl: string): Promise<NormalizedJpeg> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Bild konnte nicht geladen werden.'));
    el.src = dataUrl;
  });

  const maxW = 1654;
  const maxH = 2339;
  let w = img.naturalWidth || img.width || 1200;
  let h = img.naturalHeight || img.height || 1600;

  if (w > maxW || h > maxH) {
    const ratio = Math.min(maxW / w, maxH / h);
    w = Math.max(1, Math.round(w * ratio));
    h = Math.max(1, Math.round(h * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas-Kontext nicht verfügbar.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  const jpegUrl = canvas.toDataURL('image/jpeg', 0.9);
  canvas.width = 0;
  canvas.height = 0;

  return {
    jpegBytes: dataUrlToUint8Array(jpegUrl),
    width: w,
    height: h,
  };
}

function buildPdfFromJpegs(images: NormalizedJpeg[]): Blob {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0]; // object 0 unused
  let currentOffset = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    currentOffset += bytes.length;
  };
  const pushText = (txt: string) => {
    pushBytes(encoder.encode(txt));
  };

  pushText('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  const pageCount = images.length;
  // Object numbering:
  // 1: Catalog
  // 2: Pages
  // For page i (0..pageCount-1):
  //   pageObj = 3 + i * 3
  //   contentObj = 4 + i * 3
  //   imageObj = 5 + i * 3

  const pageKids: string[] = [];
  for (let i = 0; i < pageCount; i++) {
    pageKids.push(`${3 + i * 3} 0 R`);
  }

  // Obj 1: Catalog
  offsets[1] = currentOffset;
  pushText('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Obj 2: Pages
  offsets[2] = currentOffset;
  pushText(`2 0 obj\n<< /Type /Pages /Count ${pageCount} /Kids [ ${pageKids.join(' ')} ] >>\nendobj\n`);

  const a4W = 595.28;
  const a4H = 841.89;

  for (let i = 0; i < pageCount; i++) {
    const img = images[i];
    const pageObjId = 3 + i * 3;
    const contentObjId = 4 + i * 3;
    const imageObjId = 5 + i * 3;

    const scale = Math.min(a4W / img.width, a4H / img.height);
    const drawW = (img.width * scale).toFixed(2);
    const drawH = (img.height * scale).toFixed(2);
    const drawX = ((a4W - Number(drawW)) / 2).toFixed(2);
    const drawY = ((a4H - Number(drawH)) / 2).toFixed(2);

    const contentStream = `q\n${drawW} 0 0 ${drawH} ${drawX} ${drawY} cm\n/Im0 Do\nQ\n`;

    // Page object
    offsets[pageObjId] = currentOffset;
    pushText(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ${a4W} ${a4H} ] /Resources << /XObject << /Im0 ${imageObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );

    // Content stream
    offsets[contentObjId] = currentOffset;
    pushText(
      `${contentObjId} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
    );

    // Image XObject
    offsets[imageObjId] = currentOffset;
    pushText(
      `${imageObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpegBytes.length} >>\nstream\n`
    );
    pushBytes(img.jpegBytes);
    pushText('\nendstream\nendobj\n');
  }

  const xrefOffset = currentOffset;
  const totalObjects = 2 + pageCount * 3 + 1;
  pushText(`xref\n0 ${totalObjects}\n`);
  pushText('0000000000 65535 f \n');
  for (let id = 1; id < totalObjects; id++) {
    const off = String(offsets[id] ?? 0).padStart(10, '0');
    pushText(`${off} 00000 n \n`);
  }
  pushText(`trailer\n<< /Size ${totalObjects} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const blobParts: BlobPart[] = chunks.map((u8) => {
    const copy = new Uint8Array(u8.byteLength);
    copy.set(u8);
    return copy.buffer;
  });
  return new Blob(blobParts, { type: 'application/pdf' });
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (ctx.measureText(word).width <= maxWidth) {
          current = word;
        } else {
          let slice = '';
          for (const ch of word) {
            if (ctx.measureText(slice + ch).width > maxWidth) {
              if (slice) lines.push(slice);
              slice = ch;
            } else {
              slice += ch;
            }
          }
          current = slice;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function renderTextNoteToPageDataUrls(note: MappeNote, mappeLabel: string): string[] {
  const width = 1240;
  const height = 1754;
  const marginX = 96;
  const contentW = width - marginX * 2;
  const dateLabel = new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(note.createdAt || Date.now()));

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = width;
  measureCanvas.height = height;
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) return [];

  mctx.font = '26px "Segoe UI", Arial, sans-serif';
  const bodyLines = wrapTextLines(mctx, note.content || '(Kein Textinhalt)', contentW);
  measureCanvas.width = 0;
  measureCanvas.height = 0;

  const lineHeight = 38;
  const firstPageStartY = 270;
  const nextPageStartY = 120;
  const bottomLimit = height - 110;

  const pages: string[] = [];
  let lineIndex = 0;
  let pageNum = 1;

  while (lineIndex < bodyLines.length || pageNum === 1) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) break;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    let y = pageNum === 1 ? firstPageStartY : nextPageStartY;

    if (pageNum === 1) {
      ctx.fillStyle = '#0284C7';
      ctx.font = '600 22px "Segoe UI", Arial, sans-serif';
      ctx.fillText(mappeLabel || '$coolZz.HooD Mein Ordner', marginX, 95);

      ctx.fillStyle = '#64748B';
      ctx.font = '20px "Segoe UI", Arial, sans-serif';
      ctx.fillText(dateLabel, width - marginX - ctx.measureText(dateLabel).width, 95);

      ctx.fillStyle = '#0F172A';
      ctx.font = '700 40px "Segoe UI", Arial, sans-serif';
      const titleLines = wrapTextLines(ctx, note.title || 'Notiz', contentW).slice(0, 2);
      let titleY = 152;
      for (const tl of titleLines) {
        ctx.fillText(tl, marginX, titleY);
        titleY += 48;
      }

      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(marginX, titleY + 4);
      ctx.lineTo(width - marginX, titleY + 4);
      ctx.stroke();

      y = titleY + 50;
    }

    ctx.fillStyle = '#1E293B';
    ctx.font = '26px "Segoe UI", Arial, sans-serif';
    while (lineIndex < bodyLines.length && y <= bottomLimit) {
      ctx.fillText(bodyLines[lineIndex], marginX, y);
      y += lineHeight;
      lineIndex++;
    }

    ctx.fillStyle = '#94A3B8';
    ctx.font = '18px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`Seite ${pageNum}`, marginX, height - 48);

    pages.push(canvas.toDataURL('image/jpeg', 0.92));
    canvas.width = 0;
    canvas.height = 0;
    pageNum++;
    if (lineIndex >= bodyLines.length) break;
  }

  return pages;
}

export async function exportDataUrlFile(
  dataUrl: string,
  baseFileName: string,
  extension = 'png'
): Promise<void> {
  if (!dataUrl) {
    throw new Error('Keine Exportdaten vorhanden.');
  }
  const cleanExt = extension.replace(/^\./, '').toLowerCase() || 'png';
  const bytes = dataUrlToUint8Array(dataUrl);
  const mime =
    cleanExt === 'jpg' || cleanExt === 'jpeg'
      ? 'image/jpeg'
      : cleanExt === 'pdf'
      ? 'application/pdf'
      : 'image/png';
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mime });
  await triggerBlobDownload(blob, `${sanitizeFileName(baseFileName)}.${cleanExt}`);
}

export async function exportImagesAsPdf(
  imageDataUrls: string[],
  baseFileName: string
): Promise<void> {
  const validUrls = imageDataUrls.filter((u) => typeof u === 'string' && u.startsWith('data:'));
  if (validUrls.length === 0) {
    throw new Error('Keine druckbaren Seiten für den PDF-Export gefunden.');
  }

  const normalized: NormalizedJpeg[] = [];
  for (const url of validUrls) {
    normalized.push(await normalizeImageDataUrlToJpeg(url));
  }

  const pdfBlob = buildPdfFromJpegs(normalized);
  await triggerBlobDownload(pdfBlob, `${sanitizeFileName(baseFileName)}.pdf`);
}

export async function exportMappeNoteAsPdf(
  note: MappeNote,
  mappeLabel: string
): Promise<void> {
  const allUrls: string[] = [];
  if (note.imageDataUrl) {
    allUrls.push(note.imageDataUrl);
  } else {
    allUrls.push(...renderTextNoteToPageDataUrls(note, mappeLabel));
  }
  if (Array.isArray(note.extraPageImages)) {
    for (const extraUrl of note.extraPageImages) {
      if (extraUrl && extraUrl.startsWith('data:')) {
        allUrls.push(extraUrl);
      }
    }
  }
  if (Array.isArray(note.attachedPages)) {
    for (const attached of note.attachedPages) {
      if (attached.thumbnailDataUrl && attached.thumbnailDataUrl.startsWith('data:')) {
        allUrls.push(attached.thumbnailDataUrl);
      }
    }
  }
  await exportImagesAsPdf(allUrls, `${mappeLabel}_${note.title || 'Blatt'}`);
}

export async function exportScannedDocBundleAsPdf(
  doc: ScannedDocRecord,
  titleOverride?: string,
  subjectOverride?: string
): Promise<void> {
  const title = (titleOverride ?? doc.title) || 'Arbeitsblatt';
  const subject = (subjectOverride ?? doc.subject) || 'Allgemein';
  const allUrls: string[] = [];

  const primaryImage = doc.annotatedImageDataUrl || doc.imageDataUrl;
  if (primaryImage && primaryImage.startsWith('data:')) {
    allUrls.push(primaryImage);
  }
  if (Array.isArray(doc.extraPages)) {
    for (const ep of doc.extraPages) {
      const epImg = ep.annotatedImageDataUrl || ep.imageDataUrl;
      if (epImg && epImg.startsWith('data:')) {
        allUrls.push(epImg);
      }
    }
  }
  if (allUrls.length === 0) {
    allUrls.push(
      ...renderTextNoteToPageDataUrls(
        {
          id: doc.id,
          title,
          content: doc.content || '',
          createdAt: doc.createdAt || Date.now(),
        },
        subject
      )
    );
  }
  if (Array.isArray(doc.attachedPages)) {
    for (const attached of doc.attachedPages) {
      if (attached.thumbnailDataUrl && attached.thumbnailDataUrl.startsWith('data:')) {
        allUrls.push(attached.thumbnailDataUrl);
      }
    }
  }
  await exportImagesAsPdf(allUrls, `${subject}_${title}`);
}

function isLightHexColor(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.65;
}

function darkenHexForCanvas(hex: string, factor = 0.25): string {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.slice(1) : '0284C7';
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * (1 - factor)));
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * (1 - factor)));
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * (1 - factor)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b
    .toString(16)
    .padStart(2, '0')}`;
}

function renderMappeCoverDataUrl(mappe: OrdnerMappe, mappeLabel: string): string | null {
  const width = 1240;
  const height = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const baseColor = /^#[0-9a-fA-F]{6}$/.test(mappe.color) ? mappe.color : '#0284C7';
  const spineColor = darkenHexForCanvas(baseColor, 0.24);
  const lightCover = isLightHexColor(baseColor);

  // Colored binder cover background
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, width, height);

  // Left spine rail
  ctx.fillStyle = spineColor;
  ctx.fillRect(0, 0, 128, height);

  // Crease shadow
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.fillRect(128, 0, 8, height);

  // Metallic binder rivets on spine
  for (const rivetY of [480, 1274]) {
    ctx.beginPath();
    ctx.arc(64, rivetY, 20, 0, Math.PI * 2);
    ctx.fillStyle = '#E2E8F0';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#64748B';
    ctx.stroke();
  }

  // Classic white paper label box (Beschriftungsfeld)
  const boxX = 240;
  const boxY = 390;
  const boxW = 840;
  const boxH = 540;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(boxX, boxY, boxW, boxH);
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 4;
  ctx.strokeRect(boxX, boxY, boxW, boxH);

  ctx.fillStyle = '#64748B';
  ctx.font = '600 24px "Segoe UI", Arial, sans-serif';
  ctx.fillText('$coolZz.HooD · Schulmappe', boxX + 56, boxY + 78);

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 54px "Segoe UI", Arial, sans-serif';
  const titleLines = wrapTextLines(ctx, mappeLabel || mappe.ce || 'Mappe', boxW - 112).slice(0, 2);
  let y = boxY + 160;
  for (const tl of titleLines) {
    ctx.fillText(tl, boxX + 56, y);
    y += 66;
  }

  // Ruled lines inside label
  const fields: [string, string][] = [
    ['Fach:', mappe.subject || mappe.ce || '—'],
    ['Lehrkraft:', mappe.teacher || '—'],
    [
      'Umfang:',
      `${mappe.notes.length} ${mappe.notes.length === 1 ? 'Blatt' : 'Blätter'}`,
    ],
  ];
  let rowY = boxY + 320;
  for (const [label, val] of fields) {
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(boxX + 56, rowY + 14);
    ctx.lineTo(boxX + boxW - 56, rowY + 14);
    ctx.stroke();

    ctx.fillStyle = '#64748B';
    ctx.font = '600 24px "Segoe UI", Arial, sans-serif';
    ctx.fillText(label, boxX + 56, rowY);

    ctx.fillStyle = '#1E293B';
    ctx.font = '600 28px "Segoe UI", Arial, sans-serif';
    ctx.fillText(val, boxX + 240, rowY);
    rowY += 68;
  }

  ctx.fillStyle = lightCover ? 'rgba(15,23,42,0.72)' : 'rgba(255,255,255,0.85)';
  ctx.font = '600 24px "Segoe UI", Arial, sans-serif';
  const dateStr = new Intl.DateTimeFormat('de-DE').format(new Date());
  ctx.fillText(`Exportiert am ${dateStr}`, 240, height - 120);

  const url = canvas.toDataURL('image/jpeg', 0.92);
  canvas.width = 0;
  canvas.height = 0;
  return url;
}

function renderMappeTocDataUrl(mappe: OrdnerMappe, mappeLabel: string): string | null {
  const width = 1240;
  const height = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#FFFDF9';
  ctx.fillRect(0, 0, width, height);

  // Left punch margin & red rule
  for (const hy of [440, 877, 1314]) {
    ctx.beginPath();
    ctx.arc(68, hy, 18, 0, Math.PI * 2);
    ctx.fillStyle = '#E2E8F0';
    ctx.fill();
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.strokeStyle = '#FCA5A5';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(154, 0);
  ctx.lineTo(154, height);
  ctx.stroke();

  const startX = 196;
  const rightX = width - 96;

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 48px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Inhaltsverzeichnis', startX, 150);

  ctx.fillStyle = '#64748B';
  ctx.font = '600 24px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`${mappeLabel} · ${mappe.subject || ''}`.trim(), startX, 200);

  let y = 290;
  const maxRows = 24;
  mappe.notes.slice(0, maxRows).forEach((note, idx) => {
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(startX, y + 14);
    ctx.lineTo(rightX, y + 14);
    ctx.stroke();

    const numStr = `${String(idx + 1).padStart(2, '0')}.`;
    ctx.fillStyle = '#64748B';
    ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
    ctx.fillText(numStr, startX, y);

    const dateStr = new Intl.DateTimeFormat('de-DE').format(new Date(note.createdAt || Date.now()));
    const pageStr = `Blatt ${idx + 1} · ${dateStr}`;
    ctx.font = '22px "Segoe UI", Arial, sans-serif';
    const pageStrW = ctx.measureText(pageStr).width;
    ctx.fillStyle = '#64748B';
    ctx.fillText(pageStr, rightX - pageStrW, y);

    const maxTitleW = rightX - startX - pageStrW - 90;
    ctx.fillStyle = '#0F172A';
    ctx.font = '600 25px "Segoe UI", Arial, sans-serif';
    let title = note.title || `Blatt ${idx + 1}`;
    while (title.length > 4 && ctx.measureText(title).width > maxTitleW) {
      title = `${title.slice(0, -2)}…`;
    }
    ctx.fillText(title, startX + 58, y);

    y += 54;
  });

  if (mappe.notes.length > maxRows) {
    ctx.fillStyle = '#64748B';
    ctx.font = 'italic 22px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`… und ${mappe.notes.length - maxRows} weitere Blätter`, startX, y + 16);
  }

  const url = canvas.toDataURL('image/jpeg', 0.92);
  canvas.width = 0;
  canvas.height = 0;
  return url;
}

export async function exportMappeAsPdf(
  mappe: OrdnerMappe,
  mappeLabel: string
): Promise<void> {
  if (mappe.notes.length === 0) {
    throw new Error('Diese Mappe enthält noch keine exportierbaren Blätter.');
  }
  const allPageUrls: string[] = [];
  const coverUrl = renderMappeCoverDataUrl(mappe, mappeLabel);
  if (coverUrl) allPageUrls.push(coverUrl);
  const tocUrl = renderMappeTocDataUrl(mappe, mappeLabel);
  if (tocUrl) allPageUrls.push(tocUrl);

  for (const note of mappe.notes) {
    if (note.imageDataUrl) {
      allPageUrls.push(note.imageDataUrl);
    } else {
      allPageUrls.push(...renderTextNoteToPageDataUrls(note, mappeLabel));
    }
    if (Array.isArray(note.extraPageImages)) {
      for (const extraUrl of note.extraPageImages) {
        if (extraUrl && extraUrl.startsWith('data:')) {
          allPageUrls.push(extraUrl);
        }
      }
    }
    if (Array.isArray(note.attachedPages)) {
      for (const attached of note.attachedPages) {
        if (attached.thumbnailDataUrl && attached.thumbnailDataUrl.startsWith('data:')) {
          allPageUrls.push(attached.thumbnailDataUrl);
        }
      }
    }
  }
  if (allPageUrls.length === 0) {
    throw new Error('Diese Mappe enthält noch keine exportierbaren Blätter.');
  }
  await exportImagesAsPdf(allPageUrls, `${mappeLabel}_Komplett`);
}

export async function exportMappeNoteAsWord(
  note: MappeNote,
  mappeLabel: string
): Promise<void> {
  const dateLabel = new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(note.createdAt || Date.now()));

  const htmlParagraphs = String(note.content || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (line.trim() ? `<p>${escapeHtml(line)}</p>` : '<p><br/></p>'))
    .join('\n');

  const docHtml = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(note.title || 'Notiz')}</title>
<style>
  body { font-family: "Calibri", "Segoe UI", Arial, sans-serif; color: #0f172a; margin: 2.2cm; line-height: 1.5; }
  .meta { color: #0284c7; font-size: 10pt; font-weight: 600; margin-bottom: 6pt; }
  .date { color: #64748b; font-size: 9.5pt; margin-bottom: 14pt; }
  h1 { font-size: 18pt; margin: 0 0 12pt 0; border-bottom: 1pt solid #e2e8f0; padding-bottom: 6pt; }
  p { font-size: 11.5pt; margin: 0 0 6pt 0; }
</style>
</head>
<body>
  <div class="meta">${escapeHtml(mappeLabel || '$coolZz.HooD Mein Ordner')}</div>
  <div class="date">${escapeHtml(dateLabel)}</div>
  <h1>${escapeHtml(note.title || 'Notiz')}</h1>
  ${htmlParagraphs}
</body>
</html>`;

  const blob = new Blob(['\uFEFF', docHtml], {
    type: 'application/msword;charset=utf-8',
  });
  await triggerBlobDownload(blob, `${sanitizeFileName(`${mappeLabel}_${note.title || 'Notiz'}`)}.doc`);
}

export interface HomeworkDocExportInput {
  title: string;
  subject?: string;
  ce?: string;
  dueDate?: string;
  dueTime?: string;
  bodyText: string;
  summary?: string;
  createdAt?: number;
}

function formatDeDateLabel(isoDate?: string, fallbackTs?: number): string {
  if (isoDate && /^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    const [y, m, d] = isoDate.split('-');
    return `${d}.${m}.${y}`;
  }
  return new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(fallbackTs || Date.now()));
}

export function buildHomeworkWordDocFileName(title: string, subject?: string): string {
  const base = subject ? `${subject}_${title || 'Hausaufgabe'}` : title || 'Hausaufgabe';
  return `${sanitizeFileName(base, 'Hausaufgabe')}.doc`;
}

export function buildHomeworkWordDocBlob(input: HomeworkDocExportInput): Blob {
  const dueLabel = input.dueDate
    ? `Abgabe: ${formatDeDateLabel(input.dueDate)}${input.dueTime ? ` um ${input.dueTime} Uhr` : ''}`
    : `Erstellt am ${formatDeDateLabel(undefined, input.createdAt)}`;
  const subjectLabel = [input.ce, input.subject].filter(Boolean).join(' · ') || 'Hausaufgabe';

  const lines = String(input.bodyText || '')
    .replace(/\r\n/g, '\n')
    .split('\n');

  const bodyHtml = lines
    .map((rawLine) => {
      const line = rawLine.trim();
      if (!line) return '<p><br/></p>';
      if (/^(#{1,3}\s+|Aufgabe\s+\d+|Lösung|Antwort|Zusammenfassung)/i.test(line)) {
        const clean = line.replace(/^#{1,3}\s+/, '');
        return `<h2>${escapeHtml(clean)}</h2>`;
      }
      if (/^[-•*]\s+/.test(line)) {
        return `<p class="bullet">• ${escapeHtml(line.replace(/^[-•*]\s+/, ''))}</p>`;
      }
      return `<p>${escapeHtml(line)}</p>`;
    })
    .join('\n');

  const summaryHtml = input.summary
    ? `<div class="summary"><strong>Kurzübersicht:</strong> ${escapeHtml(input.summary)}</div>`
    : '';

  const docHtml = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(input.title || 'Hausaufgabe')}</title>
<style>
  body { font-family: "Calibri", "Segoe UI", Arial, sans-serif; color: #0f172a; margin: 2.1cm; line-height: 1.55; }
  .brand { color: #0284c7; font-size: 9.5pt; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; margin-bottom: 4pt; }
  .meta { color: #475569; font-size: 10pt; margin-bottom: 12pt; }
  h1 { font-size: 19pt; margin: 0 0 8pt 0; border-bottom: 1.5pt solid #0284c7; padding-bottom: 6pt; color: #0f172a; }
  h2 { font-size: 12.5pt; margin: 14pt 0 5pt 0; color: #0369a1; }
  p { font-size: 11pt; margin: 0 0 6pt 0; }
  p.bullet { padding-left: 14pt; }
  .summary { background: #f0f9ff; border-left: 3pt solid #0284c7; padding: 8pt 12pt; margin: 10pt 0 14pt 0; font-size: 10.5pt; color: #0c4a6e; }
</style>
</head>
<body>
  <div class="brand">$coolZz.HooD · Automatische KI-Hausaufgaben</div>
  <h1>${escapeHtml(input.title || 'Hausaufgabe')}</h1>
  <div class="meta">${escapeHtml(subjectLabel)} &nbsp;|&nbsp; ${escapeHtml(dueLabel)}</div>
  ${summaryHtml}
  ${bodyHtml}
</body>
</html>`;

  return new Blob(['\uFEFF', docHtml], {
    type: 'application/msword;charset=utf-8',
  });
}

export async function exportHomeworkSolutionAsWord(
  input: HomeworkDocExportInput
): Promise<void> {
  const blob = buildHomeworkWordDocBlob(input);
  const fileName = buildHomeworkWordDocFileName(input.title, input.subject);
  await triggerBlobDownload(blob, fileName);
}

export function renderHomeworkDocPreviewDataUrl(
  input: HomeworkDocExportInput
): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const width = 1100;
  const height = 1556;
  const marginX = 84;
  const contentW = width - marginX * 2;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  // Crisp paper background + subtle outer border
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Top studio accent strip
  const grad = ctx.createLinearGradient(0, 0, width, 0);
  grad.addColorStop(0, '#0284C7');
  grad.addColorStop(0.65, '#06B6D4');
  grad.addColorStop(1, '#F59E0B');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, 16);

  // Header metadata row
  ctx.fillStyle = '#0284C7';
  ctx.font = '700 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText('$coolZz.HooD · HAUSAUFGABEN (.DOC)', marginX, 74);

  const dueStr = input.dueDate
    ? `Abgabe: ${formatDeDateLabel(input.dueDate)}${input.dueTime ? ` · ${input.dueTime}` : ''}`
    : formatDeDateLabel(undefined, input.createdAt);

  ctx.font = '600 19px "Segoe UI", Arial, sans-serif';
  const badgeW = ctx.measureText(dueStr).width + 32;
  const badgeX = width - marginX - badgeW;
  ctx.fillStyle = '#E0F2FE';
  ctx.fillRect(badgeX, 46, badgeW, 38);
  ctx.fillStyle = '#0369A1';
  ctx.fillText(dueStr, badgeX + 16, 72);

  // Subject kicker
  const subjectText = [input.ce, input.subject].filter(Boolean).join(' · ') || 'Allgemein';
  ctx.fillStyle = '#64748B';
  ctx.font = '600 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText(subjectText, marginX, 114);

  // Title
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 36px "Segoe UI", Arial, sans-serif';
  const titleLines = wrapTextLines(ctx, input.title || 'Hausaufgabe', contentW).slice(0, 2);
  let y = 162;
  for (const tl of titleLines) {
    ctx.fillText(tl, marginX, y);
    y += 44;
  }

  // Divider
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(marginX, y + 4);
  ctx.lineTo(width - marginX, y + 4);
  ctx.stroke();
  y += 34;

  // Optional summary callout
  if (input.summary && input.summary.trim()) {
    ctx.font = '600 21px "Segoe UI", Arial, sans-serif';
    const sumLines = wrapTextLines(ctx, input.summary.trim(), contentW - 44).slice(0, 3);
    const boxH = 28 + sumLines.length * 30;
    ctx.fillStyle = '#F0F9FF';
    ctx.fillRect(marginX, y - 16, contentW, boxH);
    ctx.fillStyle = '#0284C7';
    ctx.fillRect(marginX, y - 16, 6, boxH);
    ctx.fillStyle = '#0C4A6E';
    let sy = y + 12;
    for (const sl of sumLines) {
      ctx.fillText(sl, marginX + 22, sy);
      sy += 30;
    }
    y += boxH + 14;
  }

  // Structured body rendering
  const rawParagraphs = String(input.bodyText || '(Kein Inhalt)')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const bottomLimit = height - 88;
  let truncated = false;

  for (const rawLine of rawParagraphs) {
    if (y > bottomLimit) {
      truncated = true;
      break;
    }
    const line = rawLine.trim();
    if (!line) {
      y += 16;
      continue;
    }

    const isHeading = /^(#{1,3}\s+|Aufgabe\s+\d+|Lösung|Antwort|Ergebnis|Schritt\s+\d+)/i.test(
      line
    );
    const isBullet = /^[-•*]\s+/.test(line);
    const displayLine = isHeading
      ? line.replace(/^#{1,3}\s+/, '')
      : isBullet
      ? `• ${line.replace(/^[-•*]\s+/, '')}`
      : line;

    const indent = isBullet ? 22 : 0;
    if (isHeading) {
      y += 8;
      ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
      ctx.fillStyle = '#0369A1';
    } else {
      ctx.font = '22px "Segoe UI", Arial, sans-serif';
      ctx.fillStyle = '#1E293B';
    }

    const wrapped = wrapTextLines(ctx, displayLine, contentW - indent);
    const stepH = isHeading ? 33 : 31;
    for (const wl of wrapped) {
      if (y > bottomLimit) {
        truncated = true;
        break;
      }
      ctx.fillText(wl, marginX + indent, y);
      y += stepH;
    }
    if (isHeading) y += 4;
  }

  if (truncated) {
    ctx.fillStyle = '#64748B';
    ctx.font = 'italic 19px "Segoe UI", Arial, sans-serif';
    ctx.fillText('… vollständiger Text im .DOC Dokument enthalten', marginX, height - 60);
  }

  // Footer
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(marginX, height - 48);
  ctx.lineTo(width - marginX, height - 48);
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = '600 17px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Word-Dokument (.doc) · Direkt als Bild angezeigt in $coolZz.HooD', marginX, height - 22);

  const out = canvas.toDataURL('image/jpeg', 0.88);
  canvas.width = 0;
  canvas.height = 0;
  return out;
}

