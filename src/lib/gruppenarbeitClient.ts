import {
  formatApiError,
  getApiUrl,
  isApiReachable,
  isEmbeddedApkHost,
} from './apiBase';
import type { GroupMember, GroupPresentation, GroupSlide } from '../types/os';

export const GROUP_MEMBER_COLORS = [
  '#0284C7', // Sky Blue
  '#059669', // Emerald Green
  '#D97706', // Amber Gold
  '#E11D48', // Rose Red
  '#7C3AED', // Violet
  '#0D9488', // Teal
  '#4F46E5', // Indigo
  '#EA580C', // Orange
];

export interface GruppenarbeitAttachment {
  id: string;
  name: string;
  mimeType: string;
  base64: string;
  sizeBytes: number;
}

export interface GeneratePresentationRequest {
  topic: string;
  subject: string;
  description?: string;
  memberCount: number;
  memberNames: string[];
  slidesPerMember?: number;
  sourceTexts?: string[];
  attachments?: Array<{
    name: string;
    mimeType: string;
    base64: string;
  }>;
}

export interface GeneratedPresentationResponse {
  title: string;
  subject: string;
  slides: Array<{
    title: string;
    subtitle?: string;
    speakerIndex: number;
    bullets: string[];
    speechText: string;
    visualHint?: string;
  }>;
}

export async function generateGroupPresentationAi(
  req: GeneratePresentationRequest
): Promise<GeneratedPresentationResponse> {
  const embeddedApk = isEmbeddedApkHost();
  if (embeddedApk && !isApiReachable()) {
    throw new Error(
      'Der KI-Präsentations-Generator benötigt eine aktive Server-Verbindung.'
    );
  }

  let res: Response;
  try {
    res = await fetch(getApiUrl('/api/generate-presentation'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
  } catch (err) {
    throw new Error(formatApiError(err, embeddedApk));
  }

  const ct = res.headers.get('content-type') || '';
  const raw = await res.text();
  let data: { presentation?: GeneratedPresentationResponse; error?: string } = {};
  if (ct.includes('application/json') && raw) {
    try {
      data = JSON.parse(raw) as {
        presentation?: GeneratedPresentationResponse;
        error?: string;
      };
    } catch {
      // ignore
    }
  } else {
    throw new Error(
      'Der KI-Präsentations-Generator benötigt einen aktiven Backend-Server.'
    );
  }

  if (!res.ok) {
    throw new Error(
      data.error || 'Präsentation konnte nicht automatisch erstellt werden.'
    );
  }

  const pres = data.presentation;
  if (!pres || !Array.isArray(pres.slides) || pres.slides.length === 0) {
    throw new Error('Die KI hat keine gültigen Präsentationsfolien zurückgegeben.');
  }

  return pres;
}

export function buildGroupMembersList(
  count: number,
  customNames: string[] = []
): GroupMember[] {
  const safeCount = Math.max(1, Math.min(8, Math.round(count)));
  const members: GroupMember[] = [];
  for (let i = 0; i < safeCount; i++) {
    const custom = (customNames[i] || '').trim();
    members.push({
      id: `member_${i + 1}`,
      name: custom || `Person ${i + 1}`,
      color: GROUP_MEMBER_COLORS[i % GROUP_MEMBER_COLORS.length],
    });
  }
  return members;
}

export function createGroupPresentationFromAi(params: {
  topic: string;
  description: string;
  members: GroupMember[];
  aiResult: GeneratedPresentationResponse;
}): GroupPresentation {
  const now = Date.now();
  const memberCount = Math.max(1, params.members.length);

  const slides: GroupSlide[] = params.aiResult.slides.map((s, idx) => {
    const normalizedSpeaker =
      typeof s.speakerIndex === 'number' &&
      Number.isFinite(s.speakerIndex) &&
      s.speakerIndex >= 0 &&
      s.speakerIndex < memberCount
        ? Math.floor(s.speakerIndex)
        : idx % memberCount;

    return {
      id: `slide_${now}_${idx + 1}`,
      slideNumber: idx + 1,
      title: String(s.title || `Abschnitt ${idx + 1}`).trim(),
      subtitle: s.subtitle ? String(s.subtitle).trim() : undefined,
      speakerIndex: normalizedSpeaker,
      bullets: Array.isArray(s.bullets)
        ? s.bullets.map((b) => String(b || '').trim()).filter(Boolean)
        : [],
      speechText: String(s.speechText || '').trim(),
      visualHint: s.visualHint ? String(s.visualHint).trim() : undefined,
    };
  });

  return {
    id: `gp_${now}_${Math.random().toString(36).slice(2, 6)}`,
    title: params.aiResult.title || params.topic || 'Gruppenpräsentation',
    subject: params.aiResult.subject || 'Allgemein',
    topicPrompt: params.description || params.topic,
    members: params.members,
    slides,
    createdAt: now,
    updatedAt: now,
  };
}
