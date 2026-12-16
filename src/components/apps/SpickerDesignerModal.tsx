import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  FileText,
  Folder,
  Loader2,
  PenLine,
  Plus,
  ScanLine,
  Send,
  Sparkles,
  Trash2,
  Upload,
  Watch,
  X,
} from 'lucide-react';
import { loadOrRenderPageImage } from '../../lib/pdfRenderer';
import {
  buildSpickerCardFromDraft,
  generateAiSpicker,
  type GeneratedSpickerDraft,
  prepareBookPageImageAttachment,
  prepareSpickerAttachment,
  type SpickerAttachmentPayload,
} from '../../lib/spickerClient';
import {
  deleteSpickerCard,
  getBookPageImage,
  getBookTextIndex,
  saveSpickerCard,
} from '../../lib/storage';
import type {
  BookRecord,
  OrdnerMappe,
  ScannedDocRecord,
  ScheduleEntry,
  SpickerCard,
  SpickerLayoutStyle,
} from '../../types/os';

interface SpickerDesignerModalProps {
  isOpen: boolean;
  onClose: () => void;
  books: BookRecord[];
  activeBookId: string | null;
  scannedDocs: ScannedDocRecord[];
  mappen: OrdnerMappe[];
  scheduleEntries: ScheduleEntry[];
  spickers: SpickerCard[];
  onSpickersChanged: () => Promise<void>;
}

const STYLE_OPTIONS: Array<{
  id: SpickerLayoutStyle;
  label: string;
  hint: string;
}> = [
  { id: 'kompakt', label: 'Kompakt', hint: 'Kurze Fakten & Werte' },
  { id: 'formeln', label: 'Formeln', hint: 'Normwerte & Schemata' },
  { id: 'stichpunkte', label: 'Stichpunkte', hint: 'Klare Prüfungspunkte' },
  { id: 'quiz', label: 'Kurz-Quiz', hint: 'Frage → Antwort' },
];

const ACCENT_COLORS = [
  { hex: '#0EA5E9', label: 'Sky' },
  { hex: '#10B981', label: 'Smaragd' },
  { hex: '#F59E0B', label: 'Amber' },
  { hex: '#EC4899', label: 'Pink' },
  { hex: '#8B5CF6', label: 'Violett' },
];

function parsePageRangeInput(raw: string, maxPages: number): number[] {
  const cleaned = raw.trim();
  if (!cleaned) return [1];
  const pages = new Set<number>();
  for (const part of cleaned.split(',')) {
    const trimmed = part.trim();
    const rangeMatch = trimmed.match(/^(\d+)\s*[-–]\s*(\d+)$/);
    if (rangeMatch) {
      const a = Math.max(1, Math.min(maxPages, Number(rangeMatch[1])));
      const b = Math.max(1, Math.min(maxPages, Number(rangeMatch[2])));
      const start = Math.min(a, b);
      const end = Math.min(Math.max(a, b), start + 5);
      for (let p = start; p <= end; p++) pages.add(p);
    } else if (/^\d+$/.test(trimmed)) {
      pages.add(Math.max(1, Math.min(maxPages, Number(trimmed))));
    }
  }
  return Array.from(pages).slice(0, 6);
}

export const SpickerDesignerModal: React.FC<SpickerDesignerModalProps> = ({
  isOpen,
  onClose,
  books,
  activeBookId,
  scannedDocs,
  mappen,
  scheduleEntries,
  spickers,
  onSpickersChanged,
}) => {
  const [mobilePanel, setMobilePanel] = useState<'input' | 'preview'>('input');

  const [topic, setTopic] = useState('');
  const [subject, setSubject] = useState('');
  const [style, setStyle] = useState<SpickerLayoutStyle>('kompakt');
  const [accentColor, setAccentColor] = useState<string>('#0EA5E9');
  const [notes, setNotes] = useState('');

  // Book selector
  const [selectedBookId, setSelectedBookId] = useState<string>(
    () => activeBookId || books[0]?.id || ''
  );
  const [pageRangeInput, setPageRangeInput] = useState<string>(() => {
    const b = books.find((item) => item.id === activeBookId) ?? books[0];
    return b ? String(b.lastPage || 1) : '1';
  });
  const [bookExcerpt, setBookExcerpt] = useState<string>('');
  const [bookExcerptLabel, setBookExcerptLabel] = useState<string>('');
  const [loadingBookPages, setLoadingBookPages] = useState(false);

  // Selected worksheets & Mappen
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [selectedMappeIds, setSelectedMappeIds] = useState<string[]>([]);
  const [attachments, setAttachments] = useState<SpickerAttachmentPayload[]>([]);

  // Draft & feedback
  const [generating, setGenerating] = useState(false);
  const [sendingWatch, setSendingWatch] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [editingDraftId, setEditingDraftId] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState<GeneratedSpickerDraft | null>(null);
  const [manualMode, setManualMode] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const subjectSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const s of scheduleEntries) {
      if (s.subject) set.add(s.ce ? `${s.ce} · ${s.subject}` : s.subject);
    }
    for (const m of mappen) {
      if (m.subject || m.ce) set.add(m.ce ? `${m.ce} · ${m.subject}` : m.subject);
    }
    return Array.from(set).slice(0, 8);
  }, [mappen, scheduleEntries]);

  if (!isOpen) return null;

  const selectedBook = books.find((b) => b.id === selectedBookId) ?? books[0] ?? null;

  const handleLoadBookPages = async () => {
    if (!selectedBook) return;
    setErrorMsg(null);
    setLoadingBookPages(true);
    try {
      const pagesToRead = parsePageRangeInput(pageRangeInput, selectedBook.pageCount);
      if (pagesToRead.length === 0) {
        throw new Error('Bitte gültige Seitenzahlen angeben (z. B. 42 oder 40-43).');
      }
      const textIndex = await getBookTextIndex(selectedBook.id);
      const chunks: string[] = [];
      let attachedImgs = 0;

      for (const pNum of pagesToRead) {
        const textEntry = textIndex?.find((p) => p.page === pNum);
        const pageText = textEntry?.text?.trim() || '';
        if (pageText.length >= 25) {
          chunks.push(`[Seite ${pNum}]\n${pageText}`);
        } else {
          // Scanned PDF page without OCR text -> attach page image for Gemini Vision!
          let blob = await getBookPageImage(selectedBook.id, pNum);
          if (!blob) {
            blob = await loadOrRenderPageImage(selectedBook.id, pNum);
          }
          if (blob && attachedImgs < 2) {
            const imgAtt = await prepareBookPageImageAttachment(
              blob,
              `${selectedBook.title} S.${pNum}`
            );
            setAttachments((prev) => [...prev.slice(0, 3), imgAtt]);
            attachedImgs += 1;
            chunks.push(`[Seite ${pNum} als Bild angehängt]`);
          }
        }
      }

      if (chunks.length === 0 && attachedImgs === 0) {
        throw new Error(
          'Auf diesen Buchseiten wurde noch kein Text gefunden. Öffne die Seite kurz im Fachbuch oder lade sie als Bild hoch.'
        );
      }

      setBookExcerpt(chunks.join('\n\n'));
      setBookExcerptLabel(
        `${selectedBook.title} (S. ${pagesToRead.join(', ')})`
      );
      if (!topic.trim()) {
        setTopic(`${selectedBook.title} · S. ${pagesToRead[0]}`);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Buchseiten konnten nicht geladen werden.'
      );
    } finally {
      setLoadingBookPages(false);
    }
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg(null);
    const next: SpickerAttachmentPayload[] = [];
    for (const file of Array.from(files).slice(0, 4)) {
      try {
        const prepared = await prepareSpickerAttachment(file);
        next.push(prepared);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : `Fehler bei "${file.name}".`
        );
      }
    }
    if (next.length > 0) {
      setAttachments((prev) => [...prev, ...next].slice(0, 4));
    }
  };

  const handleGenerateSpicker = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);

    const worksheetTexts: string[] = [];
    for (const id of selectedDocIds) {
      const doc = scannedDocs.find((d) => d.id === id);
      if (doc) {
        worksheetTexts.push(
          `Arbeitsblatt "${doc.title}" (${doc.subject}):\n${doc.content || '(gescanntes Blatt)'}`
        );
      }
    }
    for (const id of selectedMappeIds) {
      const mappe = mappen.find((m) => m.id === id);
      if (mappe) {
        const combinedNotes = mappe.notes
          .slice(0, 6)
          .map((n) => `• ${n.title}: ${n.content}`)
          .join('\n');
        if (combinedNotes) {
          worksheetTexts.push(
            `Mappe "${mappe.ce} ${mappe.subject}":\n${combinedNotes}`
          );
        }
      }
    }

    // If a selected scanned doc has imageDataUrl and no text, attach image automatically
    const extraImageAttachments: Array<{
      name: string;
      mimeType: string;
      base64: string;
    }> = [];
    for (const id of selectedDocIds) {
      const doc = scannedDocs.find((d) => d.id === id);
      if (doc && !doc.content?.trim() && doc.imageDataUrl) {
        extraImageAttachments.push({
          name: doc.title,
          mimeType: 'image/jpeg',
          base64: doc.imageDataUrl,
        });
      }
    }

    const allAttachments = [
      ...attachments.map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        base64: a.base64,
      })),
      ...extraImageAttachments,
    ].slice(0, 4);

    if (
      !topic.trim() &&
      !notes.trim() &&
      !bookExcerpt.trim() &&
      worksheetTexts.length === 0 &&
      allAttachments.length === 0
    ) {
      setErrorMsg(
        'Bitte gib ein Thema an oder wähle mindestens eine Quelle (Fachbuch, Arbeitsblatt, Mappe oder Datei).'
      );
      return;
    }

    setGenerating(true);
    try {
      const generated = await generateAiSpicker({
        topic: topic.trim(),
        subject: subject.trim(),
        style,
        notes: notes.trim() || undefined,
        bookExcerpt: bookExcerpt.trim() || undefined,
        worksheetTexts,
        attachments: allAttachments,
      });
      setEditingDraftId(undefined);
      setDraft(generated);
      setManualMode(false);
      setMobilePanel('preview');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'KI-Spickzettel konnte nicht erstellt werden.'
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleOpenManualDraft = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setEditingDraftId(undefined);
    setManualMode(true);
    setDraft({
      title: topic.trim() || 'Mein Spickzettel',
      subject: subject.trim() || 'Allgemein',
      keyFormulaOrMnemonic: '',
      quickFacts: notes
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 3),
      sections: [
        {
          heading: 'Wichtigste Punkte',
          points:
            notes
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean).length > 0
              ? notes
                  .split('\n')
                  .map((l) => l.trim())
                  .filter(Boolean)
                  .slice(0, 5)
              : ['Merksatz 1 hier eintragen'],
        },
      ],
    });
    setMobilePanel('preview');
  };

  const handleSaveAndSendToWatch = async () => {
    if (!draft) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setSendingWatch(true);
    try {
      const sources: string[] = [];
      if (bookExcerptLabel) sources.push(bookExcerptLabel);
      if (selectedDocIds.length > 0) sources.push(`${selectedDocIds.length} Arbeitsblatt`);
      if (selectedMappeIds.length > 0) sources.push(`${selectedMappeIds.length} Mappe`);
      if (attachments.length > 0) sources.push(`${attachments.length} Datei`);
      if (topic.trim()) sources.push('Thema');

      const existingCard = editingDraftId
        ? spickers.find((s) => s.id === editingDraftId)
        : undefined;

      const card = buildSpickerCardFromDraft({
        id: editingDraftId,
        draft,
        accentColor,
        layoutStyle: style,
        sourceLabel: sources.join(' · ') || existingCard?.sourceLabel,
        createdAt: existingCard?.createdAt,
      });

      await saveSpickerCard(card);
      await onSpickersChanged();
      setEditingDraftId(card.id);
      setSuccessMsg(
        `„${card.title}“ gespeichert und direkt per Live-Sync auf deine Uhr geschickt!`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Spickzettel konnte nicht gesendet werden.'
      );
    } finally {
      setSendingWatch(false);
    }
  };

  const handleResendCard = async (card: SpickerCard) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    const updated: SpickerCard = {
      ...card,
      sentToWatchAt: Date.now(),
      updatedAt: Date.now(),
    };
    await saveSpickerCard(updated);
    await onSpickersChanged();
    setSuccessMsg(`„${card.title}“ erneut an die Uhr gesendet.`);
  };

  const handleDeleteCard = async (id: string) => {
    await deleteSpickerCard(id);
    if (editingDraftId === id) {
      setEditingDraftId(undefined);
      setDraft(null);
    }
    await onSpickersChanged();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-5">
      <div className="w-full max-w-5xl max-h-[94vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        {/* Top Modal Header */}
        <header className="px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 bg-slate-50/80 dark:bg-slate-900">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-violet-500/12 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white truncate">
                Spicker hinzufügen
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Material eingeben → KI designt Watch-Spickzettel → direkt auf die Uhr
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Spicker-Designer schließen"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* Mobile Sub-Tab Switcher */}
        <div className="lg:hidden px-4 py-2 border-b border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-2 bg-white dark:bg-slate-900 shrink-0">
          <button
            type="button"
            onClick={() => setMobilePanel('input')}
            className={`min-h-[40px] rounded-xl text-xs font-semibold cursor-pointer ${
              mobilePanel === 'input'
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            1. Material & Thema
          </button>
          <button
            type="button"
            onClick={() => setMobilePanel('preview')}
            className={`min-h-[40px] rounded-xl text-xs font-semibold cursor-pointer ${
              mobilePanel === 'preview'
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            2. Watch-Vorschau ({spickers.length})
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto os-scroll p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* LEFT COLUMN: Sources & KI Prompting */}
          <div
            className={`lg:col-span-7 space-y-5 ${
              mobilePanel === 'input' ? 'block' : 'hidden lg:block'
            }`}
          >
            {/* Topic + Subject */}
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Thema oder Prüfungspunkt
                  </label>
                  <input
                    type="text"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder="z. B. Vitalzeichen, Herzinsuffizienz, Dreisatz…"
                    className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Fach / Lernfeld
                  </label>
                  <input
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="z. B. CE 04 · Pflege"
                    className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                  />
                </div>
              </div>

              {subjectSuggestions.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {subjectSuggestions.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setSubject(item)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer transition-colors ${
                        subject === item
                          ? 'bg-violet-600 border-violet-600 text-white'
                          : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-violet-400'
                      }`}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Book Excerpt Picker */}
            {books.length > 0 && (
              <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                  <BookOpen className="w-4 h-4 text-sky-500" />
                  <span>Aus Fachbuch übernehmen</span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    value={selectedBook?.id || ''}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedBookId(nextId);
                      const nextBook = books.find((b) => b.id === nextId);
                      if (nextBook) setPageRangeInput(String(nextBook.lastPage || 1));
                    }}
                    className="flex-1 h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  >
                    {books.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title} ({b.pageCount} S.)
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={pageRangeInput}
                    onChange={(e) => setPageRangeInput(e.target.value)}
                    placeholder="S. z. B. 42-44"
                    className="sm:w-28 h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono-tabular text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={loadingBookPages}
                    onClick={() => void handleLoadBookPages()}
                    className="min-h-[40px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {loadingBookPages ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                    <span>Seiten laden</span>
                  </button>
                </div>
                {bookExcerptLabel && (
                  <div className="flex items-center justify-between gap-2 text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 rounded-xl px-3 py-2">
                    <span className="truncate">
                      Übernommen: <strong>{bookExcerptLabel}</strong> ({bookExcerpt.length}{' '}
                      Zeichen)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setBookExcerpt('');
                        setBookExcerptLabel('');
                      }}
                      className="text-xs underline shrink-0 cursor-pointer"
                    >
                      Entfernen
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Scanned Worksheets & Mappen Picker */}
            {(scannedDocs.length > 0 || mappen.length > 0) && (
              <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-4 space-y-3">
                {scannedDocs.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                      <ScanLine className="w-4 h-4 text-teal-500" />
                      <span>Arbeitsblätter einbeziehen</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {scannedDocs.slice(0, 8).map((doc) => {
                        const active = selectedDocIds.includes(doc.id);
                        return (
                          <button
                            key={doc.id}
                            type="button"
                            onClick={() =>
                              setSelectedDocIds((prev) =>
                                active
                                  ? prev.filter((x) => x !== doc.id)
                                  : [...prev, doc.id]
                              )
                            }
                            className={`min-h-[34px] px-3 py-1 rounded-xl text-xs border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                              active
                                ? 'bg-teal-600 border-teal-600 text-white'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {active && <Check className="w-3 h-3" />}
                            <span className="truncate max-w-[180px]">{doc.title}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {mappen.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                      <Folder className="w-4 h-4 text-indigo-500" />
                      <span>Mappen / Notizen einbeziehen</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {mappen.slice(0, 8).map((mappe) => {
                        const active = selectedMappeIds.includes(mappe.id);
                        return (
                          <button
                            key={mappe.id}
                            type="button"
                            onClick={() =>
                              setSelectedMappeIds((prev) =>
                                active
                                  ? prev.filter((x) => x !== mappe.id)
                                  : [...prev, mappe.id]
                              )
                            }
                            className={`min-h-[34px] px-3 py-1 rounded-xl text-xs border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                              active
                                ? 'bg-indigo-600 border-indigo-600 text-white'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {active && <Check className="w-3 h-3" />}
                            <span className="truncate max-w-[180px]">
                              {mappe.ce} ({mappe.notes.length})
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Upload Files + Extra Notes */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Dateien oder Fotos anhängen (PDF, Bild, TXT)
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.txt,.md,.csv,image/*"
                  className="hidden"
                  onChange={(e) => {
                    void handleFilesSelected(e.target.files);
                    e.currentTarget.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[38px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Datei auswählen</span>
                </button>
              </div>

              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {attachments.map((att) => (
                    <div
                      key={att.id}
                      className="px-3 py-1.5 rounded-xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800/70 text-xs text-violet-900 dark:text-violet-100 inline-flex items-center gap-2"
                    >
                      <FileText className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate max-w-[160px]">{att.name}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setAttachments((prev) => prev.filter((x) => x.id !== att.id))
                        }
                        aria-label={`${att.name} entfernen`}
                        className="text-violet-500 hover:text-rose-500 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Zusätzliche Stichworte / Definitionen (optional)
                </label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Füge hier Stichpunkte, Formeln oder Textausschnitte ein, die unbedingt auf dem Spicker stehen sollen…"
                  className="w-full p-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:border-violet-500 resize-y"
                />
              </div>
            </div>

            {/* Watch Style + Accent Color */}
            <div className="space-y-3 pt-1">
              <div>
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Watch-Design & Aufbau
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {STYLE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setStyle(opt.id)}
                      className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        style === opt.id
                          ? 'bg-violet-50 dark:bg-violet-950/50 border-violet-500 text-violet-900 dark:text-violet-100'
                          : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-semibold">{opt.label}</div>
                      <div className="text-[11px] opacity-75 mt-0.5">{opt.hint}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Akzentfarbe auf der Uhr:
                </span>
                <div className="flex items-center gap-2">
                  {ACCENT_COLORS.map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      aria-label={`Farbe ${c.label}`}
                      onClick={() => setAccentColor(c.hex)}
                      className={`w-7 h-7 rounded-full border-2 cursor-pointer transition-transform ${
                        accentColor === c.hex
                          ? 'border-slate-900 dark:border-white scale-110'
                          : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c.hex }}
                    />
                  ))}
                </div>
              </div>
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleGenerateSpicker()}
                className="flex-1 min-w-[220px] min-h-[46px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 shadow-sm"
              >
                {generating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>KI designt Spickzettel…</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>KI-Spickzettel designen</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleOpenManualDraft}
                className="min-h-[46px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <PenLine className="w-3.5 h-3.5" />
                <span>Selbst schreiben</span>
              </button>
            </div>
          </div>

          {/* RIGHT COLUMN: OLED Watch Preview + Send to Watch + Saved List */}
          <div
            className={`lg:col-span-5 space-y-4 ${
              mobilePanel === 'preview' ? 'block' : 'hidden lg:block'
            }`}
          >
            {successMsg && (
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
                <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-500" />
                <span>{successMsg}</span>
              </div>
            )}

            {/* Watch Preview Frame */}
            <div className="rounded-2xl bg-slate-950 border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span className="flex items-center gap-1.5 font-medium text-slate-200">
                  <Watch className="w-3.5 h-3.5 text-sky-400" />
                  <span>Watch OLED-Vorschau</span>
                </span>
                <span className="text-[11px] font-mono-tabular">$coolZz.HooD Watch</span>
              </div>

              <div className="mx-auto max-w-[300px] rounded-[34px] border-4 border-slate-800 bg-black p-3.5 text-slate-100 space-y-2.5 min-h-[260px] max-h-[340px] overflow-y-auto os-scroll">
                {!draft ? (
                  <div className="h-[220px] flex flex-col items-center justify-center text-center px-3 space-y-2">
                    <Sparkles className="w-6 h-6 text-violet-400" />
                    <div className="text-xs font-medium text-slate-200">
                      Noch kein Entwurf aktiv
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Wähle links Thema, Buchseiten, Arbeitsblatt oder Datei und klicke auf „KI-Spickzettel designen“.
                    </p>
                  </div>
                ) : (
                  <>
                    <div
                      className="h-1 w-12 rounded-full"
                      style={{ backgroundColor: accentColor }}
                    />
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-400 truncate">
                        {draft.subject || 'Allgemein'}
                      </div>
                      <div className="text-sm font-bold text-white leading-snug">
                        {draft.title}
                      </div>
                    </div>

                    {draft.keyFormulaOrMnemonic && (
                      <div
                        className="rounded-xl p-2.5 text-[11px] font-medium leading-snug border"
                        style={{
                          backgroundColor: `${accentColor}1A`,
                          borderColor: `${accentColor}55`,
                          color: '#F8FAFC',
                        }}
                      >
                        {draft.keyFormulaOrMnemonic}
                      </div>
                    )}

                    {draft.quickFacts.length > 0 && (
                      <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-2.5 space-y-1">
                        <div className="text-[10px] font-semibold text-slate-400">
                          Sofort-Fakten
                        </div>
                        {draft.quickFacts.map((fact, idx) => (
                          <div
                            key={idx}
                            className="text-[11px] text-slate-100 leading-snug flex gap-1.5"
                          >
                            <span style={{ color: accentColor }}>•</span>
                            <span>{fact}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {draft.sections.map((sec, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl bg-slate-900/70 border border-slate-800/90 p-2.5 space-y-1"
                      >
                        <div className="text-[11px] font-semibold text-white">
                          {sec.heading}
                        </div>
                        {sec.points.map((pt, pIdx) => (
                          <div
                            key={pIdx}
                            className="text-[11px] text-slate-300 leading-snug flex gap-1.5"
                          >
                            <span className="text-slate-500">–</span>
                            <span>{pt}</span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </>
                )}
              </div>

              {draft && (
                <div className="space-y-2.5 pt-1">
                  {/* Quick Inline Edit Inputs */}
                  <div className="grid grid-cols-1 gap-2">
                    <input
                      type="text"
                      value={draft.title}
                      onChange={(e) =>
                        setDraft((prev) =>
                          prev ? { ...prev, title: e.target.value } : prev
                        )
                      }
                      placeholder="Titel des Spickzettels"
                      className="h-9 px-3 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-sky-500"
                    />
                    <input
                      type="text"
                      value={draft.keyFormulaOrMnemonic}
                      onChange={(e) =>
                        setDraft((prev) =>
                          prev
                            ? { ...prev, keyFormulaOrMnemonic: e.target.value }
                            : prev
                        )
                      }
                      placeholder="Wichtigste Formel / Eselsbrücke (optional)"
                      className="h-9 px-3 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-sky-500"
                    />
                    {manualMode && (
                      <textarea
                        rows={3}
                        value={
                          draft.sections[0]?.points.join('\n') || ''
                        }
                        onChange={(e) => {
                          const lines = e.target.value
                            .split('\n')
                            .map((s) => s.trim());
                          setDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  sections: [
                                    {
                                      heading:
                                        prev.sections[0]?.heading || 'Wichtigste Punkte',
                                      points: lines.length > 0 ? lines : [''],
                                    },
                                  ],
                                }
                              : prev
                          );
                        }}
                        placeholder="Eine Zeile pro Merksatz…"
                        className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-sky-500"
                      />
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={sendingWatch}
                    onClick={() => void handleSaveAndSendToWatch()}
                    className="w-full min-h-[44px] px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {sendingWatch ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Sendet an Uhr…</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4" />
                        <span>Speichern & direkt an Uhr senden</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>

            {/* Saved Spicker Cards */}
            <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-white">
                <span>Auf Uhr gespeicherte Spicker</span>
                <span className="font-mono-tabular text-slate-400">
                  {spickers.length}
                </span>
              </div>

              {spickers.length === 0 ? (
                <div className="text-xs text-slate-500 dark:text-slate-400 py-2">
                  Noch keine Spickzettel an die Uhr gesendet.
                </div>
              ) : (
                <div className="space-y-2 max-h-52 overflow-y-auto os-scroll pr-0.5">
                  {spickers.map((card) => (
                    <div
                      key={card.id}
                      className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2.5 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setEditingDraftId(card.id);
                          setAccentColor(card.accentColor || '#0EA5E9');
                          setStyle(card.layoutStyle || 'kompakt');
                          setDraft({
                            title: card.title,
                            subject: card.subject,
                            keyFormulaOrMnemonic: card.keyFormulaOrMnemonic || '',
                            quickFacts: card.quickFacts,
                            sections: card.sections,
                          });
                        }}
                        className="min-w-0 flex-1 text-left flex items-center gap-2.5 cursor-pointer"
                      >
                        <span
                          className="w-2.5 h-8 rounded-full shrink-0"
                          style={{ backgroundColor: card.accentColor || '#0EA5E9' }}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {card.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {card.subject} · {card.sections.length} Blöcke
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          title="Erneut an Uhr senden"
                          onClick={() => void handleResendCard(card)}
                          className="min-h-[34px] px-2.5 rounded-lg bg-sky-50 dark:bg-sky-950/50 hover:bg-sky-100 dark:hover:bg-sky-900/60 text-sky-700 dark:text-sky-300 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Send className="w-3 h-3" />
                          <span>Uhr</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`${card.title} löschen`}
                          onClick={() => void handleDeleteCard(card.id)}
                          className="min-h-[34px] min-w-[34px] rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-400 hover:text-rose-500 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
