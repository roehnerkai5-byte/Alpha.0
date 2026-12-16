import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  Camera,
  Check,
  Clock,
  Folder,
  ImageUp,
  Loader2,
  MapPin,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  ScanLine,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { formatApiError, getApiUrl, isEmbeddedApkHost } from '../../lib/apiBase';
import { normalizeHexColor, SUBJECT_COLOR_PALETTE } from '../../lib/colors';
import {
  getLiveScheduleStatus,
  getTodayScheduleDay,
  isWeekendToday,
  WEEKDAYS_FULL,
  WEEKDAYS_SHORT,
} from '../../lib/scheduleUtils';
import {
  clearTimetable,
  deleteTimetableEntry,
  loadDefaultPfaTimetable,
  saveTimetableEntry,
} from '../../lib/storage';
import type { ScheduleDay, ScheduleEntry } from '../../types/os';

const SUBJECT_COLORS = SUBJECT_COLOR_PALETTE;
const PX_PER_MINUTE = 1.24; // ~74px per hour for calm, readable blocks

function hexToRgba(hex: string, alpha: number): string {
  const clean = normalizeHexColor(hex, SUBJECT_COLORS[0]).slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function normalizeTimeString(raw: string): string | null {
  const cleaned = raw.trim().replace(/[.,]/g, ':');
  const colonMatch = cleaned.match(/^(\d{1,2}):(\d{1,2})$/);
  if (colonMatch) {
    const h = Number(colonMatch[1]);
    const m = Number(colonMatch[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    return null;
  }

  const digits = cleaned.replace(/\D/g, '');
  if (digits.length === 4) {
    const h = Number(digits.slice(0, 2));
    const m = Number(digits.slice(2, 4));
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
  }
  if (digits.length === 3) {
    const h = Number(digits.slice(0, 1));
    const m = Number(digits.slice(1, 3));
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
  }
  if (digits.length >= 1 && digits.length <= 2) {
    const h = Number(digits);
    if (h >= 0 && h <= 23) {
      return `${String(h).padStart(2, '0')}:00`;
    }
  }
  return null;
}

function timeToMinutes(hhmm: string): number {
  const normalized = normalizeTimeString(hhmm);
  if (!normalized) return -1;
  const [h, m] = normalized.split(':').map(Number);
  return h * 60 + m;
}

function minutesToHhmm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

function shiftTimeMinutes(hhmm: string, deltaMinutes: number, fallback = '08:00'): string {
  const mins = timeToMinutes(hhmm);
  const base = mins >= 0 ? mins : timeToMinutes(fallback);
  return minutesToHhmm(base + deltaMinutes);
}

interface PositionedEntry {
  entry: ScheduleEntry;
  startMin: number;
  endMin: number;
  colIndex: number;
  colCount: number;
}

function layoutOverlappingDayEntries(dayEntries: ScheduleEntry[]): PositionedEntry[] {
  const sorted = [...dayEntries]
    .map((entry) => ({
      entry,
      startMin: timeToMinutes(entry.startTime),
      endMin: timeToMinutes(entry.endTime),
    }))
    .filter((item) => item.startMin >= 0 && item.endMin > item.startMin)
    .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);

  if (sorted.length === 0) return [];

  // Connected overlap clusters so columns expand back to full width outside overlaps
  const clusters: typeof sorted[] = [];
  let currentCluster: typeof sorted = [];
  let clusterEnd = -1;

  for (const item of sorted) {
    if (currentCluster.length === 0 || item.startMin < clusterEnd) {
      currentCluster.push(item);
      clusterEnd = Math.max(clusterEnd, item.endMin);
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterEnd = item.endMin;
    }
  }
  if (currentCluster.length > 0) clusters.push(currentCluster);

  const positioned: PositionedEntry[] = [];
  for (const cluster of clusters) {
    const laneEnds: number[] = [];
    const assigned: Array<{ item: (typeof sorted)[number]; colIndex: number }> = [];

    for (const item of cluster) {
      let lane = laneEnds.findIndex((end) => end <= item.startMin);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(item.endMin);
      } else {
        laneEnds[lane] = item.endMin;
      }
      assigned.push({ item, colIndex: lane });
    }

    const totalLanes = Math.max(1, laneEnds.length);
    for (const row of assigned) {
      positioned.push({
        entry: row.item.entry,
        startMin: row.item.startMin,
        endMin: row.item.endMin,
        colIndex: row.colIndex,
        colCount: totalLanes,
      });
    }
  }

  return positioned;
}

async function compressTimetableImage(
  file: File
): Promise<{ dataUrl: string; mimeType: string }> {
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

  const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
  canvas.width = 0;
  canvas.height = 0;
  return { dataUrl, mimeType: 'image/jpeg' };
}

interface StundenplanAppProps {
  entries: ScheduleEntry[];
  now: Date;
  isPhoneLayout: boolean;
  onEntriesChanged: () => Promise<void>;
  onOpenOrdner?: () => void;
}

export const StundenplanApp: React.FC<StundenplanAppProps> = ({
  entries,
  now,
  isPhoneLayout,
  onEntriesChanged,
  onOpenOrdner,
}) => {
  const [selectedDay, setSelectedDay] = useState<ScheduleDay>(() => getTodayScheduleDay(now));
  const [desktopMode, setDesktopMode] = useState<'week' | 'day'>('week');
  const [showActionsMenu, setShowActionsMenu] = useState(false);

  const [editingEntry, setEditingEntry] = useState<ScheduleEntry | null>(null);
  const [isNewModal, setIsNewModal] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmClearPlan, setConfirmClearPlan] = useState(false);

  // Timetable image scan state
  const [showScanModal, setShowScanModal] = useState(false);
  const [scanningPlan, setScanningPlan] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scannedEntries, setScannedEntries] = useState<ScheduleEntry[]>([]);
  const [savingScanned, setSavingScanned] = useState(false);
  const [dragOverScan, setDragOverScan] = useState(false);

  const scanCameraInputRef = useRef<HTMLInputElement>(null);
  const scanFileInputRef = useRef<HTMLInputElement>(null);

  const liveStatus = useMemo(() => getLiveScheduleStatus(entries, now), [entries, now]);
  const todayDay = getTodayScheduleDay(now);
  const weekend = isWeekendToday(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const nowLabel = minutesToHhmm(nowMinutes);

  const knownSubjects = useMemo(() => {
    const map = new Map<
      string,
      { subject: string; ce?: string; teacher: string; room: string; color: string }
    >();
    for (const e of entries) {
      const key = `${(e.ce || '').trim().toLowerCase()}::${e.subject.trim().toLowerCase()}`;
      if (!e.subject.trim()) continue;
      const existing = map.get(key);
      if (!existing || (!existing.teacher && e.teacher)) {
        map.set(key, {
          subject: e.subject.trim(),
          ce: e.ce?.trim(),
          teacher: e.teacher.trim(),
          room: e.room.trim(),
          color: e.color,
        });
      }
    }
    return Array.from(map.values());
  }, [entries]);

  const knownTeachers = useMemo(() => {
    const set = new Set<string>();
    for (const e of entries) {
      if (e.teacher.trim()) set.add(e.teacher.trim());
    }
    return Array.from(set);
  }, [entries]);

  const openCreateModal = (day: ScheduleDay, presetStart?: string) => {
    const start = presetStart || '08:00';
    const end = shiftTimeMinutes(start, 90, '09:30');
    setIsNewModal(true);
    setFormError(null);
    setShowActionsMenu(false);
    setEditingEntry({
      id: `tt_${Date.now()}`,
      day,
      startTime: start,
      endTime: end,
      subject: '',
      ce: '',
      room: '',
      teacher: '',
      color: SUBJECT_COLORS[entries.length % SUBJECT_COLORS.length],
      note: '',
    });
  };

  const openEditModal = (entry: ScheduleEntry) => {
    setIsNewModal(false);
    setFormError(null);
    setEditingEntry({
      ...entry,
      startTime: normalizeTimeString(entry.startTime) || entry.startTime || '08:00',
      endTime: normalizeTimeString(entry.endTime) || entry.endTime || '09:30',
    });
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry) return;
    if (!editingEntry.subject.trim()) {
      setFormError('Bitte gib ein Fach ein.');
      return;
    }

    const normStart = normalizeTimeString(editingEntry.startTime);
    const normEnd = normalizeTimeString(editingEntry.endTime);
    if (!normStart || !normEnd) {
      setFormError('Bitte gültige Uhrzeiten im Format HH:MM eingeben (z. B. 08:00).');
      return;
    }
    if (timeToMinutes(normEnd) <= timeToMinutes(normStart)) {
      setFormError('Die Endzeit muss nach der Beginnzeit liegen.');
      return;
    }

    setFormError(null);
    await saveTimetableEntry({
      ...editingEntry,
      startTime: normStart,
      endTime: normEnd,
      subject: editingEntry.subject.trim(),
      ce: editingEntry.ce?.trim() || undefined,
      room: editingEntry.room.trim(),
      teacher: editingEntry.teacher.trim(),
      color: normalizeHexColor(editingEntry.color, SUBJECT_COLORS[0]),
      note: editingEntry.note?.trim() || undefined,
    });
    setEditingEntry(null);
    await onEntriesChanged();
  };

  const handleDelete = async (id: string) => {
    await deleteTimetableEntry(id);
    setEditingEntry(null);
    await onEntriesChanged();
  };

  const handleScanTimetableFile = async (file: File) => {
    if (
      !file ||
      (!file.type.startsWith('image/') &&
        !/\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(file.name))
    ) {
      setShowScanModal(true);
      setScanError('Bitte wähle eine Bilddatei (JPG, PNG, HEIC, WebP) aus.');
      return;
    }

    setShowScanModal(true);
    setScanError(null);
    setScanningPlan(true);

    try {
      const { dataUrl, mimeType } = await compressTimetableImage(file);
      const res = await fetch(getApiUrl('/api/scan-timetable'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType,
          fileName: file.name,
        }),
      });

      const ct = res.headers.get('content-type') || '';
      const raw = await res.text();
      let json: { entries?: ScheduleEntry[]; error?: string } = {};
      if (ct.includes('application/json')) {
        try {
          json = JSON.parse(raw) as { entries?: ScheduleEntry[]; error?: string };
        } catch {
          throw new Error('Server-Antwort konnte nicht gelesen werden.');
        }
      } else {
        throw new Error(
          'KI-Stundenplan-Scan benötigt ein aktives Backend mit Gemini-Key. Stunden kannst du hier direkt über „+ Stunde“ eintragen.'
        );
      }

      if (res.status === 404 || json.error === 'offline') {
        throw new Error(
          'KI-Stundenplan-Scan benötigt eine verbundene Web-App / Server-URL. Stunden kannst du hier direkt über „+ Stunde“ eintragen.'
        );
      }

      if (!res.ok) {
        throw new Error(json.error || 'Stundenplan konnte nicht erkannt werden.');
      }

      const detected = (json.entries ?? []).map((item, idx) => ({
        ...item,
        id: item.id || `tt_scan_${Date.now()}_${idx}`,
        day: Math.min(4, Math.max(0, Number(item.day) || 0)) as ScheduleDay,
        startTime: normalizeTimeString(item.startTime) || '08:00',
        endTime: normalizeTimeString(item.endTime) || '09:30',
      }));

      if (detected.length === 0) {
        setScanError(
          'Auf dem Bild konnten keine Unterrichtsstunden erkannt werden. Bitte ein schärferes Foto wählen.'
        );
      } else {
        setScannedEntries(detected);
      }
    } catch (err) {
      setScanError(formatApiError(err, isEmbeddedApkHost()));
    } finally {
      setScanningPlan(false);
    }
  };

  const handleApplyScannedPlan = async (replaceExisting: boolean) => {
    if (scannedEntries.length === 0) return;
    setScanError(null);

    const prepared: Array<{
      entry: ScheduleEntry;
      normStart: string;
      normEnd: string;
      subject: string;
    }> = [];

    for (let i = 0; i < scannedEntries.length; i++) {
      const entry = scannedEntries[i];
      const subject = entry.subject.trim();
      if (!subject) {
        setScanError(`Zeile ${i + 1}: Bitte gib ein Fach ein oder entferne die leere Zeile.`);
        return;
      }
      const normStart = normalizeTimeString(entry.startTime);
      const normEnd = normalizeTimeString(entry.endTime);
      if (!normStart || !normEnd) {
        setScanError(
          `Zeile ${i + 1} (${subject}): Bitte gültige Uhrzeiten im Format HH:MM prüfen.`
        );
        return;
      }
      if (timeToMinutes(normEnd) <= timeToMinutes(normStart)) {
        setScanError(
          `Zeile ${i + 1} (${subject}): Die Endzeit (${normEnd}) muss nach der Beginnzeit (${normStart}) liegen.`
        );
        return;
      }
      prepared.push({ entry, normStart, normEnd, subject });
    }

    setSavingScanned(true);
    try {
      if (replaceExisting) {
        await clearTimetable();
      }
      for (let i = 0; i < prepared.length; i++) {
        const { entry, normStart, normEnd, subject } = prepared[i];
        await saveTimetableEntry({
          ...entry,
          id: `tt_scan_${Date.now()}_${i}`,
          startTime: normStart,
          endTime: normEnd,
          subject,
          room: entry.room.trim(),
          teacher: entry.teacher.trim(),
          ce: entry.ce?.trim() || undefined,
          note: entry.note?.trim() || undefined,
        });
      }
      setScannedEntries([]);
      setShowScanModal(false);
      await onEntriesChanged();
    } catch (err) {
      setScanError(
        err instanceof Error ? err.message : 'Stundenplan konnte nicht gespeichert werden.'
      );
    } finally {
      setSavingScanned(false);
    }
  };

  const dayEntries = useMemo(
    () =>
      entries
        .filter((e) => e.day === selectedDay)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [entries, selectedDay]
  );

  // Weekly & Daily Timeline Geometry (Zeitstrahl)
  const timelineRange = useMemo(() => {
    let minM = 8 * 60;
    let maxM = 15 * 60 + 30;
    if (entries.length > 0) {
      let earliest = Infinity;
      let latest = -Infinity;
      for (const e of entries) {
        const s = timeToMinutes(e.startTime);
        const end = timeToMinutes(e.endTime);
        if (s >= 0) earliest = Math.min(earliest, s);
        if (end >= 0) latest = Math.max(latest, end);
      }
      if (Number.isFinite(earliest)) {
        minM = Math.max(6 * 60, Math.floor((earliest - 15) / 60) * 60);
      }
      if (Number.isFinite(latest)) {
        maxM = Math.min(22 * 60, Math.ceil((latest + 15) / 30) * 30);
      }
      if (maxM - minM < 240) {
        maxM = Math.min(22 * 60, minM + 240);
      }
    }

    const hourMarks: number[] = [];
    const firstFullHour = Math.ceil(minM / 60) * 60;
    for (let m = firstFullHour; m <= maxM; m += 60) {
      hourMarks.push(m);
    }

    const halfMarks: number[] = [];
    for (let m = firstFullHour + 30; m < maxM; m += 60) {
      halfMarks.push(m);
    }

    return {
      startMin: minM,
      endMin: maxM,
      totalPx: Math.round((maxM - minM) * PX_PER_MINUTE),
      hourMarks,
      halfMarks,
    };
  }, [entries]);

  const weeklySummary = useMemo(() => {
    let totalMinutes = 0;
    for (const e of entries) {
      const s = timeToMinutes(e.startTime);
      const end = timeToMinutes(e.endTime);
      if (s >= 0 && end > s) {
        totalMinutes += end - s;
      }
    }
    const hours = (totalMinutes / 60).toFixed(1).replace('.0', '');
    return `${entries.length} Blöcke · ${hours} Std/Wo`;
  }, [entries]);

  const dayDurationHours = useMemo(() => {
    const map = new Map<ScheduleDay, { count: number; label: string }>();
    for (let d = 0; d < 5; d++) {
      const day = d as ScheduleDay;
      const list = entries.filter((e) => e.day === day);
      let mins = 0;
      for (const e of list) {
        const s = timeToMinutes(e.startTime);
        const end = timeToMinutes(e.endTime);
        if (s >= 0 && end > s) mins += end - s;
      }
      const hrs = (mins / 60).toFixed(1).replace('.0', '');
      map.set(day, {
        count: list.length,
        label: list.length === 0 ? 'Frei' : `${hrs} Std`,
      });
    }
    return map;
  }, [entries]);

  const overlappingEntries = useMemo(() => {
    if (!editingEntry) return [];
    const s = timeToMinutes(editingEntry.startTime);
    const e = timeToMinutes(editingEntry.endTime);
    if (s < 0 || e <= s) return [];
    return entries.filter((item) => {
      if (item.id === editingEntry.id || item.day !== editingEntry.day) return false;
      const is = timeToMinutes(item.startTime);
      const ie = timeToMinutes(item.endTime);
      return is >= 0 && ie > is && s < ie && e > is;
    });
  }, [editingEntry, entries]);

  // Day Timeline with Pause Segments
  const dayTimelineItems = useMemo(() => {
    type TimelineItem =
      | { kind: 'lesson'; entry: ScheduleEntry; startMin: number; endMin: number; isCurrent: boolean; isPast: boolean }
      | { kind: 'break'; startMin: number; endMin: number; durationMin: number; label: string };

    const items: TimelineItem[] = [];
    const viewingToday = !weekend && selectedDay === todayDay;

    for (let i = 0; i < dayEntries.length; i++) {
      const curr = dayEntries[i];
      const currStart = timeToMinutes(curr.startTime);
      const currEnd = timeToMinutes(curr.endTime);

      if (i > 0) {
        const prevEnd = timeToMinutes(dayEntries[i - 1].endTime);
        const gap = currStart - prevEnd;
        if (gap >= 10) {
          const isLunch = gap >= 25 && prevEnd >= 11 * 60 + 30 && currStart <= 14 * 60 + 30;
          items.push({
            kind: 'break',
            startMin: prevEnd,
            endMin: currStart,
            durationMin: gap,
            label: isLunch ? `${gap} Min Mittagspause` : `${gap} Min Pause`,
          });
        }
      }

      const isCurrent = liveStatus.currentLesson?.id === curr.id;
      const isPast = viewingToday && currEnd > 0 && nowMinutes >= currEnd;
      items.push({
        kind: 'lesson',
        entry: curr,
        startMin: currStart,
        endMin: currEnd,
        isCurrent,
        isPast,
      });
    }

    return items;
  }, [dayEntries, liveStatus.currentLesson?.id, nowMinutes, selectedDay, todayDay, weekend]);

  const showLiveWeekLine =
    !weekend &&
    nowMinutes >= timelineRange.startMin &&
    nowMinutes <= timelineRange.endMin;
  const liveWeekLineTop = (nowMinutes - timelineRange.startMin) * PX_PER_MINUTE;

  const currentRemainingMin = liveStatus.currentLesson
    ? Math.max(1, timeToMinutes(liveStatus.currentLesson.endTime) - nowMinutes)
    : 0;

  const renderDayTimelineView = (compact: boolean) => {
    const viewingToday = !weekend && selectedDay === todayDay;
    const dayInfo = dayDurationHours.get(selectedDay);

    return (
      <div className={compact ? 'space-y-3' : 'max-w-3xl mx-auto w-full space-y-4'}>
        {/* Calm Day Summary Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                {WEEKDAYS_FULL[selectedDay]}
              </h2>
              {viewingToday && (
                <span className="text-xs font-semibold text-sky-600 dark:text-sky-400">
                  Heute
                </span>
              )}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono-tabular">
              {dayEntries.length === 0
                ? 'Keine Unterrichtsstunden'
                : `${dayEntries.length} ${dayEntries.length === 1 ? 'Block' : 'Blöcke'} · ${dayInfo?.label} · ${dayEntries[0].startTime}–${dayEntries[dayEntries.length - 1].endTime}`}
            </div>
          </div>

          <button
            type="button"
            onClick={() => openCreateModal(selectedDay)}
            className="min-h-[38px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Stunde am {WEEKDAYS_SHORT[selectedDay]}</span>
          </button>
        </div>

        {dayEntries.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center space-y-4">
            <CalendarDays className="w-9 h-9 text-sky-600 dark:text-sky-400 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                {WEEKDAYS_FULL[selectedDay]} ist frei
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Trage eine Stunde ein, scanne deinen Stundenplan per Foto oder lade den Kursplan.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => openCreateModal(selectedDay)}
                className="min-h-[42px] px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Stunde hinzufügen</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setScanError(null);
                  setShowScanModal(true);
                }}
                className="min-h-[42px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ScanLine className="w-4 h-4" />
                <span>Foto scannen</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  await loadDefaultPfaTimetable();
                  await onEntriesChanged();
                }}
                className="min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>PFA 26-27 B Plan laden</span>
              </button>
            </div>
          </div>
        ) : (
          /* Vertical Zeitstrahl */
          <div className="relative pl-1">
            {dayTimelineItems.map((item, idx) => {
              if (item.kind === 'break') {
                const isLiveBreak =
                  viewingToday && nowMinutes >= item.startMin && nowMinutes < item.endMin;
                return (
                  <div
                    key={`brk_${item.startMin}_${idx}`}
                    className="flex items-center gap-3 py-1.5"
                  >
                    <div className="w-14 sm:w-16 shrink-0 text-right pr-2">
                      {isLiveBreak && (
                        <span className="text-[11px] font-mono-tabular font-semibold text-sky-600 dark:text-sky-400">
                          {nowLabel}
                        </span>
                      )}
                    </div>

                    {/* Timeline Vertical Connector */}
                    <div className="w-4 shrink-0 flex flex-col items-center justify-center relative">
                      <div
                        className={`w-0.5 h-6 ${
                          isLiveBreak ? 'bg-sky-500' : 'bg-slate-200 dark:bg-slate-800'
                        }`}
                      />
                    </div>

                    {/* Break Strip */}
                    <div
                      className={`flex-1 flex items-center gap-2 py-1 text-[11px] ${
                        isLiveBreak
                          ? 'text-sky-600 dark:text-sky-400 font-semibold'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                      <span className="font-mono-tabular whitespace-nowrap">
                        {isLiveBreak ? `Jetzt Pause · ${item.label}` : item.label}
                      </span>
                      <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                    </div>
                  </div>
                );
              }

              const { entry, startMin, endMin, isCurrent, isPast } = item;
              const duration = Math.max(1, endMin - startMin);
              const progressPct = isCurrent
                ? Math.min(100, Math.max(4, Math.round(((nowMinutes - startMin) / duration) * 100)))
                : 0;
              const entryColor = normalizeHexColor(entry.color, SUBJECT_COLORS[0]);
              const isLastLesson = idx === dayTimelineItems.length - 1;

              return (
                <div key={entry.id} className="flex items-stretch gap-3 py-1">
                  {/* Left Time Column */}
                  <div className="w-14 sm:w-16 shrink-0 text-right pr-2 pt-3 flex flex-col justify-between pb-3">
                    <span
                      className={`text-xs font-mono-tabular font-semibold ${
                        isCurrent
                          ? 'text-sky-600 dark:text-sky-400'
                          : isPast
                          ? 'text-slate-400 dark:text-slate-500'
                          : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {entry.startTime}
                    </span>
                    <span className="text-[11px] font-mono-tabular text-slate-400 dark:text-slate-500">
                      {entry.endTime}
                    </span>
                  </div>

                  {/* Zeitstrahl Rail & Node */}
                  <div className="w-4 shrink-0 flex flex-col items-center relative">
                    <div
                      className={`w-0.5 h-3.5 ${
                        idx === 0
                          ? 'bg-transparent'
                          : isPast || isCurrent
                          ? 'bg-sky-300 dark:bg-sky-800'
                          : 'bg-slate-200 dark:bg-slate-800'
                      }`}
                    />
                    <span
                      className={`w-3 h-3 rounded-full shrink-0 border-2 transition-transform ${
                        isCurrent ? 'scale-125 ring-4 ring-sky-500/20' : ''
                      }`}
                      style={{
                        backgroundColor: isCurrent ? entryColor : '#FFFFFF',
                        borderColor: entryColor,
                      }}
                    />
                    <div
                      className={`w-0.5 flex-1 ${
                        isLastLesson
                          ? 'bg-transparent'
                          : isPast
                          ? 'bg-sky-300 dark:bg-sky-800'
                          : 'bg-slate-200 dark:bg-slate-800'
                      }`}
                    />
                  </div>

                  {/* Lesson Card */}
                  <button
                    type="button"
                    onClick={() => openEditModal(entry)}
                    style={{
                      backgroundColor: isCurrent
                        ? hexToRgba(entryColor, 0.14)
                        : hexToRgba(entryColor, 0.06),
                      borderColor: isCurrent ? entryColor : hexToRgba(entryColor, 0.3),
                    }}
                    className={`flex-1 min-w-0 text-left rounded-2xl border p-3.5 sm:p-4 transition-all hover:shadow-sm cursor-pointer ${
                      isPast ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {entry.ce && (
                            <span
                              className="font-semibold"
                              style={{ color: entryColor }}
                            >
                              {entry.ce}
                            </span>
                          )}
                          {entry.ce && <span aria-hidden="true">·</span>}
                          <span className="font-mono-tabular">
                            {duration} Min
                          </span>
                          {isCurrent && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-sky-600 dark:text-sky-400">
                                Läuft gerade · noch {currentRemainingMin} Min
                              </span>
                            </>
                          )}
                        </div>

                        <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white mt-0.5 leading-snug">
                          {entry.subject}
                        </h3>

                        {(entry.room || entry.teacher) && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300 mt-1.5">
                            {entry.room && (
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="w-3.5 h-3.5 text-slate-400" />
                                {entry.room}
                              </span>
                            )}
                            {entry.teacher && (
                              <span className="inline-flex items-center gap-1">
                                <User className="w-3.5 h-3.5 text-slate-400" />
                                {entry.teacher}
                              </span>
                            )}
                          </div>
                        )}

                        {entry.note && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                            {entry.note}
                          </p>
                        )}

                        {isCurrent && (
                          <div className="mt-2.5 h-1.5 w-full rounded-full bg-white/70 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${progressPct}%`,
                                backgroundColor: entryColor,
                              }}
                            />
                          </div>
                        )}
                      </div>

                      <Pencil className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-1" />
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 relative overflow-hidden">
      <input
        ref={scanCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleScanTimetableFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={scanFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleScanTimetableFile(f);
          e.target.value = '';
        }}
      />

      {/* Calm, Tidy Top Header */}
      <div className="relative z-20 flex flex-wrap items-center justify-between gap-2.5 px-3.5 sm:px-5 py-3 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
              Stundenplan
            </h1>
            {entries.length > 0 && (
              <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                {weeklySummary}
              </span>
            )}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {liveStatus.currentLesson ? (
              <span className="text-sky-700 dark:text-sky-400 font-medium">
                Jetzt: {liveStatus.currentLesson.subject} · bis{' '}
                <span className="font-mono-tabular">{liveStatus.currentLesson.endTime}</span> (noch{' '}
                {currentRemainingMin} Min)
              </span>
            ) : liveStatus.nextLesson ? (
              <span>
                {weekend ? 'Montag' : 'Nächste Stunde'}:{' '}
                <span className="font-mono-tabular font-medium">
                  {liveStatus.nextLesson.startTime}
                </span>{' '}
                · {liveStatus.nextLesson.subject}
              </span>
            ) : (
              <span>Heute keine weiteren Stunden eingetragen</span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {!isPhoneLayout && (
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl">
              <button
                type="button"
                onClick={() => setDesktopMode('week')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  desktopMode === 'week'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                Woche
              </button>
              <button
                type="button"
                onClick={() => setDesktopMode('day')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  desktopMode === 'day'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                Tag
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setScanError(null);
              setShowScanModal(true);
            }}
            className="min-h-[38px] px-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ScanLine className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Foto-Scan</span>
          </button>

          <button
            type="button"
            onClick={() => openCreateModal(selectedDay)}
            className="min-h-[38px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Stunde</span>
          </button>

          {/* Compact Options Popover for Secondary Actions */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setConfirmClearPlan(false);
                setShowActionsMenu((v) => !v);
              }}
              aria-label="Weitere Optionen"
              title="Weitere Optionen"
              className="min-h-[38px] w-9 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {showActionsMenu && (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => {
                    setShowActionsMenu(false);
                    setConfirmClearPlan(false);
                  }}
                />
                <div className="absolute right-0 top-11 z-30 w-60 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-1.5 space-y-1">
                  <button
                    type="button"
                    onClick={async () => {
                      await loadDefaultPfaTimetable();
                      setShowActionsMenu(false);
                      await onEntriesChanged();
                    }}
                    className="w-full px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-left text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center gap-2 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-sky-600" />
                    <span>PFA 26-27 B Plan laden</span>
                  </button>

                  {onOpenOrdner && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowActionsMenu(false);
                        onOpenOrdner();
                      }}
                      className="w-full px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-left text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center gap-2 cursor-pointer"
                    >
                      <Folder className="w-3.5 h-3.5 text-violet-600" />
                      <span>Mein Ordner öffnen</span>
                    </button>
                  )}

                  {entries.length > 0 && (
                    <div className="pt-1 border-t border-slate-100 dark:border-slate-800">
                      {confirmClearPlan ? (
                        <div className="p-1.5 space-y-1.5">
                          <div className="text-[11px] text-rose-600 dark:text-rose-400 font-medium px-1">
                            Wirklich alle Stunden löschen?
                          </div>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={async () => {
                                await clearTimetable();
                                setConfirmClearPlan(false);
                                setShowActionsMenu(false);
                                await onEntriesChanged();
                              }}
                              className="flex-1 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                            >
                              Löschen
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmClearPlan(false)}
                              className="flex-1 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
                            >
                              Abbrechen
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmClearPlan(true)}
                          className="w-full px-3 py-2.5 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-950/40 text-left text-xs font-medium text-rose-600 dark:text-rose-400 flex items-center gap-2 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Plan komplett leeren</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Main Schedule Body */}
      {isPhoneLayout || desktopMode === 'day' ? (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Day Selector Strip */}
          <div className="px-3 sm:px-5 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
            <div className="grid grid-cols-5 gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl max-w-3xl mx-auto">
              {WEEKDAYS_SHORT.map((label, idx) => {
                const day = idx as ScheduleDay;
                const isSelected = selectedDay === day;
                const isToday = !weekend && todayDay === day;
                const info = dayDurationHours.get(day);
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setSelectedDay(day)}
                    className={`min-h-[44px] rounded-lg text-xs font-semibold flex flex-col items-center justify-center transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <div className="flex items-center gap-1">
                      <span>{isPhoneLayout ? label : WEEKDAYS_FULL[day]}</span>
                      {isToday && (
                        <span className="w-1.5 h-1.5 rounded-full bg-sky-500 shrink-0" />
                      )}
                    </div>
                    <span className="text-[10px] font-mono-tabular font-normal text-slate-400 dark:text-slate-400 leading-none mt-1">
                      {info?.count ? `${info.count} Std.` : 'Frei'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto os-scroll p-3.5 sm:p-5">
            {renderDayTimelineView(isPhoneLayout)}
          </div>
        </div>
      ) : (
        /* Tablet / Desktop: Clean Proportional 5-Day Weekly Zeitstrahl */
        <div className="flex-1 overflow-auto os-scroll p-4">
          {entries.length === 0 ? (
            <div className="max-w-lg mx-auto mt-10 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center space-y-4">
              <CalendarDays className="w-10 h-10 text-sky-600 dark:text-sky-400 mx-auto" />
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Dein Wochen-Zeitstrahl ist noch leer
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Trage Unterrichtsblöcke ein, scanne ein Foto deines Stundenplans oder lade den vorgefertigten Kursplan.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => openCreateModal(selectedDay)}
                  className="min-h-[42px] px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Erste Stunde anlegen</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScanError(null);
                    setShowScanModal(true);
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ScanLine className="w-4 h-4" />
                  <span>Plan scannen</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await loadDefaultPfaTimetable();
                    await onEntriesChanged();
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium cursor-pointer"
                >
                  PFA 26-27 B Plan laden
                </button>
              </div>
            </div>
          ) : (
            <div className="min-w-[840px] max-w-[1360px] mx-auto bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
              {/* Sticky Weekday Header Row */}
              <div className="grid grid-cols-[64px_repeat(5,minmax(0,1fr))] border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/95 sticky top-0 z-10">
                <div className="px-2 py-3 text-[11px] font-mono-tabular font-medium text-slate-400 flex items-center justify-center border-r border-slate-200/80 dark:border-slate-800">
                  Zeit
                </div>

                {WEEKDAYS_FULL.map((dayName, idx) => {
                  const day = idx as ScheduleDay;
                  const isToday = !weekend && todayDay === day;
                  const info = dayDurationHours.get(day);
                  return (
                    <div
                      key={dayName}
                      className={`px-3 py-2.5 flex items-center justify-between gap-2 border-r last:border-r-0 border-slate-200/80 dark:border-slate-800 ${
                        isToday ? 'bg-sky-50/70 dark:bg-sky-950/30' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDay(day);
                          setDesktopMode('day');
                        }}
                        title={`${dayName} im Tages-Zeitstrahl öffnen`}
                        className="text-left min-w-0 cursor-pointer group"
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-sm font-bold truncate group-hover:text-sky-600 dark:group-hover:text-sky-400 ${
                              isToday
                                ? 'text-sky-700 dark:text-sky-300'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {dayName}
                          </span>
                          {isToday && (
                            <span className="text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                              · Heute
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono-tabular text-slate-400 dark:text-slate-500">
                          {info?.label}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => openCreateModal(day)}
                        title={`Stunde am ${dayName} hinzufügen`}
                        className="w-7 h-7 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer shrink-0"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Proportional Zeitstrahl Body */}
              <div
                className="grid grid-cols-[64px_repeat(5,minmax(0,1fr))] relative"
                style={{ height: `${timelineRange.totalPx}px` }}
              >
                {/* Left Time Gutter (Zeitachse) */}
                <div className="relative border-r border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/50 select-none">
                  {timelineRange.hourMarks.map((m) => {
                    const top = (m - timelineRange.startMin) * PX_PER_MINUTE;
                    return (
                      <div
                        key={m}
                        style={{ top: `${top}px` }}
                        className="absolute inset-x-0 -translate-y-1/2 pr-2 text-right text-[11px] font-mono-tabular font-medium text-slate-400 dark:text-slate-500"
                      >
                        {minutesToHhmm(m)}
                      </div>
                    );
                  })}

                  {showLiveWeekLine && (
                    <div
                      style={{ top: `${liveWeekLineTop}px` }}
                      className="absolute right-1 -translate-y-1/2 px-1.5 py-0.5 rounded bg-sky-600 text-white text-[10px] font-mono-tabular font-bold shadow-xs z-20"
                    >
                      {nowLabel}
                    </div>
                  )}
                </div>

                {/* 5 Day Columns Sharing Exact Hour Gridlines */}
                {WEEKDAYS_FULL.map((dayName, idx) => {
                  const day = idx as ScheduleDay;
                  const isToday = !weekend && todayDay === day;
                  const positioned = layoutOverlappingDayEntries(
                    entries.filter((e) => e.day === day)
                  );

                  return (
                    <div
                      key={dayName}
                      className={`relative border-r last:border-r-0 border-slate-200/80 dark:border-slate-800 ${
                        isToday ? 'bg-sky-50/25 dark:bg-sky-950/10' : ''
                      }`}
                    >
                      {/* Full-hour solid lines */}
                      {timelineRange.hourMarks.map((m) => (
                        <div
                          key={`h_${m}`}
                          style={{ top: `${(m - timelineRange.startMin) * PX_PER_MINUTE}px` }}
                          className="absolute inset-x-0 border-t border-slate-200/75 dark:border-slate-800/80 pointer-events-none"
                        />
                      ))}

                      {/* Half-hour faint dashed lines */}
                      {timelineRange.halfMarks.map((m) => (
                        <div
                          key={`hm_${m}`}
                          style={{ top: `${(m - timelineRange.startMin) * PX_PER_MINUTE}px` }}
                          className="absolute inset-x-0 border-t border-dashed border-slate-200/45 dark:border-slate-800/45 pointer-events-none"
                        />
                      ))}

                      {/* Live Zeitstrahl Needle Across Today */}
                      {isToday && showLiveWeekLine && (
                        <div
                          style={{ top: `${liveWeekLineTop}px` }}
                          className="absolute inset-x-0 z-20 pointer-events-none flex items-center"
                        >
                          <span className="w-2.5 h-2.5 -ml-1.5 rounded-full bg-sky-600 ring-2 ring-white dark:ring-slate-950 shrink-0" />
                          <div className="h-[2px] flex-1 bg-sky-500 shadow-xs" />
                        </div>
                      )}

                      {/* Lesson Blocks Positioned to the Exact Minute */}
                      {positioned.map(({ entry, startMin, endMin, colIndex, colCount }) => {
                        const top = (startMin - timelineRange.startMin) * PX_PER_MINUTE + 2;
                        const rawHeight = (endMin - startMin) * PX_PER_MINUTE - 4;
                        const height = Math.max(38, rawHeight);
                        const isCurrent = liveStatus.currentLesson?.id === entry.id;
                        const isPast = isToday && nowMinutes >= endMin;
                        const entryColor = normalizeHexColor(entry.color, SUBJECT_COLORS[0]);
                        const widthPct = 100 / colCount;
                        const leftPct = colIndex * widthPct;
                        const compactBlock = height < 68;

                        return (
                          <button
                            key={entry.id}
                            type="button"
                            onClick={() => openEditModal(entry)}
                            style={{
                              top: `${top}px`,
                              height: `${height}px`,
                              left: `calc(${leftPct}% + 4px)`,
                              width: `calc(${widthPct}% - 8px)`,
                              backgroundColor: isCurrent
                                ? hexToRgba(entryColor, 0.17)
                                : hexToRgba(entryColor, 0.09),
                              borderColor: isCurrent
                                ? entryColor
                                : hexToRgba(entryColor, 0.34),
                            }}
                            className={`absolute rounded-xl border px-2.5 py-1.5 text-left transition-all hover:shadow-md hover:z-10 overflow-hidden flex flex-col justify-between cursor-pointer ${
                              isCurrent ? 'ring-2 ring-sky-500/25 z-10' : ''
                            } ${isPast ? 'opacity-65 hover:opacity-100' : ''}`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center justify-between gap-1 text-[10px] font-mono-tabular text-slate-600 dark:text-slate-300">
                                <div className="flex items-center gap-1 min-w-0">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: entryColor }}
                                  />
                                  <span className="truncate">
                                    {entry.startTime}–{entry.endTime}
                                  </span>
                                </div>
                                {entry.ce && (
                                  <span
                                    className="font-sans font-bold shrink-0"
                                    style={{ color: entryColor }}
                                  >
                                    {entry.ce}
                                  </span>
                                )}
                              </div>

                              <div
                                className={`font-bold text-slate-900 dark:text-white leading-tight mt-0.5 ${
                                  compactBlock ? 'text-xs truncate' : 'text-[12.5px] line-clamp-2'
                                }`}
                              >
                                {entry.subject}
                              </div>
                            </div>

                            {!compactBlock && (entry.room || entry.teacher || isCurrent) && (
                              <div className="flex items-center justify-between gap-1 text-[10.5px] text-slate-600 dark:text-slate-300 pt-1 truncate">
                                <span className="truncate">
                                  {[entry.room, entry.teacher].filter(Boolean).join(' · ')}
                                </span>
                                {isCurrent && (
                                  <span className="font-semibold text-sky-600 dark:text-sky-400 shrink-0">
                                    Jetzt
                                  </span>
                                )}
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Edit / Add Lesson Modal */}
      {editingEntry && (
        <div className="absolute inset-0 z-30 bg-slate-950/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSaveEntry}
            className="w-full sm:max-w-md max-h-[90vh] overflow-y-auto os-scroll bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {isNewModal ? 'Neue Stunde eintragen' : 'Stunde bearbeiten'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isNewModal && knownSubjects.length > 0 && (
              <div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  Vorhandenes Fach übernehmen:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {knownSubjects.slice(0, 8).map((item) => (
                    <button
                      key={`${item.ce || ''}::${item.subject}`}
                      type="button"
                      onClick={() =>
                        setEditingEntry({
                          ...editingEntry,
                          subject: item.subject,
                          ce: item.ce || editingEntry.ce || '',
                          teacher: item.teacher || editingEntry.teacher,
                          room: item.room || editingEntry.room,
                          color: item.color,
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-sky-950/50 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      {item.ce ? `${item.ce} · ${item.subject}` : item.subject}
                      {item.teacher ? ` (${item.teacher})` : ''}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    CE (optional)
                  </label>
                  <input
                    type="text"
                    value={editingEntry.ce || ''}
                    onChange={(e) =>
                      setEditingEntry({ ...editingEntry, ce: e.target.value })
                    }
                    placeholder="z.B. CE 01"
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Fach
                  </label>
                  <input
                    type="text"
                    required
                    value={editingEntry.subject}
                    onChange={(e) =>
                      setEditingEntry({ ...editingEntry, subject: e.target.value })
                    }
                    placeholder="z.B. Mathematik"
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Wochentag
                </label>
                <div className="grid grid-cols-5 gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                  {WEEKDAYS_SHORT.map((dLabel, idx) => (
                    <button
                      key={dLabel}
                      type="button"
                      onClick={() =>
                        setEditingEntry({ ...editingEntry, day: idx as ScheduleDay })
                      }
                      className={`h-9 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        editingEntry.day === idx
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {dLabel}
                    </button>
                  ))}
                </div>
              </div>

              {/* Reliable Time Editing */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" /> Beginn (HH:MM)
                    </span>
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const nextStart = shiftTimeMinutes(editingEntry.startTime, -15);
                        setFormError(null);
                        setEditingEntry({ ...editingEntry, startTime: nextStart });
                      }}
                      title="-15 Minuten"
                      className="h-11 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono-tabular hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer shrink-0"
                    >
                      -15
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={5}
                      required
                      value={editingEntry.startTime}
                      onChange={(e) => {
                        setFormError(null);
                        setEditingEntry({ ...editingEntry, startTime: e.target.value });
                      }}
                      onBlur={(e) => {
                        const norm = normalizeTimeString(e.target.value);
                        if (norm) {
                          setEditingEntry((prev) =>
                            prev ? { ...prev, startTime: norm } : prev
                          );
                        }
                      }}
                      placeholder="08:00"
                      className="w-full min-w-0 h-11 px-2.5 text-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const nextStart = shiftTimeMinutes(editingEntry.startTime, 15);
                        setFormError(null);
                        setEditingEntry({ ...editingEntry, startTime: nextStart });
                      }}
                      title="+15 Minuten"
                      className="h-11 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono-tabular hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer shrink-0"
                    >
                      +15
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Ende (HH:MM)
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const nextEnd = shiftTimeMinutes(editingEntry.endTime, -15, '09:30');
                        setFormError(null);
                        setEditingEntry({ ...editingEntry, endTime: nextEnd });
                      }}
                      title="-15 Minuten"
                      className="h-11 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono-tabular hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer shrink-0"
                    >
                      -15
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={5}
                      required
                      value={editingEntry.endTime}
                      onChange={(e) => {
                        setFormError(null);
                        setEditingEntry({ ...editingEntry, endTime: e.target.value });
                      }}
                      onBlur={(e) => {
                        const norm = normalizeTimeString(e.target.value);
                        if (norm) {
                          setEditingEntry((prev) =>
                            prev ? { ...prev, endTime: norm } : prev
                          );
                        }
                      }}
                      placeholder="09:30"
                      className="w-full min-w-0 h-11 px-2.5 text-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const nextEnd = shiftTimeMinutes(editingEntry.endTime, 15, '09:30');
                        setFormError(null);
                        setEditingEntry({ ...editingEntry, endTime: nextEnd });
                      }}
                      title="+15 Minuten"
                      className="h-11 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono-tabular hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer shrink-0"
                    >
                      +15
                    </button>
                  </div>
                </div>
              </div>

              {/* Quick duration chips */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
                  Dauer ab Beginn:
                </span>
                {[45, 60, 90].map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => {
                      const base = normalizeTimeString(editingEntry.startTime) || '08:00';
                      setFormError(null);
                      setEditingEntry({
                        ...editingEntry,
                        startTime: base,
                        endTime: shiftTimeMinutes(base, mins),
                      });
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-sky-950/50 border border-slate-200 dark:border-slate-700 text-[11px] font-mono-tabular text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    +{mins} Min
                  </button>
                ))}
              </div>

              {overlappingEntries.length > 0 && (
                <div className="rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Zeitüberschneidung mit:{' '}
                    <strong>
                      {overlappingEntries
                        .map((o) => `${o.subject} (${o.startTime}–${o.endTime})`)
                        .join(', ')}
                    </strong>
                  </span>
                </div>
              )}

              {formError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5" /> Raum
                    </span>
                  </label>
                  <input
                    type="text"
                    value={editingEntry.room}
                    onChange={(e) =>
                      setEditingEntry({ ...editingEntry, room: e.target.value })
                    }
                    placeholder="Raum 204"
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    <span className="inline-flex items-center gap-1">
                      <User className="w-3.5 h-3.5" /> Lehrer / Lehrkraft
                    </span>
                  </label>
                  <input
                    type="text"
                    list="lernos-known-teachers"
                    value={editingEntry.teacher}
                    onChange={(e) =>
                      setEditingEntry({ ...editingEntry, teacher: e.target.value })
                    }
                    placeholder="Hr. Weber"
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  {knownTeachers.length > 0 && (
                    <datalist id="lernos-known-teachers">
                      {knownTeachers.map((t) => (
                        <option key={t} value={t} />
                      ))}
                    </datalist>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Notiz / Hausaufgabe
                </label>
                <input
                  type="text"
                  value={editingEntry.note || ''}
                  onChange={(e) =>
                    setEditingEntry({ ...editingEntry, note: e.target.value })
                  }
                  placeholder="z.B. Fachbuch S. 42"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Farbe ({SUBJECT_COLORS.length} Farben + frei wählbar)
                  </label>
                  <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 uppercase">
                    {normalizeHexColor(editingEntry.color, SUBJECT_COLORS[0])}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {SUBJECT_COLORS.map((hex) => {
                    const selected =
                      normalizeHexColor(editingEntry.color, SUBJECT_COLORS[0]) === hex.toUpperCase();
                    return (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`Farbe ${hex}`}
                        onClick={() => setEditingEntry({ ...editingEntry, color: hex })}
                        className={`w-7 h-7 rounded-full border-2 transition-transform cursor-pointer flex items-center justify-center ${
                          selected
                            ? 'scale-110 border-slate-900 dark:border-white ring-2 ring-sky-500/40'
                            : 'border-white/60 dark:border-slate-800 hover:scale-105'
                        }`}
                        style={{ backgroundColor: hex }}
                      >
                        {selected && <Check className="w-3.5 h-3.5 text-white drop-shadow" />}
                      </button>
                    );
                  })}

                  <label
                    title="Eigene Wunschfarbe wählen"
                    className="h-7 px-2.5 rounded-full border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full border border-slate-300 dark:border-slate-600 shrink-0"
                      style={{
                        backgroundColor: normalizeHexColor(
                          editingEntry.color,
                          SUBJECT_COLORS[0]
                        ),
                      }}
                    />
                    <span>Frei</span>
                    <input
                      type="color"
                      value={normalizeHexColor(editingEntry.color, SUBJECT_COLORS[0])}
                      onChange={(e) =>
                        setEditingEntry({
                          ...editingEntry,
                          color: normalizeHexColor(e.target.value, SUBJECT_COLORS[0]),
                        })
                      }
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2">
              {!isNewModal ? (
                <button
                  type="button"
                  onClick={() => handleDelete(editingEntry.id)}
                  className="min-h-[44px] px-3.5 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Löschen</span>
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingEntry(null)}
                  className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium cursor-pointer"
                >
                  Speichern
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Timetable Image Scan & Review Modal */}
      {showScanModal && (
        <div className="absolute inset-0 z-40 bg-slate-950/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Stundenplan per Foto einlesen
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Fotografiere oder lade deinen Stundenplan hoch — Zeiten und Fächer werden automatisch erkannt.
                </p>
              </div>
              <button
                type="button"
                disabled={scanningPlan || savingScanned}
                onClick={() => setShowScanModal(false)}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto os-scroll p-5 space-y-4">
              {scanError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 p-3 text-xs text-rose-700 dark:text-rose-200 flex items-center justify-between gap-2">
                  <span>{scanError}</span>
                  <button
                    type="button"
                    onClick={() => setScanError(null)}
                    className="cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {scanningPlan ? (
                <div className="rounded-2xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 p-8 flex flex-col items-center justify-center gap-3 text-center">
                  <Loader2 className="w-7 h-7 animate-spin text-sky-600" />
                  <div className="text-sm font-medium text-slate-900 dark:text-white">
                    Stundenplan wird analysiert...
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Fächer, Uhrzeiten, Räume und Lehrkräfte werden erkannt.
                  </p>
                </div>
              ) : scannedEntries.length === 0 ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverScan(true);
                  }}
                  onDragLeave={() => setDragOverScan(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverScan(false);
                    const f = e.dataTransfer.files?.[0];
                    if (f) void handleScanTimetableFile(f);
                  }}
                  className={`rounded-2xl border-2 border-dashed p-6 text-center space-y-4 transition-colors ${
                    dragOverScan
                      ? 'border-teal-500 bg-teal-50/60 dark:bg-teal-950/30'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => scanCameraInputRef.current?.click()}
                      className="min-h-[48px] px-5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Camera className="w-4 h-4" />
                      <span>Stundenplan abfotografieren</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => scanFileInputRef.current?.click()}
                      className="min-h-[48px] px-5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <ImageUp className="w-4 h-4" />
                      <span>Foto / Screenshot wählen</span>
                    </button>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Unterstützt Fotos, Screenshots (JPG, PNG, WebP) oder Drag & Drop.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {scannedEntries.length} Stunden erkannt — vor dem Übernehmen prüfbar:
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setScannedEntries([]);
                        setScanError(null);
                      }}
                      className="text-xs text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                    >
                      Anderes Bild wählen
                    </button>
                  </div>

                  <div className="space-y-2 max-h-[48vh] overflow-y-auto os-scroll pr-1">
                    {scannedEntries.map((item, idx) => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <select
                              value={item.day}
                              onChange={(e) => {
                                const day = Number(e.target.value) as ScheduleDay;
                                setScannedEntries((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, day } : row))
                                );
                              }}
                              className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
                            >
                              {WEEKDAYS_FULL.map((w, dIdx) => (
                                <option key={w} value={dIdx}>
                                  {w}
                                </option>
                              ))}
                            </select>

                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={5}
                              value={item.startTime}
                              onChange={(e) => {
                                setScanError(null);
                                setScannedEntries((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, startTime: e.target.value } : row
                                  )
                                );
                              }}
                              onBlur={(e) => {
                                const norm = normalizeTimeString(e.target.value);
                                if (norm) {
                                  setScannedEntries((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, startTime: norm } : row
                                    )
                                  );
                                }
                              }}
                              className="w-16 h-8 px-1.5 text-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono-tabular"
                            />
                            <span className="text-xs text-slate-400">–</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={5}
                              value={item.endTime}
                              onChange={(e) => {
                                setScanError(null);
                                setScannedEntries((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, endTime: e.target.value } : row
                                  )
                                );
                              }}
                              onBlur={(e) => {
                                const norm = normalizeTimeString(e.target.value);
                                if (norm) {
                                  setScannedEntries((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, endTime: norm } : row
                                    )
                                  );
                                }
                              }}
                              className="w-16 h-8 px-1.5 text-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono-tabular"
                            />
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setScannedEntries((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="Zeile entfernen"
                            className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={item.subject}
                            onChange={(e) =>
                              setScannedEntries((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, subject: e.target.value } : row
                                )
                              )
                            }
                            placeholder="Fach"
                            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                          />
                          <input
                            type="text"
                            value={item.room}
                            onChange={(e) =>
                              setScannedEntries((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, room: e.target.value } : row
                                )
                              )
                            }
                            placeholder="Raum"
                            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                          />
                          <input
                            type="text"
                            value={item.teacher}
                            onChange={(e) =>
                              setScannedEntries((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, teacher: e.target.value } : row
                                )
                              )
                            }
                            placeholder="Lehrkraft"
                            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {scannedEntries.length > 0 && !scanningPlan && (
              <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 flex flex-wrap items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  disabled={savingScanned}
                  onClick={() => void handleApplyScannedPlan(false)}
                  className="min-h-[42px] px-4 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Zu Plan hinzufügen</span>
                </button>
                <button
                  type="button"
                  disabled={savingScanned}
                  onClick={() => void handleApplyScannedPlan(true)}
                  className="min-h-[42px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {savingScanned ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Plan ersetzen & speichern</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
