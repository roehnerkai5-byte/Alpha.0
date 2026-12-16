import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookMarked,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  ListOrdered,
  Paperclip,
  Pencil,
  PenTool,
  Plus,
  ScanLine,
  Search,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { normalizeHexColor, SUBJECT_COLOR_PALETTE } from '../../lib/colors';
import { renderNotebookPageToDataUrl } from '../../lib/collegeblockRenderer';
import {
  exportDataUrlFile,
  exportMappeAsPdf,
  exportMappeNoteAsPdf,
  exportMappeNoteAsWord,
} from '../../lib/docExport';
import {
  deleteMappe,
  dismissMappeSuggestion,
  getDismissedMappeSuggestions,
  getNotebookPages,
  saveMappe,
} from '../../lib/storage';
import { rankCollegeblockPagesForWorksheet } from '../../lib/worksheetRenderer';
import type {
  AttachedCollegeblockPage,
  MappeNote,
  Notebook,
  NotebookPage,
  OrdnerMappe,
  ScannedDocRecord,
  ScheduleEntry,
} from '../../types/os';

const MAPPE_COLORS = SUBJECT_COLOR_PALETTE;

type BinderSection = 'cover' | 'toc' | 'sheets' | 'compose';
type SheetDisplayMode = 'single' | 'all';

export interface ScheduleMappeSuggestion {
  key: string;
  ce: string;
  subject: string;
  teacher: string;
  color: string;
}

function normalizeText(val: string | undefined): string {
  return (val || '').trim().toLowerCase();
}

export function formatMappeTitle(ce: string, teacher: string): string {
  const cleanCe = String(ce ?? '').trim() || 'CE';
  const cleanTeacher = String(teacher ?? '').trim() || 'Ohne Lehrkraft';
  return `${cleanCe} - ${cleanTeacher}`;
}

function darkenHex(hex: string, factor = 0.24): string {
  const clean = normalizeHexColor(hex, '#0284C7').slice(1);
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * (1 - factor)));
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * (1 - factor)));
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * (1 - factor)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b
    .toString(16)
    .padStart(2, '0')}`;
}

function isLightHex(hex: string): boolean {
  const clean = normalizeHexColor(hex, '#0284C7').slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.68;
}

function getNoteKindLabel(n: MappeNote): string {
  if (n.attachmentType === 'collegeblock') {
    return `Collegeblock${n.pageNumber ? ` · S. ${n.pageNumber}` : ''}`;
  }
  if (n.attachmentType === 'pdf') return 'PDF-Dokument';
  if (n.attachmentType === 'doc') return 'Word (.DOC)';
  if (n.attachmentType === 'scan') return 'Arbeitsblatt-Scan';
  return 'Notizblatt';
}

export function computeMissingScheduleMappen(
  scheduleEntries: ScheduleEntry[],
  mappen: OrdnerMappe[],
  dismissedKeys: string[]
): ScheduleMappeSuggestion[] {
  const safeEntries = Array.isArray(scheduleEntries) ? scheduleEntries : [];
  const safeMappen = Array.isArray(mappen) ? mappen : [];
  const safeDismissed = Array.isArray(dismissedKeys) ? dismissedKeys : [];
  const seen = new Set<string>();
  const suggestions: ScheduleMappeSuggestion[] = [];

  for (const entry of safeEntries) {
    if (!entry) continue;
    const subj = String(entry.subject ?? '').trim();
    const ce = (String(entry.ce ?? '').trim() || `CE ${subj}`).trim();
    const teacher = String(entry.teacher ?? '').trim() || 'Lehrkraft';
    const key = `${normalizeText(subj)}::${normalizeText(entry.teacher)}`;

    if (!subj || seen.has(key) || safeDismissed.includes(key)) continue;
    seen.add(key);

    const exists = safeMappen.some((m) => {
      if (!m) return false;
      const mCe = normalizeText(m.ce);
      const mSubj = normalizeText(m.subject);
      const mTeacher = normalizeText(m.teacher);
      const targetSubj = normalizeText(subj);
      const targetCe = normalizeText(ce);
      const targetTeacher = normalizeText(entry.teacher);

      const subjectMatches =
        mSubj === targetSubj ||
        mCe === targetCe ||
        mCe === targetSubj ||
        mCe.includes(targetSubj);

      const teacherMatches =
        !targetTeacher || !mTeacher || mTeacher === targetTeacher;

      return subjectMatches && teacherMatches;
    });

    if (!exists) {
      suggestions.push({
        key,
        ce,
        subject: subj,
        teacher,
        color: entry.color || '#0284C7',
      });
    }
  }

  return suggestions;
}

interface MeinOrdnerAppProps {
  mappen: OrdnerMappe[];
  scheduleEntries: ScheduleEntry[];
  scannedDocs?: ScannedDocRecord[];
  notebooks?: Notebook[];
  isPhoneLayout: boolean;
  onMappenChanged: () => Promise<void>;
  onCloudSyncMappe?: (mappe: OrdnerMappe) => Promise<void>;
  onCloudDeleteMappe?: (id: string) => Promise<void>;
  onOpenCollegeblock: () => void;
}

export const MeinOrdnerApp: React.FC<MeinOrdnerAppProps> = ({
  mappen,
  scheduleEntries,
  scannedDocs = [],
  notebooks = [],
  isPhoneLayout,
  onMappenChanged,
  onCloudSyncMappe,
  onCloudDeleteMappe,
  onOpenCollegeblock,
}) => {
  const [selectedMappeId, setSelectedMappeId] = useState<string | null>(null);
  const [binderSection, setBinderSection] = useState<BinderSection>('cover');
  const [sheetDisplayMode, setSheetDisplayMode] = useState<SheetDisplayMode>('single');
  const [activeSheetIdx, setActiveSheetIdx] = useState<number>(0);

  const [searchQuery, setSearchQuery] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingMappeId, setEditingMappeId] = useState<string | null>(null);
  const [dismissedKeys, setDismissedKeys] = useState<string[]>(() =>
    getDismissedMappeSuggestions()
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Manual create / edit form fields
  const [formCe, setFormCe] = useState('CE ');
  const [formSubject, setFormSubject] = useState('');
  const [formTeacher, setFormTeacher] = useState('');
  const [formColor, setFormColor] = useState(MAPPE_COLORS[0]);

  // Inside Mappe: new/edit note
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editNoteTitle, setEditNoteTitle] = useState('');
  const [editNoteContent, setEditNoteContent] = useState('');

  // Lightbox zoom viewer
  const [previewNote, setPreviewNote] = useState<MappeNote | null>(null);
  const [previewZoom, setPreviewZoom] = useState<number>(1);

  // Import ("Blatt / Scan einheften") modal
  const [showImportModal, setShowImportModal] = useState(false);
  const [importTab, setImportTab] = useState<'collegeblock' | 'scans'>('collegeblock');
  const [notebookPagesByBook, setNotebookPagesByBook] = useState<
    { notebook: Notebook; pages: NotebookPage[] }[]
  >([]);
  const [loadingImport, setLoadingImport] = useState(false);

  // Inside Mappe: search, type filter & full PDF export
  const [noteFilterType, setNoteFilterType] = useState<'all' | 'note' | 'collegeblock' | 'scan'>('all');
  const [noteSearchQuery, setNoteSearchQuery] = useState('');
  const [exportingMappePdf, setExportingMappePdf] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [clipTargetNoteId, setClipTargetNoteId] = useState<string | null>(null);
  const [clipAllPages, setClipAllPages] = useState<NotebookPage[]>([]);
  const [loadingClipPages, setLoadingClipPages] = useState(false);

  const selectedMappe = mappen.find((m) => m.id === selectedMappeId) ?? null;

  const openMappe = (id: string, initialSection: BinderSection = 'cover') => {
    setExportError(null);
    setNoteFilterType('all');
    setNoteSearchQuery('');
    setEditingNoteId(null);
    setActiveSheetIdx(0);
    setBinderSection(initialSection);
    setSelectedMappeId(id);
  };

  // Preserve binder page index lookup against full sheet list so TOC "Blatt N" matches sheet "Blatt N"
  const sheetIndexById = useMemo(() => {
    const map = new Map<string, number>();
    if (!selectedMappe) return map;
    selectedMappe.notes.forEach((n, idx) => {
      map.set(n.id, idx);
    });
    return map;
  }, [selectedMappe]);

  const filteredNotes = useMemo(() => {
    if (!selectedMappe) return [];
    const q = noteSearchQuery.trim().toLowerCase();
    return selectedMappe.notes.filter((n) => {
      if (noteFilterType === 'note') {
        if (n.attachmentType && n.attachmentType !== 'note') return false;
      } else if (noteFilterType === 'collegeblock') {
        if (n.attachmentType !== 'collegeblock') return false;
      } else if (noteFilterType === 'scan') {
        if (!['scan', 'pdf', 'doc'].includes(n.attachmentType || '')) return false;
      }
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        (n.notebookName || '').toLowerCase().includes(q)
      );
    });
  }, [selectedMappe, noteFilterType, noteSearchQuery]);

  const safeSheetIdx = selectedMappe
    ? Math.max(0, Math.min(activeSheetIdx, Math.max(0, selectedMappe.notes.length - 1)))
    : 0;
  const currentSheetNote =
    selectedMappe && selectedMappe.notes.length > 0 ? selectedMappe.notes[safeSheetIdx] : null;

  const filteredMappen = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return mappen;
    return mappen.filter(
      (m) =>
        m.ce.toLowerCase().includes(q) ||
        m.subject.toLowerCase().includes(q) ||
        m.teacher.toLowerCase().includes(q)
    );
  }, [mappen, searchQuery]);

  const missingSuggestions = useMemo(
    () => computeMissingScheduleMappen(scheduleEntries, mappen, dismissedKeys),
    [scheduleEntries, mappen, dismissedKeys]
  );

  const schedulePresets = useMemo(() => {
    const map = new Map<
      string,
      { ce: string; subject: string; teacher: string; color: string }
    >();
    for (const e of scheduleEntries) {
      const subj = e.subject.trim();
      if (!subj) continue;
      const key = `${normalizeText(subj)}::${normalizeText(e.teacher)}`;
      if (!map.has(key)) {
        map.set(key, {
          ce: (e.ce?.trim() || `CE ${subj}`).trim(),
          subject: subj,
          teacher: e.teacher.trim(),
          color: e.color || MAPPE_COLORS[0],
        });
      }
    }
    return Array.from(map.values());
  }, [scheduleEntries]);

  const knownTeachers = useMemo(() => {
    const set = new Set<string>();
    for (const e of scheduleEntries) {
      if (e.teacher.trim()) set.add(e.teacher.trim());
    }
    for (const m of mappen) {
      if (m.teacher.trim() && m.teacher !== 'Ohne Lehrkraft' && m.teacher !== 'Lehrkraft') {
        set.add(m.teacher.trim());
      }
    }
    return Array.from(set);
  }, [scheduleEntries, mappen]);

  const openCreateModal = () => {
    setEditingMappeId(null);
    setFormCe('CE ');
    setFormSubject('');
    setFormTeacher('');
    setFormColor(MAPPE_COLORS[mappen.length % MAPPE_COLORS.length]);
    setShowCreateModal(true);
  };

  const openEditModal = (mappe: OrdnerMappe) => {
    setEditingMappeId(mappe.id);
    setFormCe(mappe.ce);
    setFormSubject(mappe.subject);
    setFormTeacher(
      mappe.teacher === 'Ohne Lehrkraft' || mappe.teacher === 'Lehrkraft' ? '' : mappe.teacher
    );
    setFormColor(mappe.color);
    setShowCreateModal(true);
  };

  const handleSaveMappe = async (e: React.FormEvent) => {
    e.preventDefault();
    const ceClean = formCe.trim() || 'CE';
    const teacherClean = formTeacher.trim() || 'Ohne Lehrkraft';
    const subjectClean = formSubject.trim() || ceClean;
    const colorClean = normalizeHexColor(formColor, MAPPE_COLORS[0]);

    if (editingMappeId) {
      const existing = mappen.find((m) => m.id === editingMappeId);
      if (!existing) return;
      const updated: OrdnerMappe = {
        ...existing,
        ce: ceClean,
        subject: subjectClean,
        teacher: teacherClean,
        color: colorClean,
        updatedAt: Date.now(),
      };
      await saveMappe(updated);
      if (onCloudSyncMappe) void onCloudSyncMappe(updated);
      await onMappenChanged();
      setShowCreateModal(false);
      setEditingMappeId(null);
      return;
    }

    const newMappe: OrdnerMappe = {
      id: `mappe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ce: ceClean,
      subject: subjectClean,
      teacher: teacherClean,
      color: colorClean,
      notes: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    await saveMappe(newMappe);
    if (onCloudSyncMappe) void onCloudSyncMappe(newMappe);
    await onMappenChanged();
    setShowCreateModal(false);
    setFormCe('CE ');
    setFormSubject('');
    setFormTeacher('');
    openMappe(newMappe.id, 'cover');
  };

  const handleAcceptSuggestion = async (s: ScheduleMappeSuggestion) => {
    const newMappe: OrdnerMappe = {
      id: `mappe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ce: s.ce,
      subject: s.subject,
      teacher: s.teacher,
      color: s.color,
      notes: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await saveMappe(newMappe);
    if (onCloudSyncMappe) void onCloudSyncMappe(newMappe);
    await onMappenChanged();
  };

  const handleDismissSuggestion = (key: string) => {
    dismissMappeSuggestion(key);
    setDismissedKeys(getDismissedMappeSuggestions());
  };

  const handleDeleteMappe = async (id: string) => {
    await deleteMappe(id);
    if (onCloudDeleteMappe) void onCloudDeleteMappe(id);
    if (selectedMappeId === id) setSelectedMappeId(null);
    setConfirmDeleteId(null);
    await onMappenChanged();
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMappe || (!noteTitle.trim() && !noteContent.trim())) return;
    const note: MappeNote = {
      id: `note_${Date.now()}`,
      title: noteTitle.trim() || `Blatt ${selectedMappe.notes.length + 1}`,
      content: noteContent.trim(),
      attachmentType: 'note',
      createdAt: Date.now(),
    };
    const nextNotes = [...selectedMappe.notes, note];
    const updated: OrdnerMappe = {
      ...selectedMappe,
      notes: nextNotes,
      updatedAt: Date.now(),
    };
    await saveMappe(updated);
    if (onCloudSyncMappe) void onCloudSyncMappe(updated);
    setNoteTitle('');
    setNoteContent('');
    await onMappenChanged();
    setActiveSheetIdx(nextNotes.length - 1);
    setSheetDisplayMode('single');
    setBinderSection('sheets');
  };

  const handleSaveEditedNote = async (noteId: string) => {
    if (!selectedMappe) return;
    const updated: OrdnerMappe = {
      ...selectedMappe,
      notes: selectedMappe.notes.map((n) =>
        n.id === noteId
          ? {
              ...n,
              title: editNoteTitle.trim() || n.title,
              content: editNoteContent.trim(),
            }
          : n
      ),
      updatedAt: Date.now(),
    };
    await saveMappe(updated);
    if (onCloudSyncMappe) void onCloudSyncMappe(updated);
    setEditingNoteId(null);
    await onMappenChanged();
  };

  const handleDeleteNote = async (noteId: string) => {
    if (!selectedMappe) return;
    const nextNotes = selectedMappe.notes.filter((n) => n.id !== noteId);
    const updated: OrdnerMappe = {
      ...selectedMappe,
      notes: nextNotes,
      updatedAt: Date.now(),
    };
    await saveMappe(updated);
    if (onCloudSyncMappe) void onCloudSyncMappe(updated);
    if (activeSheetIdx >= nextNotes.length) {
      setActiveSheetIdx(Math.max(0, nextNotes.length - 1));
    }
    await onMappenChanged();
  };

  const openImportModal = async () => {
    setExportError(null);
    setShowImportModal(true);
    setLoadingImport(true);
    try {
      const grouped = await Promise.all(
        notebooks.map(async (nb) => ({
          notebook: nb,
          pages: await getNotebookPages(nb.id),
        }))
      );
      setNotebookPagesByBook(grouped.filter((g) => g.pages.length > 0));
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Collegeblock-Seiten konnten nicht geladen werden.'
      );
    } finally {
      setLoadingImport(false);
    }
  };

  const handleStapleNotebookPageIntoOpenMappe = async (nb: Notebook, page: NotebookPage) => {
    if (!selectedMappe) return;
    setExportError(null);
    try {
      const imageDataUrl = renderNotebookPageToDataUrl(page, {
        mimeType: 'image/jpeg',
        quality: 0.84,
        scale: 0.85,
      });
      const newNote: MappeNote = {
        id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        title: `${page.title || nb.name} · S. ${page.pageNumber}`,
        content: `${nb.name} · Seite ${page.pageNumber} · ${page.dateLabel}`,
        imageDataUrl,
        attachmentType: 'collegeblock',
        notebookName: nb.name,
        pageNumber: page.pageNumber,
        createdAt: Date.now(),
      };
      const nextNotes = [...selectedMappe.notes, newNote];
      const updated: OrdnerMappe = {
        ...selectedMappe,
        notes: nextNotes,
        updatedAt: Date.now(),
      };
      await saveMappe(updated);
      if (onCloudSyncMappe) void onCloudSyncMappe(updated);
      await onMappenChanged();
      setShowImportModal(false);
      setActiveSheetIdx(nextNotes.length - 1);
      setSheetDisplayMode('single');
      setBinderSection('sheets');
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Seite konnte nicht eingeheftet werden.'
      );
    }
  };

  const handleStapleScanDocIntoOpenMappe = async (doc: ScannedDocRecord) => {
    if (!selectedMappe) return;
    setExportError(null);
    try {
      const attType: MappeNote['attachmentType'] =
        doc.attachmentType === 'pdf'
          ? 'pdf'
          : doc.attachmentType === 'doc'
          ? 'doc'
          : 'scan';
      const extraImages = (doc.extraPages ?? [])
        .map((ep) => ep.annotatedImageDataUrl || ep.imageDataUrl)
        .filter((u): u is string => Boolean(u));
      const newNote: MappeNote = {
        id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        title: doc.title,
        content: doc.content || `Fach: ${doc.subject}`,
        imageDataUrl: doc.annotatedImageDataUrl || doc.imageDataUrl,
        extraPageImages: extraImages.length > 0 ? extraImages : undefined,
        attachedPages: doc.attachedPages,
        attachmentType: attType,
        attachmentName: doc.attachmentName,
        attachmentDataUrl: doc.attachmentDataUrl,
        createdAt: Date.now(),
      };
      const nextNotes = [...selectedMappe.notes, newNote];
      const updated: OrdnerMappe = {
        ...selectedMappe,
        notes: nextNotes,
        updatedAt: Date.now(),
      };
      await saveMappe(updated);
      if (onCloudSyncMappe) void onCloudSyncMappe(updated);
      await onMappenChanged();
      setShowImportModal(false);
      setActiveSheetIdx(nextNotes.length - 1);
      setSheetDisplayMode('single');
      setBinderSection('sheets');
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Scan konnte nicht eingeheftet werden.'
      );
    }
  };

  const openNotePaperclipPicker = async (noteId: string) => {
    setClipTargetNoteId(noteId);
    setLoadingClipPages(true);
    try {
      const grouped = await Promise.all(notebooks.map((nb) => getNotebookPages(nb.id)));
      setClipAllPages(grouped.flat());
    } finally {
      setLoadingClipPages(false);
    }
  };

  const handleToggleAttachPageToMappeNote = async (
    noteId: string,
    nb: Notebook,
    page: NotebookPage
  ) => {
    if (!selectedMappe) return;
    const note = selectedMappe.notes.find((x) => x.id === noteId);
    if (!note) return;
    const existing = note.attachedPages ?? [];
    const exists = existing.some((a) => a.pageId === page.id);
    let nextAttached: AttachedCollegeblockPage[];
    if (exists) {
      nextAttached = existing.filter((a) => a.pageId !== page.id);
    } else {
      const thumb =
        page.thumbnailDataUrl ||
        renderNotebookPageToDataUrl(page, {
          mimeType: 'image/jpeg',
          quality: 0.84,
          scale: 0.72,
        });
      nextAttached = [
        ...existing,
        {
          id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          notebookId: nb.id,
          notebookName: nb.name,
          pageId: page.id,
          pageNumber: page.pageNumber,
          title: page.title || `Seite ${page.pageNumber}`,
          dateLabel: page.dateLabel || '',
          thumbnailDataUrl: thumb || undefined,
          attachedAt: Date.now(),
        },
      ];
    }
    const updated: OrdnerMappe = {
      ...selectedMappe,
      notes: selectedMappe.notes.map((x) =>
        x.id === noteId
          ? { ...x, attachedPages: nextAttached.length > 0 ? nextAttached : undefined }
          : x
      ),
      updatedAt: Date.now(),
    };
    await saveMappe(updated);
    if (onCloudSyncMappe) void onCloudSyncMappe(updated);
    await onMappenChanged();
  };

  const renderSinglePaperSheet = (n: MappeNote, sheetNumber: number, totalCount: number) => {
    if (!selectedMappe) return null;
    const isEditingThis = editingNoteId === n.id;
    const mappeLabel = formatMappeTitle(selectedMappe.ce, selectedMappe.teacher);
    const kindLabel = getNoteKindLabel(n);
    const dateStr = new Intl.DateTimeFormat('de-DE').format(new Date(n.createdAt));

    return (
      <article
        key={n.id}
        className="relative bg-[#FFFDF8] text-slate-900 rounded-r-xl rounded-l-sm shadow-lg border border-stone-300/90 overflow-hidden"
      >
        {/* Left Abheftstreifen (Punched margin + red vertical rule) */}
        <div
          aria-hidden="true"
          className="absolute inset-y-0 left-0 w-10 sm:w-12 border-r border-rose-300/80 bg-[#FAF7EE] flex flex-col justify-between py-10 items-center pointer-events-none"
        >
          <span className="w-3.5 h-3.5 rounded-full bg-stone-200 border border-stone-400/80 shadow-inner" />
          <span className="w-3.5 h-3.5 rounded-full bg-stone-200 border border-stone-400/80 shadow-inner" />
          <span className="w-3.5 h-3.5 rounded-full bg-stone-200 border border-stone-400/80 shadow-inner" />
        </div>

        {/* Sheet Body */}
        <div className="pl-13 sm:pl-16 pr-4 sm:pr-7 py-5 sm:py-6">
          {/* Sheet Header */}
          <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-sky-200/90">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                <span className="font-semibold text-slate-700 font-mono-tabular">
                  Blatt {sheetNumber} / {totalCount}
                </span>
                <span aria-hidden="true">·</span>
                <span>{kindLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">{dateStr}</span>
              </div>

              {!isEditingThis && (
                <h3 className="text-base sm:text-lg font-bold text-slate-900 mt-1 break-words">
                  {n.title}
                </h3>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setEditingNoteId(n.id);
                  setEditNoteTitle(n.title);
                  setEditNoteContent(n.content);
                }}
                aria-label="Blatt bearbeiten"
                title="Titel & Text bearbeiten"
                className="p-2 rounded-lg text-slate-500 hover:text-sky-700 hover:bg-sky-50 cursor-pointer"
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteNote(n.id)}
                aria-label="Blatt entfernen"
                title="Aus Mappe entfernen"
                className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Sheet Content */}
          {isEditingThis ? (
            <div className="mt-4 space-y-3">
              <input
                type="text"
                value={editNoteTitle}
                onChange={(e) => setEditNoteTitle(e.target.value)}
                placeholder="Blatt-Überschrift"
                className="w-full h-10 px-3 rounded-lg border border-sky-300 bg-white text-slate-900 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <textarea
                rows={7}
                value={editNoteContent}
                onChange={(e) => setEditNoteContent(e.target.value)}
                placeholder="Notizen, Aufgaben oder Merksätze..."
                className="w-full p-3 rounded-lg border border-sky-300 bg-white text-slate-900 text-sm leading-7 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleSaveEditedNote(n.id)}
                  className="min-h-[38px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Änderungen speichern
                </button>
                <button
                  type="button"
                  onClick={() => setEditingNoteId(null)}
                  className="min-h-[38px] px-3 rounded-lg bg-stone-200 hover:bg-stone-300 text-slate-800 text-xs font-medium cursor-pointer"
                >
                  Abbrechen
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              {n.imageDataUrl && (
                <div className="rounded-lg border border-stone-200 bg-white p-1.5 shadow-xs space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewNote(n);
                      setPreviewZoom(1);
                    }}
                    title="Blatt vergrößern"
                    className="block w-full text-left cursor-pointer group"
                  >
                    <img
                      src={n.imageDataUrl}
                      alt={n.title}
                      className="w-full max-h-[560px] object-contain rounded bg-white mx-auto"
                    />
                    <div className="mt-1.5 flex items-center justify-end gap-1 text-[11px] text-slate-500 group-hover:text-sky-700">
                      <ZoomIn className="w-3.5 h-3.5" />
                      <span>Tippen zum Vergrößern</span>
                    </div>
                  </button>

                  {n.extraPageImages?.map((extraUrl, idx) => (
                    <div key={idx} className="pt-2 border-t border-stone-200">
                      <div className="text-[11px] font-medium text-slate-500 mb-1">
                        Seite {idx + 2}
                      </div>
                      <img
                        src={extraUrl}
                        alt={`${n.title} Seite ${idx + 2}`}
                        className="w-full max-h-[520px] object-contain rounded bg-white mx-auto"
                      />
                    </div>
                  ))}
                </div>
              )}

              {/* Mit Büroklammer angeheftete Collegeblock-Blätter */}
              {n.attachedPages && n.attachedPages.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                    <Paperclip className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>
                      Mit Büroklammer angeheftet ({n.attachedPages.length})
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {n.attachedPages.map((att) => (
                      <div
                        key={att.id}
                        className="rounded-lg border border-amber-200/80 bg-white p-2 flex items-center gap-2.5"
                      >
                        {att.thumbnailDataUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              setPreviewNote({
                                id: att.id,
                                title: `${att.notebookName} · S. ${att.pageNumber}`,
                                content: att.title,
                                createdAt: att.attachedAt,
                                imageDataUrl: att.thumbnailDataUrl,
                              });
                              setPreviewZoom(1);
                            }}
                            className="w-12 h-16 rounded border border-stone-200 overflow-hidden shrink-0 cursor-pointer"
                          >
                            <img
                              src={att.thumbnailDataUrl}
                              alt={att.title}
                              className="w-full h-full object-cover"
                            />
                          </button>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {att.title || `Seite ${att.pageNumber}`}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {att.notebookName} · Seite {att.pageNumber}
                          </div>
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
                              void handleToggleAttachPageToMappeNote(n.id, fakeNb, fakePage);
                            }}
                            className="mt-1 text-[11px] font-medium text-rose-600 hover:underline cursor-pointer"
                          >
                            Lösen
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Lined School Paper Text Block */}
              {(n.content || !n.imageDataUrl) && (
                <div
                  className="min-h-[168px] text-[13.5px] sm:text-sm text-slate-800 whitespace-pre-wrap leading-[28px] pb-2"
                  style={{
                    backgroundImage:
                      'repeating-linear-gradient(to bottom, transparent 0px, transparent 27px, rgba(148, 163, 184, 0.35) 27px, rgba(148, 163, 184, 0.35) 28px)',
                  }}
                >
                  {n.content || 'Leeres Notizblatt — tippe oben auf das Stift-Symbol zum Beschreiben.'}
                </div>
              )}
            </div>
          )}

          {/* Export Action Strip at Bottom of Sheet */}
          <div className="mt-5 pt-3 border-t border-stone-200 flex flex-wrap items-center gap-2">
            {n.attachmentType === 'scan' && notebooks.length > 0 && (
              <button
                type="button"
                onClick={() => void openNotePaperclipPicker(n.id)}
                className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Paperclip className="w-3.5 h-3.5 text-amber-600" />
                <span>Blatt anheften</span>
              </button>
            )}
            {n.imageDataUrl && (
              <button
                type="button"
                onClick={() => {
                  setPreviewNote(n);
                  setPreviewZoom(1);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
                <span>Vergrößern</span>
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                setExportError(null);
                try {
                  await exportMappeNoteAsPdf(n, mappeLabel);
                } catch (err) {
                  setExportError(
                    err instanceof Error ? err.message : 'PDF-Export fehlgeschlagen.'
                  );
                }
              }}
              className="px-2.5 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Blatt als PDF</span>
            </button>
            {!n.imageDataUrl && (
              <button
                type="button"
                onClick={async () => {
                  setExportError(null);
                  try {
                    await exportMappeNoteAsWord(n, mappeLabel);
                  } catch (err) {
                    setExportError(
                      err instanceof Error ? err.message : '.DOC-Export fehlgeschlagen.'
                    );
                  }
                }}
                className="px-2.5 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>.DOC</span>
              </button>
            )}
            {n.imageDataUrl && (
              <button
                type="button"
                onClick={async () => {
                  setExportError(null);
                  try {
                    await exportDataUrlFile(n.imageDataUrl!, n.title, 'jpg');
                  } catch (err) {
                    setExportError(
                      err instanceof Error ? err.message : 'Bild-Export fehlgeschlagen.'
                    );
                  }
                }}
                className="px-2.5 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Bild</span>
              </button>
            )}
          </div>
        </div>
      </article>
    );
  };

  const activeColor = selectedMappe
    ? normalizeHexColor(selectedMappe.color, MAPPE_COLORS[0])
    : MAPPE_COLORS[0];
  const activeSpineColor = darkenHex(activeColor, 0.24);
  const activeIsLight = isLightHex(activeColor);

  return (
    <div className="flex flex-col h-full bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 relative overflow-hidden">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2.5 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 shrink-0">
        {selectedMappe ? (
          <>
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setExportError(null);
                  setSelectedMappeId(null);
                }}
                className="min-h-[38px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Alle Mappen</span>
              </button>
              {!isPhoneLayout && (
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-3 h-3 rounded-sm shrink-0 border border-black/10"
                    style={{ backgroundColor: activeColor }}
                  />
                  <span className="text-sm font-semibold truncate">
                    {formatMappeTitle(selectedMappe.ce, selectedMappe.teacher)}
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={selectedMappe.notes.length === 0 || exportingMappePdf}
                onClick={async () => {
                  setExportError(null);
                  setExportingMappePdf(true);
                  try {
                    await exportMappeAsPdf(
                      selectedMappe,
                      formatMappeTitle(selectedMappe.ce, selectedMappe.teacher)
                    );
                  } catch (err) {
                    setExportError(
                      err instanceof Error ? err.message : 'PDF-Export fehlgeschlagen.'
                    );
                  } finally {
                    setExportingMappePdf(false);
                  }
                }}
                title="Komplette Mappe (Deckblatt, Inhalt & Blätter) als PDF exportieren"
                className="min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-45"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {exportingMappePdf ? 'Exportiert…' : 'Mappe als PDF'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void openImportModal()}
                className="min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Paperclip className="w-3.5 h-3.5" />
                <span>{isPhoneLayout ? 'Einheften' : 'Blatt / Scan einheften'}</span>
              </button>
              <button
                type="button"
                onClick={() => openEditModal(selectedMappe)}
                title="Farbe, CE & Lehrkraft bearbeiten"
                className="min-h-[38px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Bearbeiten</span>
              </button>
              <button
                type="button"
                onClick={onOpenCollegeblock}
                title="Collegeblock öffnen"
                className="min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <PenTool className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Collegeblock</span>
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                Mein Ordner · Farbige CE-Mappen
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {mappen.length} {mappen.length === 1 ? 'Mappe' : 'Mappen'} angelegt
              </div>
            </div>
            <button
              type="button"
              onClick={openCreateModal}
              className="min-h-[38px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderPlus className="w-4 h-4" />
              <span>Neue Mappe</span>
            </button>
          </>
        )}
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto os-scroll p-3 sm:p-5 space-y-4">
        {exportError && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200 flex items-center justify-between gap-2">
            <span>{exportError}</span>
            <button
              type="button"
              onClick={() => setExportError(null)}
              className="p-0.5 cursor-pointer shrink-0"
              aria-label="Fehlermeldung schließen"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {!selectedMappe ? (
          <>
            {/* Search bar when user has several Mappen */}
            {mappen.length > 3 && (
              <div className="relative max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Mappen nach CE, Fach oder Lehrkraft filtern..."
                  className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            )}

            {/* Smart Stundenplan Suggestions */}
            {missingSuggestions.length > 0 && (
              <div className="space-y-2.5">
                {missingSuggestions.map((s) => (
                  <div
                    key={s.key}
                    className="rounded-2xl bg-sky-50/90 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-sky-600/12 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0 mt-0.5">
                        <Sparkles className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                        Hey, ich sehe im Stundenplan das Fach{' '}
                        <strong className="font-semibold">{s.subject}</strong> ({s.ce} ·{' '}
                        {s.teacher}) — soll ich dir für das Fach eine Mappe anlegen?
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0 sm:pl-2">
                      <button
                        type="button"
                        onClick={() => handleAcceptSuggestion(s)}
                        className="min-h-[40px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Mappe anlegen</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMappeId(null);
                          setFormCe(s.ce);
                          setFormSubject(s.subject);
                          setFormTeacher(s.teacher === 'Lehrkraft' ? '' : s.teacher);
                          setFormColor(s.color);
                          setShowCreateModal(true);
                        }}
                        className="min-h-[40px] px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:text-sky-600 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Anpassen</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDismissSuggestion(s.key)}
                        className="min-h-[40px] px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 text-xs font-medium whitespace-nowrap cursor-pointer"
                      >
                        Ignorieren
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Classic Colored Schnellhefter Mappen Grid */}
            {filteredMappen.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center max-w-md mx-auto mt-6">
                <Folder className="w-10 h-10 text-sky-600 dark:text-sky-400 mx-auto mb-3" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-white mb-1.5">
                  {mappen.length === 0 ? 'Noch keine Mappen vorhanden' : 'Keine passende Mappe'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed mb-5">
                  {mappen.length === 0
                    ? 'Erstelle eine klassische farbige Mappe im Format „CE - Lehrer“ oder übernimm Vorschläge direkt aus deinem Stundenplan.'
                    : 'Passe den Suchbegriff an oder erstelle eine neue Mappe.'}
                </p>
                {mappen.length === 0 && (
                  <button
                    type="button"
                    onClick={openCreateModal}
                    className="min-h-[44px] px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Erste Mappe anlegen</span>
                  </button>
                )}
              </div>
            ) : (
              <div
                className={
                  isPhoneLayout
                    ? 'grid grid-cols-1 gap-4'
                    : 'grid grid-cols-2 lg:grid-cols-3 gap-5'
                }
              >
                {filteredMappen.map((mappe) => {
                  const coverColor = normalizeHexColor(mappe.color, MAPPE_COLORS[0]);
                  const spineColor = darkenHex(coverColor, 0.24);
                  const lightCover = isLightHex(coverColor);
                  return (
                    <div
                      key={mappe.id}
                      className="group relative flex rounded-r-2xl rounded-l-md overflow-hidden shadow-md hover:shadow-xl transition-all border border-black/15"
                      style={{ backgroundColor: coverColor }}
                    >
                      {/* Left Binder Spine Rail (Heftleiste) */}
                      <div
                        className="w-6 sm:w-7 shrink-0 flex flex-col justify-between py-6 items-center border-r border-black/15"
                        style={{ backgroundColor: spineColor }}
                      >
                        <span className="w-2.5 h-2.5 rounded-full bg-slate-200/90 border border-slate-500/70 shadow-xs" />
                        <span className="w-2.5 h-2.5 rounded-full bg-slate-200/90 border border-slate-500/70 shadow-xs" />
                      </div>

                      {/* Colored Front Cover with White Paper Label (Beschriftungsschild) */}
                      <div className="flex-1 min-w-0 p-4 flex flex-col justify-between gap-4 relative">
                        {/* Subtle stacked pages hint along right edge */}
                        {mappe.notes.length > 0 && (
                          <div
                            aria-hidden="true"
                            className="absolute inset-y-2 right-0 w-1.5 bg-white/85 rounded-l-xs shadow-xs"
                          />
                        )}

                        <button
                          type="button"
                          onClick={() => openMappe(mappe.id, 'cover')}
                          className="w-full text-left bg-[#FFFDF8] text-slate-900 rounded-lg border border-stone-300/90 p-3.5 shadow-sm hover:shadow transition-shadow cursor-pointer"
                        >
                          <div className="text-[10px] font-semibold text-slate-500 tracking-wide">
                            Deckblatt · {mappe.subject || mappe.ce}
                          </div>
                          <div className="text-sm sm:text-base font-bold text-slate-900 mt-1 truncate">
                            {formatMappeTitle(mappe.ce, mappe.teacher)}
                          </div>
                          <div className="mt-2 pt-2 border-t border-stone-200 flex items-center justify-between gap-2 text-xs text-slate-600">
                            <span className="truncate">{mappe.teacher}</span>
                            <span className="font-mono-tabular whitespace-nowrap shrink-0">
                              {mappe.notes.length}{' '}
                              {mappe.notes.length === 1 ? 'Blatt' : 'Blätter'}
                            </span>
                          </div>
                        </button>

                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => openMappe(mappe.id, 'cover')}
                            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                              lightCover
                                ? 'bg-slate-900/12 hover:bg-slate-900/20 text-slate-900'
                                : 'bg-white/20 hover:bg-white/30 text-white'
                            }`}
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            <span>Mappe aufschlagen</span>
                          </button>

                          {confirmDeleteId === mappe.id ? (
                            <div className="flex items-center gap-1 bg-white rounded-lg p-1 shadow-xs">
                              <button
                                type="button"
                                onClick={() => handleDeleteMappe(mappe.id)}
                                className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-medium cursor-pointer"
                              >
                                Löschen
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 rounded bg-slate-200 text-slate-800 text-[11px] cursor-pointer"
                              >
                                Nein
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditModal(mappe)}
                                aria-label="Mappe bearbeiten"
                                title="CE / Lehrer / Farbe bearbeiten"
                                className={`p-2 rounded-lg transition-colors cursor-pointer ${
                                  lightCover
                                    ? 'text-slate-900/75 hover:bg-slate-900/10'
                                    : 'text-white/85 hover:bg-white/15'
                                }`}
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(mappe.id)}
                                aria-label="Mappe löschen"
                                className={`p-2 rounded-lg transition-colors cursor-pointer ${
                                  lightCover
                                    ? 'text-slate-900/75 hover:bg-rose-600 hover:text-white'
                                    : 'text-white/85 hover:bg-rose-600 hover:text-white'
                                }`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          /* ================================================================
             CLASSIC COLORED PHYSICAL BINDER WORKSPACE
             Deckblatt -> Inhaltsverzeichnis -> Blätter -> Neues Blatt
             ================================================================ */
          <div className="max-w-4xl mx-auto space-y-4 pb-6">
            {/* Binder Register Tabs (Reiter) */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-1.5 rounded-xl shadow-xs">
              <div className="flex flex-wrap items-center gap-1 flex-1 min-w-0">
                <button
                  type="button"
                  onClick={() => setBinderSection('cover')}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    binderSection === 'cover'
                      ? 'text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  style={
                    binderSection === 'cover'
                      ? {
                          backgroundColor: activeColor,
                          color: activeIsLight ? '#0F172A' : '#FFFFFF',
                        }
                      : undefined
                  }
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Deckblatt</span>
                </button>

                <button
                  type="button"
                  onClick={() => setBinderSection('toc')}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    binderSection === 'toc'
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <ListOrdered className="w-3.5 h-3.5" />
                  <span>Inhaltsverzeichnis ({selectedMappe.notes.length})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setBinderSection('sheets')}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    binderSection === 'sheets'
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Blätter ({selectedMappe.notes.length})</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setBinderSection('compose')}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                  binderSection === 'compose'
                    ? 'bg-sky-700 text-white shadow-xs'
                    : 'bg-sky-600 hover:bg-sky-700 text-white'
                }`}
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                <span>Neues Blatt</span>
              </button>
            </div>

            {/* 1. DECKBLATT (Front Cover of the Colored Folder) */}
            {binderSection === 'cover' && (
              <div className="relative pr-1.5 sm:pr-2.5">
                {/* Stacked paper sheet edges peeking from behind closed colored cover */}
                {selectedMappe.notes.length > 0 && (
                  <div
                    aria-hidden="true"
                    className="absolute inset-y-3 right-0 w-3 rounded-r-xl bg-stone-100 border border-stone-300 shadow-sm"
                  />
                )}

                <div
                  className="relative flex rounded-r-2xl rounded-l-md overflow-hidden shadow-2xl border border-black/15 min-h-[460px] sm:min-h-[560px]"
                  style={{ backgroundColor: activeColor }}
                >
                  {/* Colored Pressboard Spine Rail */}
                  <div
                    className="w-10 sm:w-14 shrink-0 border-r border-black/20 flex flex-col justify-between py-12 items-center shadow-inner"
                    style={{ backgroundColor: activeSpineColor }}
                  >
                    <span className="w-4 h-4 rounded-full bg-slate-200 border border-slate-500 shadow" />
                    <span className="w-4 h-4 rounded-full bg-slate-200 border border-slate-500 shadow" />
                  </div>

                  {/* Cover Front Board */}
                  <div className="flex-1 min-w-0 p-5 sm:p-10 flex flex-col justify-between gap-6">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-semibold tracking-wide ${
                          activeIsLight ? 'text-slate-900/75' : 'text-white/85'
                        }`}
                      >
                        $coolZz.HooD · Klassische Schulmappe
                      </span>
                      <button
                        type="button"
                        onClick={() => openEditModal(selectedMappe)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                          activeIsLight
                            ? 'bg-slate-900/12 hover:bg-slate-900/20 text-slate-900'
                            : 'bg-white/20 hover:bg-white/30 text-white'
                        }`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Deckblatt & Farbe ändern</span>
                      </button>
                    </div>

                    {/* Classic White Paper Label Card (Beschriftungsfeld) */}
                    <div className="bg-[#FFFDF8] text-slate-900 rounded-xl border-2 border-stone-300/95 shadow-lg p-5 sm:p-8 max-w-xl w-full mx-auto">
                      <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                        Deckblatt · Beschriftung
                      </div>
                      <h1 className="text-xl sm:text-3xl font-bold text-slate-900 mt-1.5 break-words">
                        {formatMappeTitle(selectedMappe.ce, selectedMappe.teacher)}
                      </h1>

                      <div className="mt-5 divide-y divide-stone-200 border-y border-stone-200 text-xs sm:text-sm">
                        <div className="py-2.5 flex items-center justify-between gap-4">
                          <span className="text-slate-500 font-medium">Unterrichtsfach</span>
                          <span className="font-semibold text-slate-900 text-right">
                            {selectedMappe.subject || selectedMappe.ce}
                          </span>
                        </div>
                        <div className="py-2.5 flex items-center justify-between gap-4">
                          <span className="text-slate-500 font-medium">Lehrkraft</span>
                          <span className="font-semibold text-slate-900 text-right">
                            {selectedMappe.teacher}
                          </span>
                        </div>
                        <div className="py-2.5 flex items-center justify-between gap-4">
                          <span className="text-slate-500 font-medium">Eingeheftete Blätter</span>
                          <span className="font-semibold font-mono-tabular text-slate-900 text-right">
                            {selectedMappe.notes.length}{' '}
                            {selectedMappe.notes.length === 1 ? 'Blatt' : 'Blätter'}
                          </span>
                        </div>
                        <div className="py-2.5 flex items-center justify-between gap-4">
                          <span className="text-slate-500 font-medium">Stand</span>
                          <span className="font-mono-tabular text-slate-700 text-right">
                            {new Intl.DateTimeFormat('de-DE').format(
                              new Date(selectedMappe.updatedAt)
                            )}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Cover Primary Actions */}
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setBinderSection('toc')}
                        className="min-h-[44px] px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 shadow-md cursor-pointer"
                      >
                        <ListOrdered className="w-4 h-4" />
                        <span>Mappe aufschlagen · Inhaltsverzeichnis</span>
                      </button>

                      {selectedMappe.notes.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveSheetIdx(0);
                            setSheetDisplayMode('single');
                            setBinderSection('sheets');
                          }}
                          className="min-h-[44px] px-4 rounded-xl bg-white hover:bg-stone-100 text-slate-900 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 shadow-sm cursor-pointer"
                        >
                          <Layers className="w-4 h-4" />
                          <span>Direkt zu Blatt 1</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setBinderSection('compose')}
                        className={`min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                          activeIsLight
                            ? 'bg-slate-900/12 hover:bg-slate-900/20 text-slate-900'
                            : 'bg-white/20 hover:bg-white/30 text-white'
                        }`}
                      >
                        <Plus className="w-4 h-4" />
                        <span>Neues Blatt einlegen</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 2. INHALTSVERZEICHNIS (Inside Colored Binder Frame) */}
            {binderSection === 'toc' && (
              <div
                className="rounded-r-2xl rounded-l-md p-2.5 sm:p-4 shadow-xl border border-black/15 flex gap-2 sm:gap-3"
                style={{ backgroundColor: activeColor }}
              >
                {/* Colored Spine & Metal Fastener Strip (Schnellhefter-Heftlasche) */}
                <div
                  className="w-4 sm:w-6 rounded-l-sm shrink-0 flex flex-col justify-center items-center gap-24 py-8"
                  style={{ backgroundColor: activeSpineColor }}
                >
                  <div className="w-2.5 sm:w-3.5 h-16 rounded-full bg-gradient-to-b from-slate-200 via-slate-300 to-slate-400 border border-slate-500/80 shadow" />
                  <div className="w-2.5 sm:w-3.5 h-16 rounded-full bg-gradient-to-b from-slate-200 via-slate-300 to-slate-400 border border-slate-500/80 shadow" />
                </div>

                {/* Punched Paper Sheet: Inhaltsverzeichnis */}
                <div className="flex-1 min-w-0 relative bg-[#FFFDF8] text-slate-900 rounded-r-xl rounded-l-sm border border-stone-300 shadow-md overflow-hidden">
                  {/* Left punch margin + red line */}
                  <div
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 w-10 sm:w-12 border-r border-rose-300/80 bg-[#FAF7EE] flex flex-col justify-between py-10 items-center pointer-events-none"
                  >
                    <span className="w-3.5 h-3.5 rounded-full bg-stone-200 border border-stone-400/80 shadow-inner" />
                    <span className="w-3.5 h-3.5 rounded-full bg-stone-200 border border-stone-400/80 shadow-inner" />
                    <span className="w-3.5 h-3.5 rounded-full bg-stone-200 border border-stone-400/80 shadow-inner" />
                  </div>

                  <div className="pl-13 sm:pl-16 pr-4 sm:pr-7 py-5 sm:py-7 space-y-5">
                    {/* Sheet Heading */}
                    <div className="flex flex-wrap items-end justify-between gap-3 pb-3 border-b-2 border-slate-300">
                      <div>
                        <div className="text-[11px] font-semibold text-slate-500">
                          {formatMappeTitle(selectedMappe.ce, selectedMappe.teacher)} ·{' '}
                          {selectedMappe.subject}
                        </div>
                        <h2 className="text-xl sm:text-2xl font-bold text-slate-900 mt-0.5">
                          Inhaltsverzeichnis
                        </h2>
                      </div>
                      <div className="text-xs font-mono-tabular text-slate-500">
                        {selectedMappe.notes.length}{' '}
                        {selectedMappe.notes.length === 1 ? 'Blatt' : 'Blätter'}
                      </div>
                    </div>

                    {/* Filter & Search on Sheet */}
                    {selectedMappe.notes.length > 0 && (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="flex flex-wrap items-center gap-1 bg-stone-100 border border-stone-200 p-1 rounded-lg">
                          {(
                            [
                              { id: 'all', label: 'Alle' },
                              { id: 'note', label: 'Notizen' },
                              { id: 'collegeblock', label: 'Collegeblock' },
                              { id: 'scan', label: 'Scans' },
                            ] as const
                          ).map((chip) => (
                            <button
                              key={chip.id}
                              type="button"
                              onClick={() => setNoteFilterType(chip.id)}
                              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                                noteFilterType === chip.id
                                  ? 'bg-slate-900 text-white'
                                  : 'text-slate-700 hover:bg-stone-200/70'
                              }`}
                            >
                              {chip.label}
                            </button>
                          ))}
                        </div>

                        <div className="relative sm:w-56">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={noteSearchQuery}
                            onChange={(e) => setNoteSearchQuery(e.target.value)}
                            placeholder="Blatt suchen…"
                            className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-stone-300 bg-white text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                          />
                        </div>
                      </div>
                    )}

                    {/* Table of Contents Rows */}
                    {selectedMappe.notes.length === 0 ? (
                      <div
                        className="py-8 px-2 text-center space-y-4"
                        style={{
                          backgroundImage:
                            'repeating-linear-gradient(to bottom, transparent 0px, transparent 31px, rgba(148, 163, 184, 0.3) 31px, rgba(148, 163, 184, 0.3) 32px)',
                        }}
                      >
                        <p className="text-sm font-medium text-slate-700">
                          Im Inhaltsverzeichnis sind noch keine Blätter eingeheftet.
                        </p>
                        <div className="flex flex-wrap items-center justify-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => setBinderSection('compose')}
                            className="min-h-[40px] px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Plus className="w-4 h-4" />
                            <span>Erstes Notizblatt schreiben</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void openImportModal()}
                            className="min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Paperclip className="w-4 h-4" />
                            <span>Collegeblock / Scan einheften</span>
                          </button>
                        </div>
                      </div>
                    ) : filteredNotes.length === 0 ? (
                      <p className="text-xs text-slate-500 py-6 text-center">
                        Keine Einträge für den aktuellen Filter gefunden.
                      </p>
                    ) : (
                      <ol className="divide-y divide-sky-200/80 border-b border-sky-200/80">
                        {filteredNotes.map((n) => {
                          const realIdx = sheetIndexById.get(n.id) ?? 0;
                          const sheetNum = realIdx + 1;
                          const dateStr = new Intl.DateTimeFormat('de-DE').format(
                            new Date(n.createdAt)
                          );
                          return (
                            <li key={n.id}>
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveSheetIdx(realIdx);
                                  setSheetDisplayMode('single');
                                  setBinderSection('sheets');
                                }}
                                className="w-full py-3 px-1.5 hover:bg-sky-50/70 rounded-lg flex items-center justify-between gap-3 text-left transition-colors cursor-pointer group"
                              >
                                <div className="flex items-baseline gap-2.5 min-w-0 flex-1">
                                  <span className="font-mono-tabular text-xs font-bold text-slate-500 shrink-0 w-6">
                                    {String(sheetNum).padStart(2, '0')}.
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div className="text-sm font-semibold text-slate-900 group-hover:text-sky-700 truncate">
                                      {n.title}
                                    </div>
                                    <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                                      <span>{getNoteKindLabel(n)}</span>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-mono-tabular">{dateStr}</span>
                                    </div>
                                  </div>
                                </div>

                                <span className="text-xs font-semibold font-mono-tabular text-sky-700 shrink-0 inline-flex items-center gap-1">
                                  <span>Blatt {sheetNum}</span>
                                  <ChevronRight className="w-3.5 h-3.5" />
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ol>
                    )}

                    {/* Quick Footer Actions on TOC */}
                    {selectedMappe.notes.length > 0 && (
                      <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setBinderSection('compose')}
                            className="min-h-[38px] px-3.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Neues Blatt schreiben</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void openImportModal()}
                            className="min-h-[38px] px-3.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Paperclip className="w-3.5 h-3.5" />
                            <span>Collegeblock / Scan einheften</span>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setActiveSheetIdx(0);
                            setSheetDisplayMode('single');
                            setBinderSection('sheets');
                          }}
                          className="min-h-[38px] px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <span>Zu Blatt 1 blättern</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* 3. BLÄTTER (Punched Sheets Inside the Colored Binder) */}
            {binderSection === 'sheets' && (
              <div
                className="rounded-r-2xl rounded-l-md p-2.5 sm:p-4 shadow-xl border border-black/15 flex gap-2 sm:gap-3"
                style={{ backgroundColor: activeColor }}
              >
                {/* Colored Spine & Fastener Strip */}
                <div
                  className="w-4 sm:w-6 rounded-l-sm shrink-0 flex flex-col justify-start items-center gap-28 pt-20 pb-8"
                  style={{ backgroundColor: activeSpineColor }}
                >
                  <div className="w-2.5 sm:w-3.5 h-16 rounded-full bg-gradient-to-b from-slate-200 via-slate-300 to-slate-400 border border-slate-500/80 shadow" />
                  <div className="w-2.5 sm:w-3.5 h-16 rounded-full bg-gradient-to-b from-slate-200 via-slate-300 to-slate-400 border border-slate-500/80 shadow" />
                </div>

                {/* Sheets Stack Area */}
                <div className="flex-1 min-w-0 space-y-3">
                  {/* Binder Sheet Navigation Bar */}
                  <div className="bg-[#FFFDF8]/95 text-slate-900 rounded-xl border border-stone-300 px-3 py-2 flex flex-wrap items-center justify-between gap-2 shadow-xs">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setBinderSection('toc')}
                        className="px-2.5 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ListOrdered className="w-3.5 h-3.5" />
                        <span>Inhalt</span>
                      </button>

                      {selectedMappe.notes.length > 0 && (
                        <div className="flex items-center bg-stone-100 rounded-lg p-0.5">
                          <button
                            type="button"
                            onClick={() => setSheetDisplayMode('single')}
                            className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                              sheetDisplayMode === 'single'
                                ? 'bg-slate-900 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Blättern
                          </button>
                          <button
                            type="button"
                            onClick={() => setSheetDisplayMode('all')}
                            className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                              sheetDisplayMode === 'all'
                                ? 'bg-slate-900 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Alle ({selectedMappe.notes.length})
                          </button>
                        </div>
                      )}
                    </div>

                    {selectedMappe.notes.length > 0 && sheetDisplayMode === 'single' && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safeSheetIdx <= 0}
                          onClick={() => setActiveSheetIdx((i) => Math.max(0, i - 1))}
                          aria-label="Vorheriges Blatt"
                          className="min-h-[34px] px-2.5 rounded-lg bg-stone-100 hover:bg-stone-200 disabled:opacity-40 text-slate-800 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <ChevronLeft className="w-4 h-4" />
                          <span className="hidden sm:inline">Zurück</span>
                        </button>
                        <span className="px-2 text-xs font-semibold font-mono-tabular text-slate-700">
                          Blatt {safeSheetIdx + 1} / {selectedMappe.notes.length}
                        </span>
                        <button
                          type="button"
                          disabled={safeSheetIdx >= selectedMappe.notes.length - 1}
                          onClick={() =>
                            setActiveSheetIdx((i) =>
                              Math.min(selectedMappe.notes.length - 1, i + 1)
                            )
                          }
                          aria-label="Nächstes Blatt"
                          className="min-h-[34px] px-2.5 rounded-lg bg-stone-100 hover:bg-stone-200 disabled:opacity-40 text-slate-800 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span className="hidden sm:inline">Weiter</span>
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>

                  {selectedMappe.notes.length === 0 ? (
                    <div className="bg-[#FFFDF8] text-slate-900 rounded-r-xl rounded-l-sm border border-stone-300 p-8 text-center space-y-4">
                      <p className="text-sm font-medium text-slate-700">
                        In dieser Mappe liegt noch kein Blatt.
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => setBinderSection('compose')}
                          className="min-h-[40px] px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          <span>Neues Blatt schreiben</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void openImportModal()}
                          className="min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Paperclip className="w-4 h-4" />
                          <span>Collegeblock / Scan einheften</span>
                        </button>
                      </div>
                    </div>
                  ) : sheetDisplayMode === 'single' && currentSheetNote ? (
                    <>
                      {renderSinglePaperSheet(
                        currentSheetNote,
                        safeSheetIdx + 1,
                        selectedMappe.notes.length
                      )}
                      {selectedMappe.notes.length > 1 && (
                        <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                          {selectedMappe.notes.map((n, idx) => (
                            <button
                              key={n.id}
                              type="button"
                              onClick={() => setActiveSheetIdx(idx)}
                              title={n.title}
                              className={`min-w-[34px] h-8 px-2 rounded-lg text-xs font-mono-tabular font-semibold transition-colors cursor-pointer ${
                                idx === safeSheetIdx
                                  ? 'bg-slate-900 text-white shadow'
                                  : 'bg-[#FFFDF8]/90 hover:bg-white text-slate-800 border border-black/10'
                              }`}
                            >
                              {idx + 1}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="space-y-4">
                      {selectedMappe.notes.map((n, idx) =>
                        renderSinglePaperSheet(n, idx + 1, selectedMappe.notes.length)
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 4. NEUES BLATT SCHREIBEN / EINHEFTEN (Inside Colored Binder Frame) */}
            {binderSection === 'compose' && (
              <div
                className="rounded-r-2xl rounded-l-md p-2.5 sm:p-4 shadow-xl border border-black/15 flex gap-2 sm:gap-3"
                style={{ backgroundColor: activeColor }}
              >
                <div
                  className="w-4 sm:w-6 rounded-l-sm shrink-0 flex flex-col justify-center items-center gap-24 py-8"
                  style={{ backgroundColor: activeSpineColor }}
                >
                  <div className="w-2.5 sm:w-3.5 h-16 rounded-full bg-gradient-to-b from-slate-200 via-slate-300 to-slate-400 border border-slate-500/80 shadow" />
                  <div className="w-2.5 sm:w-3.5 h-16 rounded-full bg-gradient-to-b from-slate-200 via-slate-300 to-slate-400 border border-slate-500/80 shadow" />
                </div>

                <form
                  onSubmit={handleAddNote}
                  className="flex-1 min-w-0 relative bg-[#FFFDF8] text-slate-900 rounded-r-xl rounded-l-sm border border-stone-300 shadow-md overflow-hidden"
                >
                  <div
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 w-10 sm:w-12 border-r border-rose-300/80 bg-[#FAF7EE] flex flex-col justify-between py-10 items-center pointer-events-none"
                  >
                    <span className="w-3.5 h-3.5 rounded-full bg-stone-200 border border-stone-400/80 shadow-inner" />
                    <span className="w-3.5 h-3.5 rounded-full bg-stone-200 border border-stone-400/80 shadow-inner" />
                    <span className="w-3.5 h-3.5 rounded-full bg-stone-200 border border-stone-400/80 shadow-inner" />
                  </div>

                  <div className="pl-13 sm:pl-16 pr-4 sm:pr-7 py-5 sm:py-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-sky-200/90">
                      <div>
                        <div className="text-[11px] font-semibold text-slate-500">
                          Blatt {selectedMappe.notes.length + 1} in „
                          {formatMappeTitle(selectedMappe.ce, selectedMappe.teacher)}“
                        </div>
                        <h2 className="text-lg font-bold text-slate-900">Neues Notizblatt</h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => void openImportModal()}
                        className="text-xs font-semibold text-violet-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Paperclip className="w-3.5 h-3.5" />
                        <span>Collegeblock-Blatt oder Scan einheften</span>
                      </button>
                    </div>

                    <input
                      type="text"
                      value={noteTitle}
                      onChange={(e) => setNoteTitle(e.target.value)}
                      placeholder="Überschrift (z.B. Arbeitsblatt 2 / Lernziel)"
                      className="w-full h-11 px-3 rounded-lg border border-stone-300 bg-white text-slate-900 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />

                    <textarea
                      rows={8}
                      value={noteContent}
                      onChange={(e) => setNoteContent(e.target.value)}
                      placeholder="Zusammenfassung, Merksätze oder Aufgaben..."
                      className="w-full px-3 py-1 rounded-lg border border-stone-300 bg-white text-slate-900 text-sm leading-[28px] focus:outline-none focus:ring-2 focus:ring-sky-500"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(to bottom, transparent 0px, transparent 27px, rgba(148, 163, 184, 0.35) 27px, rgba(148, 163, 184, 0.35) 28px)',
                      }}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setBinderSection(selectedMappe.notes.length > 0 ? 'toc' : 'cover')
                        }
                        className="min-h-[40px] px-4 rounded-xl bg-stone-200 hover:bg-stone-300 text-slate-800 text-xs font-medium cursor-pointer"
                      >
                        Abbrechen
                      </button>
                      <button
                        type="submit"
                        className="min-h-[40px] px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Blatt in Mappe einheften</span>
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Zoom Lightbox for Stapled Sheets & Scans */}
      {previewNote && previewNote.imageDataUrl && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex flex-col">
          <div className="flex items-center justify-between gap-3 px-4 py-3 bg-slate-900/90 border-b border-slate-800 text-white shrink-0">
            <div className="min-w-0 truncate text-sm font-semibold">{previewNote.title}</div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="flex items-center bg-slate-800 rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={() => setPreviewZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  className="p-1.5 hover:bg-slate-700 rounded cursor-pointer"
                  aria-label="Verkleinern"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewZoom(1)}
                  className="px-2 text-xs font-mono-tabular cursor-pointer"
                >
                  {Math.round(previewZoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                  className="p-1.5 hover:bg-slate-700 rounded cursor-pointer"
                  aria-label="Vergrößern"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={async () => {
                  setExportError(null);
                  try {
                    await exportMappeNoteAsPdf(
                      previewNote,
                      selectedMappe
                        ? formatMappeTitle(selectedMappe.ce, selectedMappe.teacher)
                        : 'Mein Ordner'
                    );
                  } catch (err) {
                    setExportError(
                      err instanceof Error ? err.message : 'PDF-Export fehlgeschlagen.'
                    );
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewNote(null)}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
                aria-label="Vorschau schließen"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto os-scroll p-4 flex items-start justify-center">
            <img
              src={previewNote.imageDataUrl}
              alt={previewNote.title}
              style={{ width: `${Math.round(760 * previewZoom)}px`, maxWidth: 'none' }}
              className="rounded-xl shadow-2xl bg-white"
            />
          </div>
        </div>
      )}

      {/* Import Collegeblock Page or Scan into Open Mappe Modal */}
      {showImportModal && selectedMappe && (
        <div className="absolute inset-0 z-40 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Blatt / Scan in Mappe heften
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ziel: {formatMappeTitle(selectedMappe.ce, selectedMappe.teacher)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-3 flex gap-2">
              <button
                type="button"
                onClick={() => setImportTab('collegeblock')}
                className={`flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  importTab === 'collegeblock'
                    ? 'bg-violet-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <BookMarked className="w-3.5 h-3.5" />
                <span>Collegeblock-Seiten</span>
              </button>
              <button
                type="button"
                onClick={() => setImportTab('scans')}
                className={`flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  importTab === 'scans'
                    ? 'bg-teal-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <ScanLine className="w-3.5 h-3.5" />
                <span>Scanner ({scannedDocs.length})</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto os-scroll p-5 space-y-4">
              {exportError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 flex items-center justify-between gap-2">
                  <span>{exportError}</span>
                  <button
                    type="button"
                    onClick={() => setExportError(null)}
                    className="p-0.5 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              {importTab === 'collegeblock' ? (
                loadingImport ? (
                  <p className="text-xs text-slate-500 text-center py-8">
                    Collegeblock-Seiten werden geladen...
                  </p>
                ) : notebookPagesByBook.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-8">
                    Noch keine Collegeblock-Seiten vorhanden.
                  </p>
                ) : (
                  notebookPagesByBook.map(({ notebook, pages }) => (
                    <div key={notebook.id} className="space-y-2">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        {notebook.name} ({pages.length} Seiten)
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {pages.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() =>
                              void handleStapleNotebookPageIntoOpenMappe(notebook, p)
                            }
                            className="rounded-xl border border-slate-200 dark:border-slate-800 hover:border-violet-500 p-1.5 text-left transition-colors cursor-pointer"
                          >
                            <div className="aspect-[3/4] w-full rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden mb-1 flex items-center justify-center">
                              {p.thumbnailDataUrl ? (
                                <img
                                  src={p.thumbnailDataUrl}
                                  alt={`Seite ${p.pageNumber}`}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <span className="text-[11px] font-mono-tabular text-slate-400">
                                  S. {p.pageNumber}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-semibold truncate">
                              Seite {p.pageNumber}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
                )
              ) : scannedDocs.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">
                  Noch keine gescannten Arbeitsblätter oder PDF/DOCs vorhanden.
                </p>
              ) : (
                <div className="space-y-2">
                  {scannedDocs.map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => void handleStapleScanDocIntoOpenMappe(doc)}
                      className="w-full flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-teal-500 text-left transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {doc.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {doc.subject} · {doc.attachmentType?.toUpperCase() || 'SCAN'}
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-teal-600 text-white text-[11px] font-medium shrink-0">
                        Einheften
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Mappe Modal */}
      {showCreateModal && (
        <div className="absolute inset-0 z-30 bg-slate-950/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSaveMappe}
            className="w-full sm:max-w-md max-h-[90vh] overflow-y-auto os-scroll bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {editingMappeId ? 'Mappe bearbeiten' : 'Neue CE-Mappe anlegen'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowCreateModal(false);
                  setEditingMappeId(null);
                }}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs flex items-center gap-2.5">
              <span
                className="w-5 h-5 rounded-md border border-black/15 shrink-0"
                style={{ backgroundColor: normalizeHexColor(formColor, MAPPE_COLORS[0]) }}
              />
              <div>
                <span className="text-slate-500 dark:text-slate-400">Vorschau: </span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {formatMappeTitle(formCe, formTeacher)}
                </span>
              </div>
            </div>

            {schedulePresets.length > 0 && (
              <div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  Aus Stundenplan übernehmen (inkl. Lehrer):
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto os-scroll">
                  {schedulePresets.map((preset) => (
                    <button
                      key={`${preset.subject}_${preset.teacher}`}
                      type="button"
                      onClick={() => {
                        setFormCe(preset.ce);
                        setFormSubject(preset.subject);
                        setFormTeacher(preset.teacher);
                        setFormColor(preset.color);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-sky-950/50 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      {preset.subject}
                      {preset.teacher ? ` · ${preset.teacher}` : ''}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  CE-Bezeichnung
                </label>
                <input
                  type="text"
                  required
                  value={formCe}
                  onChange={(e) => setFormCe(e.target.value)}
                  placeholder="z.B. CE 01 oder CE Anatomie"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Lehrer / Lehrkraft
                </label>
                <input
                  type="text"
                  list="lernos-ordner-teachers"
                  value={formTeacher}
                  onChange={(e) => setFormTeacher(e.target.value)}
                  placeholder="z.B. Hr. Weber (optional)"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
                {knownTeachers.length > 0 && (
                  <>
                    <datalist id="lernos-ordner-teachers">
                      {knownTeachers.map((t) => (
                        <option key={t} value={t} />
                      ))}
                    </datalist>
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      {knownTeachers.slice(0, 6).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setFormTeacher(t)}
                          className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-sky-950/50 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer"
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Zugehöriges Fach (für Stundenplan-Abgleich)
                </label>
                <input
                  type="text"
                  value={formSubject}
                  onChange={(e) => setFormSubject(e.target.value)}
                  placeholder="z.B. Mathematik"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Mappen-Farbe ({MAPPE_COLORS.length} Farben + frei wählbar)
                  </label>
                  <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 uppercase">
                    {normalizeHexColor(formColor, MAPPE_COLORS[0])}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {MAPPE_COLORS.map((hex) => {
                    const selected =
                      normalizeHexColor(formColor, MAPPE_COLORS[0]) === hex.toUpperCase();
                    return (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`Farbe ${hex}`}
                        onClick={() => setFormColor(hex)}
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
                      style={{ backgroundColor: normalizeHexColor(formColor, MAPPE_COLORS[0]) }}
                    />
                    <span>Frei</span>
                    <input
                      type="color"
                      value={normalizeHexColor(formColor, MAPPE_COLORS[0])}
                      onChange={(e) => setFormColor(normalizeHexColor(e.target.value, MAPPE_COLORS[0]))}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowCreateModal(false);
                  setEditingMappeId(null);
                }}
                className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
              >
                Abbrechen
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium cursor-pointer"
              >
                {editingMappeId ? 'Speichern' : 'Mappe erstellen'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Paperclip Picker for Scan Sheets inside Mein Ordner */}
      {clipTargetNoteId && selectedMappe && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4 max-h-[84vh] flex flex-col">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Paperclip className="w-4 h-4 text-amber-600 shrink-0" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Collegeblock-Blatt anheften
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setClipTargetNoteId(null)}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto os-scroll space-y-2 pr-1">
              {loadingClipPages ? (
                <p className="text-xs text-slate-500 text-center py-8">
                  Collegeblock-Blätter werden geladen…
                </p>
              ) : (
                (() => {
                  const targetNote = selectedMappe.notes.find((x) => x.id === clipTargetNoteId);
                  if (!targetNote) return null;
                  const ranked = rankCollegeblockPagesForWorksheet(
                    targetNote.title,
                    selectedMappe.subject || selectedMappe.ce,
                    notebooks,
                    clipAllPages
                  );
                  if (ranked.length === 0) {
                    return (
                      <p className="text-xs text-slate-500 text-center py-8">
                        Noch keine Collegeblock-Seiten vorhanden.
                      </p>
                    );
                  }
                  const attachedSet = new Set(
                    (targetNote.attachedPages ?? []).map((a) => a.pageId)
                  );
                  return ranked.map((item) => {
                    const clipped = attachedSet.has(item.page.id);
                    return (
                      <div
                        key={item.page.id}
                        className={`rounded-xl border p-2.5 flex items-center justify-between gap-3 ${
                          clipped
                            ? 'border-amber-400 bg-amber-50/70 dark:bg-amber-950/30'
                            : 'border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {item.page.title || `Seite ${item.page.pageNumber}`}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {item.notebook.name} · Seite {item.page.pageNumber}
                          </div>
                          {item.isMatch && (
                            <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300 truncate">
                              {item.matchReason}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void handleToggleAttachPageToMappeNote(
                              targetNote.id,
                              item.notebook,
                              item.page
                            )
                          }
                          className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                            clipped
                              ? 'bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
                              : 'bg-amber-600 hover:bg-amber-700 text-white'
                          }`}
                        >
                          <Paperclip className="w-3.5 h-3.5" />
                          <span>{clipped ? 'Lösen' : 'Anheften'}</span>
                        </button>
                      </div>
                    );
                  });
                })()
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
