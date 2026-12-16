import PptxGenJS from 'pptxgenjs';
import { exportImagesAsPdf, triggerBlobDownload } from './docExport';
import type { GroupPresentation } from '../types/os';

function stripHexHash(hex: string): string {
  const clean = String(hex || '').replace('#', '').trim();
  return /^[0-9a-fA-F]{6}$/.test(clean) ? clean.toUpperCase() : '0284C7';
}

function sanitizeFileBase(raw: string): string {
  return (
    String(raw || 'Gruppenarbeit')
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\s+/g, '_')
      .slice(0, 72) || 'Gruppenarbeit'
  );
}

export async function buildGroupPresentationPptxBlob(
  deck: GroupPresentation
): Promise<Blob> {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in
  pptx.author = '$coolZz.HooD Gruppenarbeit';
  pptx.subject = deck.subject || 'Präsentation';
  pptx.title = deck.title || 'Gruppenpräsentation';

  const members = deck.members.length > 0
    ? deck.members
    : [{ id: 'm0', name: 'Person 1', color: '#0284C7' }];

  // Build slide assignments per member for overview
  const slideNumsByMember = new Map<number, number[]>();
  members.forEach((_, idx) => slideNumsByMember.set(idx, []));
  deck.slides.forEach((s, idx) => {
    const safeIdx = s.speakerIndex % members.length;
    slideNumsByMember.get(safeIdx)?.push(idx + 2);
  });

  // SLIDE 1: Cover + Color-Coded Speaker Overview
  const cover = pptx.addSlide();
  cover.background = { color: 'F8FAFC' };

  cover.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 0,
    w: 13.333,
    h: 0.16,
    fill: { color: '0F172A' },
    line: { color: '0F172A' },
  });

  cover.addText(deck.subject ? deck.subject.toUpperCase() : 'GRUPPENARBEIT', {
    x: 0.8,
    y: 0.65,
    w: 11.7,
    h: 0.4,
    fontSize: 13,
    bold: true,
    color: '0284C7',
    fontFace: 'Segoe UI',
  });

  cover.addText(deck.title || 'Gruppenpräsentation', {
    x: 0.8,
    y: 1.1,
    w: 11.7,
    h: 1.4,
    fontSize: 34,
    bold: true,
    color: '0F172A',
    fontFace: 'Segoe UI',
    valign: 'top',
  });

  cover.addText(
    `Aufteilung auf ${members.length} Personen · ${deck.slides.length} Inhaltsfolien · Farbmarkiert inkl. Vortragstexten in den Sprechernotizen`,
    {
      x: 0.8,
      y: 2.55,
      w: 11.7,
      h: 0.45,
      fontSize: 13,
      color: '475569',
      fontFace: 'Segoe UI',
    }
  );

  // Speaker color legend cards on Cover
  const cols = Math.min(4, members.length);
  const gap = 0.25;
  const totalW = 11.733;
  const cardW = (totalW - gap * (cols - 1)) / cols;

  members.forEach((member, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = 0.8 + col * (cardW + gap);
    const y = 3.35 + row * 1.65;
    const hex = stripHexHash(member.color);
    const assigned = slideNumsByMember.get(idx) || [];

    cover.addShape(pptx.ShapeType.roundRect, {
      x,
      y,
      w: cardW,
      h: 1.42,
      rectRadius: 0.08,
      fill: { color: 'FFFFFF' },
      line: { color: hex, width: 2 },
    });

    cover.addShape(pptx.ShapeType.rect, {
      x,
      y,
      w: cardW,
      h: 0.42,
      fill: { color: hex },
      line: { color: hex },
    });

    cover.addText(member.name || `Person ${idx + 1}`, {
      x: x + 0.14,
      y: y + 0.05,
      w: cardW - 0.28,
      h: 0.32,
      fontSize: 12,
      bold: true,
      color: 'FFFFFF',
      fontFace: 'Segoe UI',
    });

    cover.addText(
      assigned.length > 0
        ? `Folien: ${assigned.join(', ')}\n(${assigned.length} ${assigned.length === 1 ? 'Folie' : 'Folien'})`
        : 'Keine Folie zugewiesen',
      {
        x: x + 0.14,
        y: y + 0.54,
        w: cardW - 0.28,
        h: 0.78,
        fontSize: 11,
        color: '334155',
        fontFace: 'Segoe UI',
        valign: 'top',
      }
    );
  });

  cover.addNotes(
    `Präsentationsübersicht: ${deck.title}\nGruppengröße: ${members.length} Personen.\n` +
      members
        .map((m, i) => `- ${m.name}: Folien ${(slideNumsByMember.get(i) || []).join(', ')}`)
        .join('\n')
  );

  // CONTENT SLIDES 2..N
  deck.slides.forEach((slideData, idx) => {
    const speakerIdx = slideData.speakerIndex % members.length;
    const speaker = members[speakerIdx] || members[0];
    const hex = stripHexHash(speaker.color);

    const slide = pptx.addSlide();
    slide.background = { color: 'FFFFFF' };

    // Top color bar identifying speaker
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 13.333,
      h: 0.18,
      fill: { color: hex },
      line: { color: hex },
    });

    // Left thin color rail
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0.18,
      w: 0.18,
      h: 7.32,
      fill: { color: hex },
      line: { color: hex },
    });

    // Speaker badge top-right
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 9.4,
      y: 0.42,
      w: 3.35,
      h: 0.48,
      rectRadius: 0.1,
      fill: { color: hex },
      line: { color: hex },
    });

    slide.addText(`Vortrag: ${speaker.name}`, {
      x: 9.5,
      y: 0.46,
      w: 3.15,
      h: 0.4,
      fontSize: 12,
      bold: true,
      color: 'FFFFFF',
      align: 'center',
      valign: 'middle',
      fontFace: 'Segoe UI',
    });

    // Subject / slide counter eyebrow
    slide.addText(`${deck.subject || 'Präsentation'} · Folie ${idx + 2} von ${deck.slides.length + 1}`, {
      x: 0.72,
      y: 0.46,
      w: 8.3,
      h: 0.35,
      fontSize: 11,
      bold: true,
      color: hex,
      fontFace: 'Segoe UI',
    });

    // Slide title
    slide.addText(slideData.title || `Thema ${idx + 1}`, {
      x: 0.72,
      y: 0.9,
      w: 12.0,
      h: 0.85,
      fontSize: 26,
      bold: true,
      color: '0F172A',
      fontFace: 'Segoe UI',
    });

    if (slideData.subtitle) {
      slide.addText(slideData.subtitle, {
        x: 0.72,
        y: 1.72,
        w: 12.0,
        h: 0.4,
        fontSize: 14,
        color: '475569',
        fontFace: 'Segoe UI',
      });
    }

    // Divider line
    slide.addShape(pptx.ShapeType.rect, {
      x: 0.72,
      y: slideData.subtitle ? 2.2 : 1.85,
      w: 11.9,
      h: 0.02,
      fill: { color: 'E2E8F0' },
      line: { color: 'E2E8F0' },
    });

    // Bullet points card
    const bulletsY = slideData.subtitle ? 2.45 : 2.15;
    const bullets = slideData.bullets.filter((b) => b.trim().length > 0);

    if (bullets.length > 0) {
      const bulletItems = bullets.map((b) => ({
        text: b.trim(),
        options: {
          bullet: { code: '2022', color: hex },
          paraSpaceAfter: 12,
          color: '1E293B',
          fontSize: 17,
          fontFace: 'Segoe UI',
        },
      }));
      slide.addText(bulletItems, {
        x: 0.75,
        y: bulletsY,
        w: 11.8,
        h: 4.15,
        valign: 'top',
      });
    }

    if (slideData.visualHint) {
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 0.72,
        y: 6.42,
        w: 11.9,
        h: 0.5,
        rectRadius: 0.06,
        fill: { color: 'F8FAFC' },
        line: { color: 'CBD5E1', width: 1 },
      });
      slide.addText(`Visualisierungs-Tipp: ${slideData.visualHint}`, {
        x: 0.9,
        y: 6.46,
        w: 11.5,
        h: 0.42,
        fontSize: 11,
        italic: true,
        color: '475569',
        valign: 'middle',
        fontFace: 'Segoe UI',
      });
    }

    // Footer
    slide.addText(`${deck.title} · Sprecher: ${speaker.name}`, {
      x: 0.72,
      y: 7.04,
      w: 11.9,
      h: 0.3,
      fontSize: 10,
      color: '94A3B8',
      fontFace: 'Segoe UI',
    });

    // Speaker notes with Beispieltext zum Vorlesen
    slide.addNotes(
      `[Sprecher: ${speaker.name}]\n\nBeispieltext zum Vorlesen:\n${slideData.speechText || ''}`
    );
  });

  const out = await pptx.write({ outputType: 'blob' });
  if (out instanceof Blob) {
    return out;
  }
  return new Blob([out as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  });
}

export async function downloadGroupPresentationAsPptx(
  deck: GroupPresentation
): Promise<void> {
  const blob = await buildGroupPresentationPptxBlob(deck);
  await triggerBlobDownload(blob, `${sanitizeFileBase(deck.title)}.pptx`);
}

function wrapLines(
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
    for (const w of words) {
      const cand = current ? `${current} ${w}` : w;
      if (ctx.measureText(cand).width <= maxWidth) {
        current = cand;
      } else {
        if (current) lines.push(current);
        current = w;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

export async function exportGroupPresentationAsPdf(
  deck: GroupPresentation
): Promise<void> {
  const pageUrls: string[] = [];
  const members = deck.members.length > 0
    ? deck.members
    : [{ id: 'm0', name: 'Person 1', color: '#0284C7' }];

  for (let i = 0; i < deck.slides.length; i++) {
    const s = deck.slides[i];
    const speaker = members[s.speakerIndex % members.length] || members[0];
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 1130;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Top color bar
    ctx.fillStyle = speaker.color || '#0284C7';
    ctx.fillRect(0, 0, canvas.width, 22);
    ctx.fillRect(0, 0, 22, canvas.height);

    // Speaker badge
    ctx.fillStyle = speaker.color || '#0284C7';
    ctx.fillRect(1140, 56, 390, 56);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`Vortrag: ${speaker.name}`.slice(0, 28), 1165, 92);

    // Header & Title
    ctx.fillStyle = '#64748B';
    ctx.font = '600 22px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`${deck.title} · Folie ${i + 1}/${deck.slides.length}`, 72, 90);

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 44px "Segoe UI", Arial, sans-serif';
    const titleLines = wrapLines(ctx, s.title, 1020).slice(0, 2);
    let y = 165;
    for (const tl of titleLines) {
      ctx.fillText(tl, 72, y);
      y += 54;
    }

    // Bullets
    y += 18;
    ctx.font = '28px "Segoe UI", Arial, sans-serif';
    for (const b of s.bullets.slice(0, 6)) {
      const bLines = wrapLines(ctx, `• ${b}`, 1420);
      for (const bl of bLines) {
        if (y > 620) break;
        ctx.fillStyle = '#1E293B';
        ctx.fillText(bl, 72, y);
        y += 40;
      }
      y += 8;
    }

    // Speech text box at bottom
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(68, 670, 1464, 395);
    ctx.strokeStyle = speaker.color || '#CBD5E1';
    ctx.lineWidth = 3;
    ctx.strokeRect(68, 670, 1464, 395);

    ctx.fillStyle = speaker.color || '#0284C7';
    ctx.font = '700 22px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`BEISPIELTEXT ZUM VORLESEN (${speaker.name})`, 96, 715);

    ctx.fillStyle = '#334155';
    ctx.font = '24px "Segoe UI", Arial, sans-serif';
    const speechLines = wrapLines(ctx, s.speechText || '', 1400).slice(0, 9);
    let sy = 762;
    for (const sl of speechLines) {
      ctx.fillText(sl, 96, sy);
      sy += 34;
    }

    pageUrls.push(canvas.toDataURL('image/jpeg', 0.9));
    canvas.width = 0;
    canvas.height = 0;
  }

  await exportImagesAsPdf(pageUrls, `${sanitizeFileBase(deck.title)}_Vortragsskript`);
}
