import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  HomeworkItem,
  ScannedDocRecord,
  ScheduleEntry,
  SpickerCard,
} from '../types/os';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL?.trim() || '';
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() || '';

let cachedClient: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(
    SUPABASE_URL &&
      SUPABASE_ANON_KEY &&
      /^https?:\/\//i.test(SUPABASE_URL)
  );
}

function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!cachedClient) {
    cachedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return cachedClient;
}

function normalizeChannel(channel: string): string {
  return String(channel || '').trim().toUpperCase();
}

export async function publishLiveDocToSupabase(
  channel: string,
  doc: ScannedDocRecord
): Promise<boolean> {
  const client = getSupabaseClient();
  const ch = normalizeChannel(channel);
  if (!client || ch.length < 3) return false;

  const { error } = await client.from('live_channel_docs').upsert(
    {
      channel: ch,
      id: doc.id,
      title: doc.title,
      subject: doc.subject || 'Allgemein',
      content: doc.content || '',
      scan_mode: doc.scanMode || 'worksheet',
      image_data_url: doc.imageDataUrl ?? null,
      solution_image_data_url: doc.solutionImageDataUrl ?? null,
      doc_file_name: doc.docFileName ?? null,
      due_date: doc.dueDate ?? null,
      linked_homework_id: doc.linkedHomeworkId ?? null,
      extra_pages: doc.extraPages ?? [],
      attached_pages: doc.attachedPages ?? [],
      google_doc_id: doc.googleDocId ?? null,
      google_doc_url: doc.googleDocUrl ?? null,
      source_device: doc.sourceDevice || 'smartphone',
      sync_status: doc.syncStatus || 'synced',
      updated_at: doc.updatedAt || Date.now(),
    },
    { onConflict: 'channel,id' }
  );

  return !error;
}

export async function publishLiveTimetableToSupabase(
  channel: string,
  entries: ScheduleEntry[],
  sourceDevice: 'smartphone' | 'tablet' | 'watch',
  updatedAt = Date.now()
): Promise<boolean> {
  const client = getSupabaseClient();
  const ch = normalizeChannel(channel);
  if (!client || ch.length < 3) return false;

  const { error } = await client.from('live_channel_timetables').upsert(
    {
      channel: ch,
      entries,
      source_device: sourceDevice,
      updated_at: updatedAt,
    },
    { onConflict: 'channel' }
  );

  return !error;
}

export async function publishLiveHomeworksToSupabase(
  channel: string,
  homeworks: HomeworkItem[],
  sourceDevice: 'smartphone' | 'tablet' | 'watch',
  updatedAt = Date.now()
): Promise<boolean> {
  const client = getSupabaseClient();
  const ch = normalizeChannel(channel);
  if (!client || ch.length < 3) return false;

  const { error } = await client.from('live_channel_homeworks').upsert(
    {
      channel: ch,
      homeworks,
      source_device: sourceDevice,
      updated_at: updatedAt,
    },
    { onConflict: 'channel' }
  );

  return !error;
}

export async function publishLiveSpickersToSupabase(
  channel: string,
  spickers: SpickerCard[],
  sourceDevice: 'smartphone' | 'tablet' | 'watch',
  updatedAt = Date.now()
): Promise<boolean> {
  const client = getSupabaseClient();
  const ch = normalizeChannel(channel);
  if (!client || ch.length < 3) return false;

  const { error } = await client.from('live_channel_spickers').upsert(
    {
      channel: ch,
      spickers,
      source_device: sourceDevice,
      updated_at: updatedAt,
    },
    { onConflict: 'channel' }
  );

  return !error;
}

export interface SupabaseLiveSnapshot {
  docs: Partial<ScannedDocRecord>[];
  timetable: { entries: ScheduleEntry[]; updatedAt: number } | null;
  homeworks: { homeworks: HomeworkItem[]; updatedAt: number } | null;
  spickers: { spickers: SpickerCard[]; updatedAt: number } | null;
}

function mapSupabaseDocRow(row: Record<string, unknown>): Partial<ScannedDocRecord> {
  return {
    id: String(row.id || ''),
    title: String(row.title || ''),
    subject: String(row.subject || 'Allgemein'),
    content: String(row.content || ''),
    scanMode: row.scan_mode === 'homework' ? 'homework' : 'worksheet',
    imageDataUrl: typeof row.image_data_url === 'string' ? row.image_data_url : undefined,
    solutionImageDataUrl:
      typeof row.solution_image_data_url === 'string'
        ? row.solution_image_data_url
        : undefined,
    docFileName: typeof row.doc_file_name === 'string' ? row.doc_file_name : undefined,
    dueDate: typeof row.due_date === 'string' ? row.due_date : undefined,
    linkedHomeworkId:
      typeof row.linked_homework_id === 'string' ? row.linked_homework_id : undefined,
    extraPages: Array.isArray(row.extra_pages) ? row.extra_pages : undefined,
    attachedPages: Array.isArray(row.attached_pages) ? row.attached_pages : undefined,
    googleDocId: typeof row.google_doc_id === 'string' ? row.google_doc_id : undefined,
    googleDocUrl: typeof row.google_doc_url === 'string' ? row.google_doc_url : undefined,
    sourceDevice: row.source_device === 'tablet' ? 'tablet' : 'smartphone',
    syncStatus:
      typeof row.sync_status === 'string'
        ? (row.sync_status as ScannedDocRecord['syncStatus'])
        : 'synced',
    updatedAt: Number(row.updated_at) || Date.now(),
  };
}

export async function fetchSupabaseLiveSnapshot(
  channel: string
): Promise<SupabaseLiveSnapshot | null> {
  const client = getSupabaseClient();
  const ch = normalizeChannel(channel);
  if (!client || ch.length < 3) return null;

  try {
    const [docsRes, ttRes, hwRes, spRes] = await Promise.all([
      client.from('live_channel_docs').select('*').eq('channel', ch),
      client.from('live_channel_timetables').select('*').eq('channel', ch).maybeSingle(),
      client.from('live_channel_homeworks').select('*').eq('channel', ch).maybeSingle(),
      client.from('live_channel_spickers').select('*').eq('channel', ch).maybeSingle(),
    ]);

    return {
      docs: Array.isArray(docsRes.data)
        ? docsRes.data.map((r) => mapSupabaseDocRow(r as Record<string, unknown>))
        : [],
      timetable:
        ttRes.data && Array.isArray(ttRes.data.entries)
          ? {
              entries: ttRes.data.entries as ScheduleEntry[],
              updatedAt: Number(ttRes.data.updated_at) || 0,
            }
          : null,
      homeworks:
        hwRes.data && Array.isArray(hwRes.data.homeworks)
          ? {
              homeworks: hwRes.data.homeworks as HomeworkItem[],
              updatedAt: Number(hwRes.data.updated_at) || 0,
            }
          : null,
      spickers:
        spRes.data && Array.isArray(spRes.data.spickers)
          ? {
              spickers: spRes.data.spickers as SpickerCard[],
              updatedAt: Number(spRes.data.updated_at) || 0,
            }
          : null,
    };
  } catch {
    return null;
  }
}

export function subscribeSupabaseLiveChannel(
  channel: string,
  handlers: {
    onDoc?: (doc: Partial<ScannedDocRecord>) => void;
    onTimetable?: (payload: { entries: ScheduleEntry[]; updatedAt: number }) => void;
    onHomeworks?: (payload: { homeworks: HomeworkItem[]; updatedAt: number }) => void;
    onSpickers?: (payload: { spickers: SpickerCard[]; updatedAt: number }) => void;
  }
): () => void {
  const client = getSupabaseClient();
  const ch = normalizeChannel(channel);
  if (!client || ch.length < 3) return () => {};

  const rtChannel = client
    .channel(`coolzz-live-${ch}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'live_channel_docs', filter: `channel=eq.${ch}` },
      (payload) => {
        const row = payload.new as Record<string, unknown> | undefined;
        if (row && row.id) {
          handlers.onDoc?.(mapSupabaseDocRow(row));
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'live_channel_timetables',
        filter: `channel=eq.${ch}`,
      },
      (payload) => {
        const row = payload.new as Record<string, unknown> | undefined;
        if (row && Array.isArray(row.entries)) {
          handlers.onTimetable?.({
            entries: row.entries as ScheduleEntry[],
            updatedAt: Number(row.updated_at) || 0,
          });
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'live_channel_homeworks',
        filter: `channel=eq.${ch}`,
      },
      (payload) => {
        const row = payload.new as Record<string, unknown> | undefined;
        if (row && Array.isArray(row.homeworks)) {
          handlers.onHomeworks?.({
            homeworks: row.homeworks as HomeworkItem[],
            updatedAt: Number(row.updated_at) || 0,
          });
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'live_channel_spickers',
        filter: `channel=eq.${ch}`,
      },
      (payload) => {
        const row = payload.new as Record<string, unknown> | undefined;
        if (row && Array.isArray(row.spickers)) {
          handlers.onSpickers?.({
            spickers: row.spickers as SpickerCard[],
            updatedAt: Number(row.updated_at) || 0,
          });
        }
      }
    )
    .subscribe();

  return () => {
    void client.removeChannel(rtChannel);
  };
}
