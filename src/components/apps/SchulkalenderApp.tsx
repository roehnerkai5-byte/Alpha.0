import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  ClipboardCheck,
  Download,
  FileText,
  GraduationCap,
  Image as ImageIcon,
  Pencil,
  Plus,
  Presentation,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { normalizeHexColor, SUBJECT_COLOR_PALETTE } from '../../lib/colors';
import {
  exportHomeworkSolutionAsWord,
  renderHomeworkDocPreviewDataUrl,
} from '../../lib/docExport';
import { deleteHomework, saveHomework } from '../../lib/storage';
import type {
  CalendarEntryType,
  GroupPresentation,
  HomeworkItem,
  HomeworkPriority,
  OrdnerMappe,
  ScannedDocRecord,
  ScheduleEntry,
} from '../../types/os';
import { addDaysIsoDate, formatDueDateLabel, getTodayIsoDate } from './HausaufgabenApp';

interface SchulkalenderAppProps {
  homeworks: HomeworkItem[];
  scheduleEntries: ScheduleEntry[];
  mappen: OrdnerMappe[];
  scannedDocs: ScannedDocRecord[];
  presentations: GroupPresentation[];
  isPhoneLayout: boolean;
  onHomeworksChanged: () => Promise<void>;
  onCloudSyncHomework?: (item: HomeworkItem) => Promise<void>;
  onCloudDeleteHomework?: (id: string) => Promise<void>;
  onOpenScannerDoc?: (docId: string) => void;
  onOpenPresentation?: (presentationId: string) => void;
}

const WEEKDAYS_DE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const MONTHS_DE = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

export function getCalendarEntryType(hw: HomeworkItem): CalendarEntryType {
  if (hw?.entryType === 'referat' || hw?.entryType === 'klausur') {
    return hw.entryType;
  }
  return 'hausaufgabe';
}

export function getEntryTypeMeta(type: CalendarEntryType): {
  label: string;
  shortLabel: string;
  badgeClass: string;
  dotColor: string;
} {
  if (type === 'referat') {
    return {
      label: 'Referat',
      shortLabel: 'Ref.',
      badgeClass:
        'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-400/30',
      dotColor: '#6366F1',
    };
  }
  if (type === 'klausur') {
    return {
      label: 'Klausur',
      shortLabel: 'Kls.',
      badgeClass:
        'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-400/30',
      dotColor: '#E11D48',
    };
  }
  return {
    label: 'Hausaufgabe',
    shortLabel: 'HA',
    badgeClass:
      'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-400/30',
    dotColor: '#0284C7',
  };
}

function toIsoDate(year: number, monthZeroIdx: number, day: number): string {
  return `${year}-${String(monthZeroIdx + 1).padStart(2, '0')}-${String(day).padStart(
    2,
    '0'
  )}`;
}

export const SchulkalenderApp: React.FC<SchulkalenderAppProps> = ({
  homeworks,
  scheduleEntries,
  mappen,
  scannedDocs,
  presentations,
  isPhoneLayout,
  onHomeworksChanged,
  onCloudSyncHomework,
  onCloudDeleteHomework,
  onOpenScannerDoc,
  onOpenPresentation,
}) => {
  const todayIso = getTodayIsoDate();
  const [calCursor, setCalCursor] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [selectedDateFilter, setSelectedDateFilter] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<'alle' | CalendarEntryType>('alle');
  const [showCompleted, setShowCompleted] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Modal state for create / edit
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formType, setFormType] = useState<CalendarEntryType>('hausaufgabe');
  const [formTitle, setFormTitle] = useState('');
  const [formSubject, setFormSubject] = useState('');
  const [formCe, setFormCe] = useState('');
  const [formDueDate, setFormDueDate] = useState(() => addDaysIsoDate(1));
  const [formDueTime, setFormDueTime] = useState('');
  const [formPriority, setFormPriority] = useState<HomeworkPriority>('normal');
  const [formNotes, setFormNotes] = useState('');
  const [formColor, setFormColor] = useState('#0284C7');

  // DOC preview image modal
  const [docImagePreview, setDocImagePreview] = useState<{
    hw: HomeworkItem;
    imageUrl: string;
  } | null>(null);

  const subjectPresets = useMemo(() => {
    const map = new Map<string, { subject: string; ce: string; color: string }>();
    for (const m of Array.isArray(mappen) ? mappen : []) {
      if (!m) continue;
      const subj = String(m.subject || m.ce || '').trim();
      if (!subj) continue;
      const key = subj.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          subject: subj,
          ce: String(m.ce || '').trim(),
          color: normalizeHexColor(m.color),
        });
      }
    }
    for (const s of Array.isArray(scheduleEntries) ? scheduleEntries : []) {
      if (!s) continue;
      const subj = String(s.subject || '').trim();
      if (!subj) continue;
      const key = subj.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          subject: subj,
          ce: String(s.ce || '').trim(),
          color: normalizeHexColor(s.color),
        });
      }
    }
    return Array.from(map.values());
  }, [mappen, scheduleEntries]);

  const counts = useMemo(() => {
    let hausaufgaben = 0;
    let referate = 0;
    let klausuren = 0;
    let erledigt = 0;
    for (const hw of Array.isArray(homeworks) ? homeworks : []) {
      if (!hw) continue;
      if (hw.completed) {
        erledigt++;
        continue;
      }
      const t = getCalendarEntryType(hw);
      if (t === 'referat') referate++;
      else if (t === 'klausur') klausuren++;
      else hausaufgaben++;
    }
    return { hausaufgaben, referate, klausuren, erledigt, open: hausaufgaben + referate + klausuren };
  }, [homeworks]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (Array.isArray(homeworks) ? homeworks : [])
      .filter((h) => {
        if (!h) return false;
        if (!showCompleted && h.completed) return false;
        const t = getCalendarEntryType(h);
        if (typeFilter !== 'alle' && t !== typeFilter) return false;
        if (selectedDateFilter && h.dueDate !== selectedDateFilter) return false;
        if (!q) return true;
        return (
          String(h.title || '').toLowerCase().includes(q) ||
          String(h.subject || '').toLowerCase().includes(q) ||
          String(h.ce || '').toLowerCase().includes(q) ||
          String(h.notes || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        const aDue = String(a.dueDate || '');
        const bDue = String(b.dueDate || '');
        if (aDue !== bDue) return aDue.localeCompare(bDue);
        return String(a.dueTime || '23:59').localeCompare(String(b.dueTime || '23:59'));
      });
  }, [homeworks, searchQuery, selectedDateFilter, showCompleted, typeFilter]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, HomeworkItem[]>();
    for (const hw of Array.isArray(homeworks) ? homeworks : []) {
      if (!hw || !hw.dueDate) continue;
      if (!showCompleted && hw.completed) continue;
      if (typeFilter !== 'alle' && getCalendarEntryType(hw) !== typeFilter) continue;
      const arr = map.get(hw.dueDate) ?? [];
      arr.push(hw);
      map.set(hw.dueDate, arr);
    }
    return map;
  }, [homeworks, showCompleted, typeFilter]);

  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(calCursor.year, calCursor.month, 1);
    const daysInMonth = new Date(calCursor.year, calCursor.month + 1, 0).getDate();
    // Convert JS getDay() (0=Sun..6=Sat) to Monday-first (0=Mon..6=Sun)
    const startOffset = (firstOfMonth.getDay() + 6) % 7;
    const cells: Array<{ iso: string | null; day: number | null }> = [];
    for (let i = 0; i < startOffset; i++) {
      cells.push({ iso: null, day: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        iso: toIsoDate(calCursor.year, calCursor.month, d),
        day: d,
      });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ iso: null, day: null });
    }
    return cells;
  }, [calCursor]);

  const shiftMonth = (delta: number) => {
    setCalCursor((prev) => {
      const next = new Date(prev.year, prev.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  const openCreateModal = (presetType: CalendarEntryType = 'hausaufgabe', presetDate?: string) => {
    const firstPreset = subjectPresets[0];
    setEditingId(null);
    setFormType(presetType);
    setFormTitle('');
    setFormSubject(firstPreset?.subject || '');
    setFormCe(firstPreset?.ce || '');
    setFormDueDate(presetDate || selectedDateFilter || addDaysIsoDate(1));
    setFormDueTime('');
    setFormPriority(presetType === 'klausur' || presetType === 'referat' ? 'hoch' : 'normal');
    setFormNotes('');
    setFormColor(
      presetType === 'referat'
        ? '#6366F1'
        : presetType === 'klausur'
        ? '#E11D48'
        : firstPreset?.color || '#0284C7'
    );
    setShowModal(true);
  };

  const openEditModal = (hw: HomeworkItem) => {
    const t = getCalendarEntryType(hw);
    setEditingId(hw.id);
    setFormType(t);
    setFormTitle(hw.title);
    setFormSubject(hw.subject);
    setFormCe(hw.ce || '');
    setFormDueDate(hw.dueDate || addDaysIsoDate(1));
    setFormDueTime(hw.dueTime || '');
    setFormPriority(hw.priority);
    setFormNotes(hw.notes || '');
    setFormColor(normalizeHexColor(hw.color, getEntryTypeMeta(t).dotColor));
    setShowModal(true);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = formTitle.trim();
    if (!cleanTitle) return;
    const existing = editingId ? homeworks.find((h) => h.id === editingId) : undefined;
    const nowTs = Date.now();
    const item: HomeworkItem = {
      id: existing?.id || `hw_${nowTs}_${Math.random().toString(36).slice(2, 6)}`,
      title: cleanTitle.slice(0, 200),
      subject: (formSubject.trim() || 'Allgemein').slice(0, 120),
      ce: formCe.trim() ? formCe.trim().slice(0, 60) : undefined,
      entryType: formType,
      dueDate: /^\d{4}-\d{2}-\d{2}$/.test(formDueDate) ? formDueDate : todayIso,
      dueTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(formDueTime.trim())
        ? formDueTime.trim()
        : undefined,
      notes: formNotes.trim() ? formNotes.trim().slice(0, 2000) : undefined,
      priority: formPriority,
      completed: existing?.completed ?? false,
      color: normalizeHexColor(formColor),
      linkedDocId: existing?.linkedDocId,
      linkedPresentationId: existing?.linkedPresentationId,
      docFileName: existing?.docFileName,
      docBodyText: existing?.docBodyText,
      createdAt: existing?.createdAt ?? nowTs,
      updatedAt: nowTs,
    };

    await saveHomework(item);
    await onHomeworksChanged();
    setShowModal(false);
    if (onCloudSyncHomework) {
      void onCloudSyncHomework(item);
    }
  };

  const handleToggleCompleted = async (hw: HomeworkItem) => {
    const updated: HomeworkItem = {
      ...hw,
      completed: !hw.completed,
      updatedAt: Date.now(),
    };
    await saveHomework(updated);
    await onHomeworksChanged();
    if (onCloudSyncHomework) {
      void onCloudSyncHomework(updated);
    }
  };

  const handleDelete = async (id: string) => {
    await deleteHomework(id);
    await onHomeworksChanged();
    if (onCloudDeleteHomework) {
      void onCloudDeleteHomework(id);
    }
  };

  const handleOpenDocImage = (hw: HomeworkItem) => {
    const linkedDoc = hw.linkedDocId
      ? scannedDocs.find((d) => d.id === hw.linkedDocId)
      : undefined;
    const bodyText = hw.docBodyText || linkedDoc?.content || hw.notes || hw.title;
    const imgUrl =
      linkedDoc?.solutionImageDataUrl ||
      renderHomeworkDocPreviewDataUrl({
        title: hw.title,
        subject: hw.subject,
        ce: hw.ce,
        dueDate: hw.dueDate,
        dueTime: hw.dueTime,
        bodyText,
        createdAt: hw.createdAt,
      });
    if (imgUrl) {
      setDocImagePreview({ hw, imageUrl: imgUrl });
    }
  };

  const handleDownloadHomeworkDoc = async (hw: HomeworkItem) => {
    const linkedDoc = hw.linkedDocId
      ? scannedDocs.find((d) => d.id === hw.linkedDocId)
      : undefined;
    await exportHomeworkSolutionAsWord({
      title: hw.title,
      subject: hw.subject,
      ce: hw.ce,
      dueDate: hw.dueDate,
      dueTime: hw.dueTime,
      summary: hw.notes,
      bodyText: hw.docBodyText || linkedDoc?.content || hw.notes || hw.title,
      createdAt: hw.createdAt,
    });
  };

  return (
    <div className="h-full flex flex-col bg-white dark:bg-slate-900 overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/80 dark:bg-slate-900/80 shrink-0">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <CalendarIcon className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <span>Schulkalender</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono-tabular">
            {counts.hausaufgaben} Hausaufgaben · {counts.referate} Referate · {counts.klausuren}{' '}
            Klausuren
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => openCreateModal('hausaufgabe')}
            className="min-h-[38px] px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Hausaufgabe</span>
          </button>
          <button
            type="button"
            onClick={() => openCreateModal('referat')}
            className="min-h-[38px] px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Presentation className="w-3.5 h-3.5" />
            <span>Referat</span>
          </button>
          <button
            type="button"
            onClick={() => openCreateModal('klausur')}
            className="min-h-[38px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <GraduationCap className="w-3.5 h-3.5" />
            <span>Klausur</span>
          </button>
        </div>
      </div>

      {/* Category & Search Filters */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 shrink-0">
        <div className="flex flex-wrap items-center bg-slate-100 dark:bg-slate-800 rounded-xl p-0.5 gap-0.5">
          {(
            [
              { id: 'alle', label: `Alle (${counts.open})` },
              { id: 'hausaufgabe', label: `Hausaufgaben (${counts.hausaufgaben})` },
              { id: 'referat', label: `Referate (${counts.referate})` },
              { id: 'klausur', label: `Klausuren (${counts.klausuren})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTypeFilter(tab.id)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                typeFilter === tab.id
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowCompleted((v) => !v)}
          className={`h-9 px-3 rounded-xl border text-xs font-medium cursor-pointer transition-colors ${
            showCompleted
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300'
              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
          }`}
        >
          Erledigte ({counts.erledigt})
        </button>

        <div className={`relative ${isPhoneLayout ? 'w-full' : 'flex-1 min-w-[170px]'}`}>
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Fach, Thema oder Datum suchen…"
            className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
        </div>
      </div>

      {/* Main Split View: Month Calendar + Upcoming Agenda */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Month Calendar */}
        <div className="lg:w-[370px] xl:w-[400px] border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 overflow-y-auto os-scroll shrink-0 bg-slate-50/40 dark:bg-slate-950/30">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              {MONTHS_DE[calCursor.month]} {calCursor.year}
            </h3>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label="Vorheriger Monat"
                className="w-8 h-8 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  setCalCursor({ year: now.getFullYear(), month: now.getMonth() });
                  setSelectedDateFilter(null);
                }}
                className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                Heute
              </button>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                aria-label="Nächster Monat"
                className="w-8 h-8 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center mb-1.5">
            {WEEKDAYS_DE.map((wd) => (
              <div
                key={wd}
                className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 py-1"
              >
                {wd}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {calendarCells.map((cell, idx) => {
              if (!cell.iso || !cell.day) {
                return <div key={`empty_${idx}`} className="h-11 sm:h-12" />;
              }
              const dayEvents = eventsByDate.get(cell.iso) ?? [];
              const isToday = cell.iso === todayIso;
              const isSelected = selectedDateFilter === cell.iso;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() =>
                    setSelectedDateFilter((prev) => (prev === cell.iso ? null : cell.iso))
                  }
                  className={`h-11 sm:h-12 rounded-xl p-1 flex flex-col items-center justify-between border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                      : isToday
                      ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-400 text-sky-900 dark:text-sky-100'
                      : 'bg-white dark:bg-slate-900 border-slate-200/70 dark:border-slate-800 text-slate-800 dark:text-slate-200 hover:border-sky-400'
                  }`}
                >
                  <span className="text-xs font-mono-tabular font-semibold leading-none mt-0.5">
                    {cell.day}
                  </span>
                  {dayEvents.length > 0 ? (
                    <div className="flex items-center gap-0.5 mb-0.5">
                      {dayEvents.slice(0, 3).map((ev) => {
                        const meta = getEntryTypeMeta(getCalendarEntryType(ev));
                        return (
                          <span
                            key={ev.id}
                            className="w-1.5 h-1.5 rounded-full"
                            style={{
                              backgroundColor: isSelected ? '#FFFFFF' : meta.dotColor,
                            }}
                          />
                        );
                      })}
                    </div>
                  ) : (
                    <span className="h-1.5" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Legend */}
          <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#0284C7]" />
              Hausaufgabe
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#6366F1]" />
              Referat
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#E11D48]" />
              Klausur
            </span>
          </div>
        </div>

        {/* Chronological Event List */}
        <div className="flex-1 overflow-y-auto os-scroll p-4 space-y-2.5">
          {selectedDateFilter && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-100">
              <span>
                Gefiltert auf{' '}
                <strong className="font-mono-tabular">
                  {selectedDateFilter.split('-').reverse().join('.')}
                </strong>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openCreateModal('hausaufgabe', selectedDateFilter)}
                  className="px-2.5 py-1 rounded-lg bg-sky-600 text-white font-semibold cursor-pointer"
                >
                  + Termin an diesem Tag
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDateFilter(null)}
                  className="underline cursor-pointer"
                >
                  Alle Tage
                </button>
              </div>
            </div>
          )}

          {filteredItems.length === 0 ? (
            <div className="max-w-md mx-auto mt-8 p-6 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 text-center">
              <CalendarIcon className="w-8 h-8 text-sky-600 dark:text-sky-400 mx-auto mb-2.5" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {selectedDateFilter
                  ? 'Keine Einträge an diesem Datum'
                  : 'Keine anstehenden Termine im Schulkalender'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
                Trage Hausaufgaben, Referate (PowerPoint) oder Klausuren ein — sie erscheinen
                live auf deinem Tablet und deiner Smartwatch.
              </p>
              <button
                type="button"
                onClick={() => openCreateModal(typeFilter === 'alle' ? 'hausaufgabe' : typeFilter)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Termin anlegen</span>
              </button>
            </div>
          ) : (
            filteredItems.map((hw) => {
              const t = getCalendarEntryType(hw);
              const meta = getEntryTypeMeta(t);
              const due = formatDueDateLabel(hw.dueDate);
              const linkedDoc = hw.linkedDocId
                ? scannedDocs.find((d) => d.id === hw.linkedDocId)
                : undefined;
              const linkedDeck = hw.linkedPresentationId
                ? presentations.find((p) => p.id === hw.linkedPresentationId)
                : undefined;
              const hasDocContent = Boolean(hw.docBodyText || linkedDoc?.solutionImageDataUrl || linkedDoc?.content);

              return (
                <div
                  key={hw.id}
                  className={`rounded-2xl border p-3.5 transition-colors flex items-start gap-3 ${
                    hw.completed
                      ? 'bg-slate-50/70 dark:bg-slate-800/35 border-slate-200/70 dark:border-slate-800 opacity-75'
                      : due.urgency === 'overdue'
                      ? 'bg-rose-50/50 dark:bg-rose-950/15 border-rose-200 dark:border-rose-900/60'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleToggleCompleted(hw)}
                    aria-label={hw.completed ? `${hw.title} wieder öffnen` : `${hw.title} abhaken`}
                    className={`mt-0.5 w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                      hw.completed
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'border-slate-300 dark:border-slate-600 hover:border-sky-600 bg-white dark:bg-slate-800'
                    }`}
                  >
                    {hw.completed && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold inline-flex items-center gap-1 ${meta.badgeClass}`}
                      >
                        {t === 'referat' ? (
                          <Presentation className="w-3 h-3" />
                        ) : t === 'klausur' ? (
                          <GraduationCap className="w-3 h-3" />
                        ) : (
                          <ClipboardCheck className="w-3 h-3" />
                        )}
                        <span>{meta.label}</span>
                      </span>

                      <span
                        className={`text-sm font-semibold ${
                          hw.completed
                            ? 'line-through text-slate-500 dark:text-slate-400'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {hw.title}
                      </span>

                      {hw.priority === 'hoch' && !hw.completed && (
                        <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 inline-flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" />
                          <span>Wichtig</span>
                        </span>
                      )}
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {hw.ce ? `${hw.ce} · ${hw.subject}` : hw.subject}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-mono-tabular inline-flex items-center gap-1 ${
                          hw.completed
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : due.urgency === 'overdue'
                            ? 'text-rose-600 dark:text-rose-400 font-semibold'
                            : due.urgency === 'today'
                            ? 'text-amber-600 dark:text-amber-400 font-semibold'
                            : ''
                        }`}
                      >
                        <CalendarIcon className="w-3 h-3" />
                        <span>{hw.completed ? 'Erledigt' : due.label}</span>
                        {hw.dueTime && (
                          <>
                            <Clock className="w-3 h-3 ml-1" />
                            <span>{hw.dueTime}</span>
                          </>
                        )}
                      </span>
                    </div>

                    {hw.notes && (
                      <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line">
                        {hw.notes}
                      </p>
                    )}

                    {(hasDocContent || linkedDoc || linkedDeck) && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {hasDocContent && (
                          <button
                            type="button"
                            onClick={() => handleOpenDocImage(hw)}
                            className="min-h-[32px] px-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <ImageIcon className="w-3 h-3" />
                            <span>DOC als Bild ansehen</span>
                          </button>
                        )}
                        {hasDocContent && (
                          <button
                            type="button"
                            onClick={() => void handleDownloadHomeworkDoc(hw)}
                            className="min-h-[32px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                            <span>.DOC laden</span>
                          </button>
                        )}
                        {linkedDoc && onOpenScannerDoc && (
                          <button
                            type="button"
                            onClick={() => onOpenScannerDoc(linkedDoc.id)}
                            className="min-h-[32px] px-2.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FileText className="w-3 h-3" />
                            <span>Im Scanner</span>
                          </button>
                        )}
                        {linkedDeck && onOpenPresentation && (
                          <button
                            type="button"
                            onClick={() => onOpenPresentation(linkedDeck.id)}
                            className="min-h-[32px] px-2.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <BookOpen className="w-3 h-3" />
                            <span>PowerPoint öffnen</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditModal(hw)}
                      title="Bearbeiten"
                      aria-label="Termin bearbeiten"
                      className="w-9 h-9 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center justify-center cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(hw.id)}
                      title="Löschen"
                      aria-label="Termin löschen"
                      className="w-9 h-9 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Create / Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {editingId ? 'Schulkalender-Eintrag bearbeiten' : 'Neuer Schulkalender-Eintrag'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} className="p-5 space-y-4 overflow-y-auto os-scroll">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Kategorie
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'hausaufgabe', label: 'Hausaufgabe' },
                      { id: 'referat', label: 'Referat' },
                      { id: 'klausur', label: 'Klausur' },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setFormType(cat.id);
                        setFormColor(getEntryTypeMeta(cat.id).dotColor);
                        if (cat.id === 'referat' || cat.id === 'klausur') {
                          setFormPriority('hoch');
                        }
                      }}
                      className={`h-10 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                        formType === cat.id
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Titel / Thema *
                </label>
                <input
                  type="text"
                  required
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder={
                    formType === 'referat'
                      ? 'z. B. PowerPoint: Pflege bei Diabetes'
                      : formType === 'klausur'
                      ? 'z. B. Klausur Anatomie & Vitalzeichen'
                      : 'z. B. Fallbeispiel Pflegeplanung'
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              {subjectPresets.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {subjectPresets.slice(0, 8).map((p) => (
                    <button
                      key={`${p.ce}-${p.subject}`}
                      type="button"
                      onClick={() => {
                        setFormSubject(p.subject);
                        setFormCe(p.ce);
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-sky-400 text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      <span
                        className="w-2 h-2 rounded-xs shrink-0"
                        style={{ backgroundColor: p.color }}
                      />
                      <span className="truncate max-w-[150px]">
                        {p.ce ? `${p.ce} · ${p.subject}` : p.subject}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Fach
                  </label>
                  <input
                    type="text"
                    value={formSubject}
                    onChange={(e) => setFormSubject(e.target.value)}
                    placeholder="z. B. Pflegeprozess"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    CE / Lernfeld (optional)
                  </label>
                  <input
                    type="text"
                    value={formCe}
                    onChange={(e) => setFormCe(e.target.value)}
                    placeholder="z. B. CE 04"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Datum
                  </label>
                  <input
                    type="date"
                    required
                    value={formDueDate}
                    onChange={(e) => setFormDueDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white font-mono-tabular"
                  />
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    {[
                      { label: 'Heute', days: 0 },
                      { label: 'Morgen', days: 1 },
                      { label: '+7 T.', days: 7 },
                      { label: '+14 T.', days: 14 },
                    ].map((q) => (
                      <button
                        key={q.label}
                        type="button"
                        onClick={() => setFormDueDate(addDaysIsoDate(q.days))}
                        className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Uhrzeit & Priorität
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      value={formDueTime}
                      onChange={(e) => setFormDueTime(e.target.value)}
                      className="h-10 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white font-mono-tabular"
                    />
                    <div className="flex-1 flex bg-slate-100 dark:bg-slate-800 rounded-xl p-1">
                      <button
                        type="button"
                        onClick={() => setFormPriority('normal')}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                          formPriority === 'normal'
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-500'
                        }`}
                      >
                        Normal
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormPriority('hoch')}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                          formPriority === 'hoch'
                            ? 'bg-rose-600 text-white shadow-xs'
                            : 'text-slate-500'
                        }`}
                      >
                        Wichtig
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {SUBJECT_COLOR_PALETTE.slice(0, 12).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setFormColor(c)}
                    aria-label={`Farbe ${c}`}
                    className={`w-6 h-6 rounded-md cursor-pointer ${
                      formColor.toUpperCase() === c.toUpperCase()
                        ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white scale-110'
                        : ''
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Notizen / Themen / Hilfsmittel (optional)
                </label>
                <textarea
                  rows={3}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="Schwerpunkte, Lernblätter, Raum oder Gruppenmitglieder…"
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {editingId ? 'Speichern' : 'Im Schulkalender eintragen'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Homework .DOC Rendered Image Viewer Modal */}
      {docImagePreview && (
        <div
          onClick={() => setDocImagePreview(null)}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {docImagePreview.hw.title}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {docImagePreview.hw.subject} · .DOC Bildansicht
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDownloadHomeworkDoc(docImagePreview.hw)}
                  className="min-h-[36px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>.DOC laden</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDocImagePreview(null)}
                  className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <img
              src={docImagePreview.imageUrl}
              alt={`${docImagePreview.hw.title} DOC Bild`}
              className="w-full max-h-[78vh] object-contain rounded-xl bg-white border border-slate-200 dark:border-slate-800"
            />
          </div>
        </div>
      )}
    </div>
  );
};
