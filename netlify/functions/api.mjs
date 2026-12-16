import { getStore } from '@netlify/blobs';
import { GoogleGenAI, Type } from '@google/genai';

const CURRENT_APP_VERSION = '2.0.0-alpha';
const PAIR_TTL_MS = 10 * 60 * 1000;
const MAX_DOCS_PER_CHANNEL = 30;
const MAX_STORE_BYTES = 4_200_000;

const memoryStore = new Map();

function createStoreClient() {
  try {
    const store = getStore({ name: 'lernos-live-sync', consistency: 'strong' });
    return {
      async getJson(key, fallback) {
        try {
          const val = await store.get(key, { type: 'json' });
          return val ?? fallback;
        } catch {
          return memoryStore.has(key) ? memoryStore.get(key) : fallback;
        }
      },
      async setJson(key, value) {
        memoryStore.set(key, value);
        try {
          await store.setJSON(key, value);
        } catch {
          // keep memoryStore fallback when running outside Netlify Blobs runtime
        }
      },
    };
  } catch {
    return {
      async getJson(key, fallback) {
        return memoryStore.has(key) ? memoryStore.get(key) : fallback;
      },
      async setJson(key, value) {
        memoryStore.set(key, value);
      },
    };
  }
}

const kv = createStoreClient();

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Cache-Control': 'no-store',
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function normalizeChannel(raw) {
  return (
    String(raw || 'pfa-26-27b')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9@._-]/g, '') || 'pfa-26-27b'
  );
}

function getChannelKey(prefix, channel) {
  const safe = normalizeChannel(channel).replace(/[^a-z0-9._-]/g, '_');
  return `${prefix}-${safe}`;
}

function prunePairRequests(list) {
  if (!Array.isArray(list)) return [];
  const cutoff = Date.now() - PAIR_TTL_MS;
  return list
    .filter((item) => item && typeof item.updatedAt === 'number' && item.updatedAt >= cutoff)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 12);
}

function trimDocsToBudget(docs) {
  const next = docs.slice(0, MAX_DOCS_PER_CHANNEL);
  while (next.length > 1 && JSON.stringify(next).length > MAX_STORE_BYTES) {
    next.pop();
  }
  return next;
}

function safeParseModelJson(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned || '{}');
}

async function readBodyJson(req) {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

export default async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(req.url);
  let routePath = url.pathname;
  if (routePath.startsWith('/.netlify/functions/api')) {
    routePath = '/api' + routePath.slice('/.netlify/functions/api'.length);
  }
  if (!routePath.startsWith('/api')) {
    routePath = '/api' + (routePath.startsWith('/') ? routePath : `/${routePath}`);
  }

  // Health check
  if (req.method === 'GET' && routePath === '/api/health') {
    return jsonResponse({
      ok: true,
      version: CURRENT_APP_VERSION,
      transport: 'poll',
      liveSync: true,
    });
  }

  if (req.method === 'GET' && routePath === '/api/app/version') {
    return jsonResponse({
      ok: true,
      webVersion: CURRENT_APP_VERSION,
      minSupportedVersion: '1.0.5',
      apks: {},
    });
  }

  // Live Pairing
  if (req.method === 'GET' && routePath === '/api/live-sync/pair/status') {
    const channel = normalizeChannel(url.searchParams.get('channel'));
    const list = await kv.getJson(getChannelKey('pair', channel), []);
    const pruned = prunePairRequests(list);
    return jsonResponse({ ok: true, channel, requests: pruned.slice(0, 10) });
  }

  if (req.method === 'POST' && routePath === '/api/live-sync/pair') {
    const body = await readBodyJson(req);
    const channel = normalizeChannel(body.channel);
    const validDev = (d) =>
      d === 'tablet' || d === 'scanner' || d === 'watch' ? d : 'smartphone';
    const requestId =
      typeof body.requestId === 'string' && body.requestId.trim()
        ? body.requestId.trim().slice(0, 80)
        : `pair_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const nowTs = Date.now();
    const request = {
      requestId,
      channel,
      fromDevice: validDev(body.fromDevice),
      targetDevice: validDev(body.targetDevice),
      deviceLabel: String(body.deviceLabel || 'LernOS Gerät').trim().slice(0, 80),
      status: 'pending',
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    const existing = prunePairRequests(await kv.getJson(getChannelKey('pair', channel), []));
    const next = [request, ...existing.filter((r) => r.requestId !== requestId)].slice(0, 12);
    await kv.setJson(getChannelKey('pair', channel), next);
    return jsonResponse({ ok: true, request });
  }

  if (req.method === 'POST' && routePath === '/api/live-sync/pair/respond') {
    const body = await readBodyJson(req);
    const channel = normalizeChannel(body.channel);
    const requestId = String(body.requestId || '').trim();
    if (!requestId) {
      return jsonResponse({ error: 'Ungültige Kopplungs-ID.' }, 400);
    }

    const existing = prunePairRequests(await kv.getJson(getChannelKey('pair', channel), []));
    const prev = existing.find((r) => r.requestId === requestId);
    const nowTs = Date.now();
    const updated = prev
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

    const next = [updated, ...existing.filter((r) => r.requestId !== requestId)].slice(0, 12);
    await kv.setJson(getChannelKey('pair', channel), next);
    return jsonResponse({ ok: true, request: updated });
  }

  // Live Docs
  if (req.method === 'GET' && routePath === '/api/live-docs/list') {
    const channel = normalizeChannel(url.searchParams.get('channel'));
    const docs = await kv.getJson(getChannelKey('docs', channel), []);
    return jsonResponse({ docs: Array.isArray(docs) ? docs : [] });
  }

  if (req.method === 'POST' && routePath === '/api/live-docs/publish') {
    const body = await readBodyJson(req);
    const channel = normalizeChannel(body.channel);
    if (!body.id || !body.title) {
      return jsonResponse({ error: 'Ungültige Dokumentdaten.' }, 400);
    }

    const doc = {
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
        typeof body.solutionImageDataUrl === 'string' ? body.solutionImageDataUrl : undefined,
      docFileName: typeof body.docFileName === 'string' ? body.docFileName : undefined,
      dueDate: typeof body.dueDate === 'string' ? body.dueDate : undefined,
      linkedHomeworkId:
        typeof body.linkedHomeworkId === 'string' ? body.linkedHomeworkId : undefined,
      sourceDevice: body.sourceDevice || 'smartphone',
      syncStatus: body.syncStatus || (body.googleDocId ? 'docs_linked' : 'synced'),
      updatedAt: body.updatedAt || Date.now(),
    };

    const existing = await kv.getJson(getChannelKey('docs', channel), []);
    const list = Array.isArray(existing) ? existing : [];
    const next = trimDocsToBudget([doc, ...list.filter((d) => d.id !== doc.id)]);
    await kv.setJson(getChannelKey('docs', channel), next);
    return jsonResponse({ ok: true, doc });
  }

  if (req.method === 'DELETE' && routePath.startsWith('/api/live-docs/')) {
    const parts = routePath.slice('/api/live-docs/'.length).split('/');
    if (parts.length >= 2) {
      const channel = normalizeChannel(decodeURIComponent(parts[0]));
      const id = decodeURIComponent(parts.slice(1).join('/')).trim();
      const existing = await kv.getJson(getChannelKey('docs', channel), []);
      const list = Array.isArray(existing) ? existing : [];
      const next = list.filter((d) => d.id !== id);
      await kv.setJson(getChannelKey('docs', channel), next);
      return jsonResponse({ ok: true, id });
    }
  }

  // Live Timetable
  if (req.method === 'GET' && routePath === '/api/live-timetable/list') {
    const channel = normalizeChannel(url.searchParams.get('channel'));
    const existing = await kv.getJson(getChannelKey('timetable', channel), null);
    return jsonResponse({
      channel,
      entries: existing?.entries ?? null,
      updatedAt: existing?.updatedAt ?? 0,
    });
  }

  if (req.method === 'POST' && routePath === '/api/live-timetable/publish') {
    const body = await readBodyJson(req);
    const channel = normalizeChannel(body.channel);
    if (!Array.isArray(body.entries)) {
      return jsonResponse({ error: 'Ungültige Stundenplandaten.' }, 400);
    }
    const payload = {
      channel,
      entries: body.entries,
      sourceDevice: body.sourceDevice || 'tablet',
      updatedAt: body.updatedAt || Date.now(),
    };
    await kv.setJson(getChannelKey('timetable', channel), payload);
    return jsonResponse({ ok: true, updatedAt: payload.updatedAt });
  }

  // Live Homeworks
  if (req.method === 'GET' && routePath === '/api/live-homeworks/list') {
    const channel = normalizeChannel(url.searchParams.get('channel'));
    const existing = await kv.getJson(getChannelKey('homeworks', channel), null);
    return jsonResponse({
      channel,
      homeworks: existing?.homeworks ?? null,
      updatedAt: existing?.updatedAt ?? 0,
    });
  }

  if (req.method === 'POST' && routePath === '/api/live-homeworks/publish') {
    const body = await readBodyJson(req);
    const channel = normalizeChannel(body.channel);
    if (!Array.isArray(body.homeworks)) {
      return jsonResponse({ error: 'Ungültige Aufgabendaten.' }, 400);
    }
    const payload = {
      channel,
      homeworks: body.homeworks,
      sourceDevice: body.sourceDevice || 'tablet',
      updatedAt: body.updatedAt || Date.now(),
    };
    await kv.setJson(getChannelKey('homeworks', channel), payload);
    return jsonResponse({ ok: true, updatedAt: payload.updatedAt });
  }

  // Live Spicker (Watch Cheat Sheets)
  if (req.method === 'GET' && routePath === '/api/live-spicker/list') {
    const channel = normalizeChannel(url.searchParams.get('channel'));
    const existing = await kv.getJson(getChannelKey('spicker', channel), null);
    return jsonResponse({
      channel,
      spickers: existing?.spickers ?? null,
      updatedAt: existing?.updatedAt ?? 0,
    });
  }

  if (req.method === 'POST' && routePath === '/api/live-spicker/publish') {
    const body = await readBodyJson(req);
    const channel = normalizeChannel(body.channel);
    if (!Array.isArray(body.spickers)) {
      return jsonResponse({ error: 'Ungültige Spicker-Daten.' }, 400);
    }
    const payload = {
      channel,
      spickers: body.spickers.slice(0, 40),
      sourceDevice: body.sourceDevice || 'tablet',
      updatedAt: body.updatedAt || Date.now(),
    };
    await kv.setJson(getChannelKey('spicker', channel), payload);
    return jsonResponse({ ok: true, updatedAt: payload.updatedAt });
  }

  // KI-Spickzettel Designer
  if (req.method === 'POST' && routePath === '/api/generate-spicker') {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return jsonResponse(
        {
          error:
            'Der KI-Spicker-Designer benötigt einen aktiven Gemini-API-Schlüssel. Du kannst Spickzettel auch direkt manuell anlegen.',
        },
        503
      );
    }

    const body = await readBodyJson(req);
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
      return jsonResponse(
        {
          error:
            'Bitte gib ein Thema an oder füge Material aus Fachbuch, Arbeitsblatt oder Datei hinzu.',
        },
        400
      );
    }

    const textSections = [];
    if (topic) textSections.push(`Thema / Titelwunsch: ${topic}`);
    if (subject) textSections.push(`Fach / CE-Lernfeld: ${subject}`);
    textSections.push(`Gewünschtes Design: ${style}`);
    if (notes) textSections.push(`Eigene Stichworte:\n${notes}`);
    if (bookExcerpt) textSections.push(`Fachbuch-Auszug:\n${bookExcerpt}`);
    if (worksheetTexts.length > 0) {
      textSections.push(`Arbeitsblätter:\n${worksheetTexts.join('\n---\n')}`);
    }

    const inputBlocks = [];
    for (const att of rawAttachments) {
      const mime = String(att.mimeType || '').trim().toLowerCase();
      const b64Raw = String(att.base64 || '').trim();
      const cleanB64 = (b64Raw.includes(',') ? b64Raw.split(',')[1] : b64Raw).trim();
      if (!cleanB64) continue;
      if (mime.startsWith('image/')) {
        inputBlocks.push({ type: 'image', mime_type: mime, data: cleanB64 });
      } else if (mime === 'application/pdf') {
        inputBlocks.push({
          type: 'document',
          mime_type: 'application/pdf',
          data: cleanB64,
        });
      }
    }
    textSections.push(
      'Erstelle daraus einen kompakten, prüfungssicheren Spickzettel für das Smartwatch-Display.'
    );
    inputBlocks.push({ type: 'text', text: textSections.join('\n\n') });

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input:
          inputBlocks.length === 1 && inputBlocks[0].type === 'text'
            ? inputBlocks[0].text
            : inputBlocks,
        system_instruction:
          'Du bist der Spickzettel-Designer in LernOS. Erstelle auf Deutsch einen ultrakompakten Smartwatch-Spickzettel mit quickFacts (2-4 Punkte), optionaler keyFormulaOrMnemonic und 2-5 sections.',
        generation_config: { thinking_level: 'low' },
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
              quickFacts: { type: 'array', items: { type: 'string' } },
              sections: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    heading: { type: 'string' },
                    points: { type: 'array', items: { type: 'string' } },
                  },
                  required: ['heading', 'points'],
                },
              },
            },
            required: ['title', 'subject', 'quickFacts', 'sections'],
          },
        },
      });
      const parsed = safeParseModelJson(interaction.output_text || '{}');
      const quickFacts = Array.isArray(parsed.quickFacts)
        ? parsed.quickFacts.map((q) => String(q || '').trim()).filter(Boolean).slice(0, 6)
        : [];
      const sections = Array.isArray(parsed.sections)
        ? parsed.sections
            .map((s) => ({
              heading: String(s?.heading || 'Überblick').trim().slice(0, 80),
              points: Array.isArray(s?.points)
                ? s.points.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 8)
                : [],
            }))
            .filter((s) => s.points.length > 0)
            .slice(0, 8)
        : [];
      if (sections.length === 0 && quickFacts.length === 0) {
        return jsonResponse(
          { error: 'Kein strukturierter Spickzettel generierbar.' },
          502
        );
      }
      return jsonResponse({
        spicker: {
          title: String(parsed.title || topic || 'Spickzettel').trim().slice(0, 120),
          subject: String(parsed.subject || subject || 'Allgemein').trim().slice(0, 80),
          keyFormulaOrMnemonic: String(parsed.keyFormulaOrMnemonic || '').trim().slice(0, 260),
          quickFacts,
          sections,
        },
      });
    } catch (err) {
      return jsonResponse(
        {
          error:
            err instanceof Error
              ? err.message
              : 'KI-Spickzettel konnte nicht erstellt werden.',
        },
        500
      );
    }
  }

  // Worksheet OCR (optional GEMINI_API_KEY in Netlify env)
  if (req.method === 'POST' && routePath === '/api/scan-worksheet') {
    const body = await readBodyJson(req);
    const fallbackTitle =
      String(body.fileName || '')
        .replace(/\.[^.]+$/, '')
        .trim() || 'Foto-Scan';
    if (!body.imageBase64) {
      return jsonResponse({ error: 'Kein Bild übermittelt.' }, 400);
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return jsonResponse({
        title: fallbackTitle,
        subject: 'Foto-Scan',
        content: '',
        ocrUnavailable: true,
        notice:
          'Foto gespeichert & live synchronisiert. Automatische Texterkennung ist ohne aktiven Gemini-Schlüssel deaktiviert – du kannst den Text direkt manuell eingeben.',
      });
    }
    try {
      const cleanBase64 = (
        body.imageBase64.includes(',') ? body.imageBase64.split(',')[1] : body.imageBase64
      ).trim();
      const ai = new GoogleGenAI({ apiKey });
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            { inlineData: { mimeType: body.mimeType || 'image/jpeg', data: cleanBase64 } },
            {
              text: `Analysiere dieses abfotografierte oder hochgeladene Arbeitsblatt präzise und übernimm Überschriften, Aufgaben und Lückentexte (_____) vollständig.`,
            },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              subject: { type: Type.STRING },
              content: { type: Type.STRING },
            },
            required: ['title', 'subject', 'content'],
          },
        },
      });
      const parsed = safeParseModelJson(response.text ?? '{}');
      return jsonResponse({
        title: parsed.title?.trim() || fallbackTitle,
        subject: parsed.subject?.trim() || 'Allgemein',
        content: parsed.content?.trim() || '',
      });
    } catch {
      return jsonResponse({
        title: fallbackTitle,
        subject: 'Foto-Scan',
        content: '',
        ocrUnavailable: true,
        notice:
          'Foto gespeichert & live synchronisiert. KI-Texterkennung pausiert – du kannst das Arbeitsblatt direkt manuell ausfüllen.',
      });
    }
  }

  // Homework Scan + Auto .DOC Solution (Gemini Interactions API)
  if (req.method === 'POST' && routePath === '/api/scan-homework') {
    const body = await readBodyJson(req);
    const fallbackTitle =
      String(body.fileName || '')
        .replace(/\.[^.]+$/, '')
        .trim() || 'Gescannte Hausaufgabe';
    const baseDate =
      body.todayIso && /^\d{4}-\d{2}-\d{2}$/.test(body.todayIso)
        ? new Date(`${body.todayIso}T12:00:00`)
        : new Date();
    const tomorrow = new Date(baseDate.getTime() + 86400000);
    const defaultDueDate = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(tomorrow.getDate()).padStart(2, '0')}`;
    const refIso = `${baseDate.getFullYear()}-${String(baseDate.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(baseDate.getDate()).padStart(2, '0')}`;

    if (!body.imageBase64) {
      return jsonResponse({ error: 'Kein Hausaufgaben-Bild übermittelt.' }, 400);
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return jsonResponse({
        title: fallbackTitle,
        subject: 'Hausaufgabe',
        ce: '',
        dueDate: defaultDueDate,
        summary: 'Foto gespeichert. Automatische KI-Lösung ohne API-Schlüssel deaktiviert.',
        docBodyText: `Aufgabe: ${fallbackTitle}\n\nNotizen / Lösung:\n(Manuell ergänzen)`,
        ocrUnavailable: true,
        notice:
          'Hausaufgabe gespeichert & live synchronisiert. Automatische KI-Lösung ist ohne aktiven Gemini-Schlüssel deaktiviert.',
      });
    }

    try {
      const cleanBase64 = (
        body.imageBase64.includes(',') ? body.imageBase64.split(',')[1] : body.imageBase64
      ).trim();
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: [
          { type: 'image', mime_type: body.mimeType || 'image/jpeg', data: cleanBase64 },
          {
            type: 'text',
            text: `Heutiges Datum: ${refIso}. Lies alle Hausaufgaben auf diesem Foto aus, erkenne Fach/CE und Abgabedatum (Standard ${defaultDueDate}) und schreibe eine vollständige Ausarbeitung auf Deutsch für ein Word-Dokument.`,
          },
        ],
        system_instruction: `Du bist der KI-Hausaufgaben-Assistent in $coolZz.HooD. Erstelle auf Deutsch für "docBodyText" eine komplette, sauber gegliederte Ausarbeitung mit Aufgaben und Lösungen, erkenne Fach ("subject"), optional CE ("ce"), Titel ("title"), "summary" und "dueDate" ("YYYY-MM-DD").`,
        generation_config: { thinking_level: 'low' },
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
      const parsed = safeParseModelJson(interaction.output_text || '{}');
      const parsedDue = String(parsed.dueDate || '').trim();
      const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(parsedDue) ? parsedDue : defaultDueDate;
      return jsonResponse({
        title: String(parsed.title || fallbackTitle).trim().slice(0, 180) || fallbackTitle,
        subject: String(parsed.subject || 'Allgemein').trim().slice(0, 100) || 'Allgemein',
        ce: String(parsed.ce || '').trim().slice(0, 60),
        dueDate,
        summary: String(parsed.summary || '').trim().slice(0, 400),
        docBodyText: String(parsed.docBodyText || '').trim().slice(0, 16000),
      });
    } catch {
      return jsonResponse({
        title: fallbackTitle,
        subject: 'Hausaufgabe',
        ce: '',
        dueDate: defaultDueDate,
        summary: 'Foto gespeichert. KI-Texterkennung pausiert – Lösung manuell ergänzen.',
        docBodyText: `Aufgabe: ${fallbackTitle}\n\nNotizen / Lösung:\n(Manuell ergänzen)`,
        ocrUnavailable: true,
        notice:
          'Hausaufgabe gespeichert & live synchronisiert. KI-Texterkennung pausiert.',
      });
    }
  }

  if (req.method === 'GET' && routePath === '/api/whatsapp/status') {
    return jsonResponse({
      qrSupported: false,
      qrStatus: 'error',
    });
  }

  if (routePath === '/api/whatsapp/qr/status' || routePath === '/api/whatsapp/qr/connect') {
    return jsonResponse(
      {
        channel: String(url.searchParams.get('channel') || 'pfa-26-27b').toLowerCase(),
        status: 'error',
        qrSupported: false,
        qrDataUrl: null,
        linkedUser: null,
        errorMessage:
          'Dieser statische Hosting-Endpunkt unterstützt keine dauerhafte WhatsApp-QR-WebSocket-Sitzung. Bitte verbinde einen aktiven $coolZz.HooD Express Live-Server.',
        chats: [],
        hasSavedAuth: false,
        updatedAt: Date.now(),
        error:
          'WhatsApp-QR benötigt den aktiven Node/Express Live-Server (nicht im statischen Netlify-Hosting verfügbar).',
      },
      routePath === '/api/whatsapp/qr/connect' ? 501 : 200
    );
  }

  return jsonResponse({ error: 'Endpoint nicht gefunden.' }, 404);
};
