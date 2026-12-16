import type { Notebook, NotebookPage, Stroke, WorksheetNoteBox } from '../types/os';

export function drawNormalizedWorksheetStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  canvasWidth: number,
  canvasHeight: number
): void {
  if (!stroke.points || stroke.points.length === 0) return;

  const scaleX = canvasWidth / 1000;
  const scaleY = canvasHeight / 1000;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = stroke.color;

  if (stroke.tool === 'highlighter') {
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = 0.36;
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  ctx.lineWidth = Math.max(1.2, stroke.width * scaleX);

  const pts = stroke.points;
  if (stroke.tool === 'line' && pts.length >= 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    ctx.beginPath();
    ctx.moveTo(first.x * scaleX, first.y * scaleY);
    ctx.lineTo(last.x * scaleX, last.y * scaleY);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(
      pts[0].x * scaleX,
      pts[0].y * scaleY,
      Math.max(1, ctx.lineWidth / 2),
      0,
      Math.PI * 2
    );
    ctx.fillStyle = stroke.color;
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x * scaleX, pts[0].y * scaleY);
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = ((pts[i].x + pts[i + 1].x) / 2) * scaleX;
    const midY = ((pts[i].y + pts[i + 1].y) / 2) * scaleY;
    ctx.quadraticCurveTo(pts[i].x * scaleX, pts[i].y * scaleY, midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x * scaleX, last.y * scaleY);
  ctx.stroke();
  ctx.restore();
}

export async function renderAnnotatedWorksheetToDataUrl(
  baseImageDataUrl: string,
  strokes: Stroke[] = [],
  notes: WorksheetNoteBox[] = []
): Promise<string | undefined> {
  if (!baseImageDataUrl) return undefined;
  if (strokes.length === 0 && notes.length === 0) {
    return baseImageDataUrl;
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Arbeitsblatt-Bild konnte nicht geladen werden.'));
    el.src = baseImageDataUrl;
  });

  const naturalW = img.naturalWidth || img.width || 1200;
  const naturalH = img.naturalHeight || img.height || 1600;
  const maxDim = 1400;
  let width = naturalW;
  let height = naturalH;
  if (width > maxDim || height > maxDim) {
    const ratio = Math.min(maxDim / width, maxDim / height);
    width = Math.max(1, Math.round(width * ratio));
    height = Math.max(1, Math.round(height * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return baseImageDataUrl;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  // Highlighters underneath opaque ink
  for (const s of strokes) {
    if (s.tool === 'highlighter') {
      drawNormalizedWorksheetStroke(ctx, s, width, height);
    }
  }
  for (const s of strokes) {
    if (s.tool !== 'highlighter') {
      drawNormalizedWorksheetStroke(ctx, s, width, height);
    }
  }

  // Typed answers / text boxes placed directly onto the 1:1 worksheet
  const scaleX = width / 1000;
  const scaleY = height / 1000;
  for (const box of notes) {
    const trimmed = String(box.text || '').trim();
    if (!trimmed) continue;
    const fontPx = Math.max(12, Math.round((box.fontSize || 24) * scaleX));
    ctx.save();
    ctx.font = `600 ${fontPx}px "Segoe UI", Arial, sans-serif`;
    ctx.textBaseline = 'top';
    const lines = trimmed.split('\n');
    const lineHeight = fontPx * 1.28;
    const x = box.x * scaleX;
    const y = box.y * scaleY;

    // Subtle crisp paper-tint halo so handwriting text remains legible over dark lines
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    const maxLineW = lines.reduce((acc, line) => Math.max(acc, ctx.measureText(line).width), 0);
    ctx.fillRect(x - 4 * scaleX, y - 2 * scaleX, maxLineW + 8 * scaleX, lines.length * lineHeight + 4 * scaleX);

    ctx.fillStyle = box.color || '#0F172A';
    lines.forEach((line, idx) => {
      ctx.fillText(line, x, y + idx * lineHeight);
    });
    ctx.restore();
  }

  const outputUrl = canvas.toDataURL('image/jpeg', 0.86);
  canvas.width = 0;
  canvas.height = 0;
  return outputUrl;
}

export interface RankedCollegeblockPage {
  notebook: Notebook;
  page: NotebookPage;
  score: number;
  isMatch: boolean;
  matchReason: string;
}

function tokenizeKeywords(raw: string): string[] {
  const stopWords = new Set([
    'und',
    'der',
    'die',
    'das',
    'mit',
    'von',
    'für',
    'auf',
    'aus',
    'zum',
    'zur',
    'blatt',
    'arbeitsblatt',
    'seite',
    'scan',
    'allgemein',
    'ohne',
    'lehrkraft',
    'notiz',
    'fach',
  ]);
  const normalized = String(raw || '')
    .toLowerCase()
    .replace(/ce[\s_-]*0*(\d+)/g, 'ce$1')
    .replace(/[^a-z0-9äöüß]+/g, ' ');
  return Array.from(
    new Set(
      normalized
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2 && !stopWords.has(t))
    )
  );
}

export function rankCollegeblockPagesForWorksheet(
  worksheetTitle: string,
  worksheetSubject: string,
  notebooks: Notebook[],
  pages: NotebookPage[]
): RankedCollegeblockPage[] {
  const safeNotebooks = Array.isArray(notebooks)
    ? notebooks.filter((nb): nb is Notebook => Boolean(nb && typeof nb.id === 'string' && nb.id))
    : [];
  const safePages = Array.isArray(pages)
    ? pages.filter((p): p is NotebookPage => Boolean(p && typeof p.id === 'string' && p.id))
    : [];
  const nbMap = new Map(safeNotebooks.map((nb) => [nb.id, nb]));
  const docTokens = tokenizeKeywords(`${worksheetSubject || ''} ${worksheetTitle || ''}`);
  const subjectLower = String(worksheetSubject || '').trim().toLowerCase();

  const ranked: RankedCollegeblockPage[] = [];
  for (const page of safePages) {
    const nb = nbMap.get(page.notebookId);
    if (!nb) continue;

    const nbName = typeof nb.name === 'string' && nb.name ? nb.name : 'Collegeblock';
    const pageTitle = typeof page.title === 'string' ? page.title : '';
    const nbTokens = tokenizeKeywords(nbName);
    const pageTokens = tokenizeKeywords(pageTitle);
    const nbLower = nbName.toLowerCase();
    const pageLower = pageTitle.toLowerCase();

    let score = 0;
    const reasons: string[] = [];

    if (
      subjectLower &&
      subjectLower !== 'allgemein' &&
      (nbLower.includes(subjectLower) || subjectLower.includes(nbLower))
    ) {
      score += 50;
      reasons.push(nbName);
    }

    for (const token of docTokens) {
      if (nbTokens.includes(token) || nbLower.includes(token)) {
        score += 24;
        if (!reasons.includes(nbName)) reasons.push(nbName);
      }
      if (pageTokens.includes(token) || pageLower.includes(token)) {
        score += 18;
        if (pageTitle && !reasons.includes(pageTitle)) reasons.push(pageTitle);
      }
    }

    const strokeCount = Array.isArray(page.strokes) ? page.strokes.length : 0;
    const hasContent = strokeCount > 0 || Boolean(page.thumbnailDataUrl);
    if (hasContent) {
      score += 2;
    }

    ranked.push({
      notebook: nb,
      page,
      score,
      isMatch: score >= 18,
      matchReason:
        reasons.length > 0
          ? `Passend zu ${reasons.slice(0, 2).join(' · ')}`
          : `${nbName} · Seite ${page.pageNumber || 1}`,
    });
  }

  return ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.page.updatedAt || 0) - (a.page.updatedAt || 0);
  });
}
