import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  FileDown,
  FileText,
  FolderOpen,
  Loader2,
  Mail,
  Maximize2,
  Minimize2,
  Paperclip,
  Plus,
  Presentation,
  ScanLine,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import {
  buildGroupMembersList,
  createGroupPresentationFromAi,
  generateGroupPresentationAi,
  GROUP_MEMBER_COLORS,
  type GruppenarbeitAttachment,
} from '../../lib/gruppenarbeitClient';
import {
  buildGroupPresentationPptxBlob,
  downloadGroupPresentationAsPptx,
  exportGroupPresentationAsPdf,
} from '../../lib/pptxExport';
import { prepareSpickerAttachment } from '../../lib/spickerClient';
import {
  deleteGroupPresentation,
  getBookTextIndex,
  saveGroupPresentation,
} from '../../lib/storage';
import type {
  BookRecord,
  GmailComposePrefill,
  GroupPresentation,
  GroupSlide,
  HomeworkItem,
  OrdnerMappe,
  ScannedDocRecord,
} from '../../types/os';

interface GruppenarbeitAppProps {
  presentations: GroupPresentation[];
  books: BookRecord[];
  activeBookId: string | null;
  scannedDocs: ScannedDocRecord[];
  mappen: OrdnerMappe[];
  homeworks?: HomeworkItem[];
  isPhoneLayout: boolean;
  initialDraft?: { topic: string; description: string } | null;
  onInitialDraftConsumed?: () => void;
  initialDeckId?: string | null;
  onInitialDeckIdConsumed?: () => void;
  onPresentationsChanged: () => Promise<unknown>;
  onSaveReferatToCalendar?: (item: HomeworkItem) => Promise<void>;
  onOpenSchulkalender?: () => void;
  onSendPresentationByMail?: (prefill: GmailComposePrefill) => void;
}

function blobToBase64DataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
    reader.readAsDataURL(blob);
  });
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export const GruppenarbeitApp: React.FC<GruppenarbeitAppProps> = ({
  presentations,
  books,
  activeBookId,
  scannedDocs,
  mappen,
  homeworks = [],
  isPhoneLayout,
  initialDraft,
  onInitialDraftConsumed,
  initialDeckId,
  onInitialDeckIdConsumed,
  onPresentationsChanged,
  onSaveReferatToCalendar,
  onOpenSchulkalender,
  onSendPresentationByMail,
}) => {
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(
    () => presentations[0]?.id ?? null
  );
  const [viewMode, setViewMode] = useState<'create' | 'deck'>(() =>
    presentations.length > 0 && !initialDraft ? 'deck' : 'create'
  );

  // Creation form state
  const [topic, setTopic] = useState(() => initialDraft?.topic || '');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState(
    () => initialDraft?.description || ''
  );
  const [memberCount, setMemberCount] = useState<number>(4);
  const [memberNames, setMemberNames] = useState<string[]>([
    'Person 1',
    'Person 2',
    'Person 3',
    'Person 4',
    'Person 5',
    'Person 6',
    'Person 7',
    'Person 8',
  ]);
  const [slidesPerMember, setSlidesPerMember] = useState<number>(2);
  const [attachments, setAttachments] = useState<GruppenarbeitAttachment[]>([]);
  const [selectedScanIds, setSelectedScanIds] = useState<string[]>([]);
  const [selectedMappeNoteIds, setSelectedMappeNoteIds] = useState<string[]>([]);
  const [includeActiveBook, setIncludeActiveBook] = useState(false);
  const [showMaterialPicker, setShowMaterialPicker] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);

  // Deck studio state
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [speakerFilterIdx, setSpeakerFilterIdx] = useState<number | null>(null);
  const [fullscreenPresent, setFullscreenPresent] = useState(false);
  const [copiedSpeechId, setCopiedSpeechId] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState<'pptx' | 'pdf' | 'mail' | null>(null);
  const [actionBanner, setActionBanner] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  // Submission / presentation deadline prompt (always asked at end of creation & editable anytime)
  const [deadlineModalDeck, setDeadlineModalDeck] = useState<GroupPresentation | null>(null);
  const [deadlineDate, setDeadlineDate] = useState<string>(() => addDaysIso(7));
  const [deadlineTime, setDeadlineTime] = useState<string>('08:00');
  const [savingDeadline, setSavingDeadline] = useState(false);

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!initialDraft) return;
    setTopic(initialDraft.topic || '');
    setDescription(initialDraft.description || '');
    setViewMode('create');
    onInitialDraftConsumed?.();
  }, [initialDraft, onInitialDraftConsumed]);

  React.useEffect(() => {
    if (!initialDeckId) return;
    const match = presentations.find((p) => p.id === initialDeckId);
    if (match) {
      setSelectedDeckId(match.id);
      setActiveSlideIdx(0);
      setSpeakerFilterIdx(null);
      setViewMode('deck');
    }
    onInitialDeckIdConsumed?.();
  }, [initialDeckId, onInitialDeckIdConsumed, presentations]);

  const activeDeck = useMemo(
    () => presentations.find((p) => p.id === selectedDeckId) ?? presentations[0] ?? null,
    [presentations, selectedDeckId]
  );

  const activeBook = useMemo(
    () => books.find((b) => b.id === activeBookId) ?? books[0] ?? null,
    [activeBookId, books]
  );

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setGenerateError(null);
    try {
      const prepared: GruppenarbeitAttachment[] = [];
      for (const file of Array.from(files)) {
        const att = await prepareSpickerAttachment(file);
        prepared.push(att);
      }
      setAttachments((prev) => [...prev, ...prepared].slice(0, 5));
    } catch (err) {
      setGenerateError(
        err instanceof Error ? err.message : 'Datei konnte nicht geladen werden.'
      );
    }
  };

  const handleGeneratePresentation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (generating) return;
    setGenerateError(null);

    const sourceTexts: string[] = [];
    const extraAttachments: Array<{ name: string; mimeType: string; base64: string }> =
      attachments.map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        base64: a.base64,
      }));

    for (const scanId of selectedScanIds) {
      const doc = scannedDocs.find((d) => d.id === scanId);
      if (!doc) continue;
      if (doc.content.trim()) {
        sourceTexts.push(`Arbeitsblatt "${doc.title}" (${doc.subject}):\n${doc.content}`);
      }
      const imgUrl = doc.annotatedImageDataUrl || doc.imageDataUrl;
      if (imgUrl && imgUrl.startsWith('data:image/') && extraAttachments.length < 5) {
        extraAttachments.push({
          name: `${doc.title}.jpg`,
          mimeType: 'image/jpeg',
          base64: imgUrl,
        });
      }
    }

    for (const m of mappen) {
      for (const note of m.notes) {
        if (selectedMappeNoteIds.includes(note.id)) {
          sourceTexts.push(
            `Mappe ${m.ce} (${m.subject}) · ${note.title}:\n${note.content}`
          );
        }
      }
    }

    if (includeActiveBook && activeBook) {
      try {
        const pages = await getBookTextIndex(activeBook.id);
        if (pages && pages.length > 0) {
          const targetIdx = Math.max(0, activeBook.lastPage - 1);
          const slice = pages.slice(Math.max(0, targetIdx - 1), targetIdx + 3);
          const excerpt = slice.map((p) => `[S.${p.page}] ${p.text}`).join('\n');
          if (excerpt.trim()) {
            sourceTexts.push(`Fachbuch "${activeBook.title}":\n${excerpt.slice(0, 6000)}`);
          }
        }
      } catch {
        // ignore if book has no text index
      }
    }

    if (
      !topic.trim() &&
      !description.trim() &&
      sourceTexts.length === 0 &&
      extraAttachments.length === 0
    ) {
      setGenerateError(
        'Bitte gib ein Themenfeld an, beschreibe die Aufgabe oder scanne/wähle Material aus.'
      );
      return;
    }

    setGenerating(true);
    try {
      const members = buildGroupMembersList(memberCount, memberNames);
      const aiRes = await generateGroupPresentationAi({
        topic: topic.trim(),
        subject: subject.trim(),
        description: description.trim(),
        memberCount: members.length,
        memberNames: members.map((m) => m.name),
        slidesPerMember,
        sourceTexts,
        attachments: extraAttachments,
      });

      const newDeck = createGroupPresentationFromAi({
        topic: topic.trim(),
        description: description.trim(),
        members,
        aiResult: aiRes,
      });

      await saveGroupPresentation(newDeck);
      await onPresentationsChanged();
      setSelectedDeckId(newDeck.id);
      setActiveSlideIdx(0);
      setSpeakerFilterIdx(null);
      setViewMode('deck');
      setActionBanner({
        ok: true,
        text: `Präsentation mit ${newDeck.slides.length} Folien farblich auf ${members.length} Personen aufgeteilt.`,
      });
      // Always ask at the end when the PowerPoint must be submitted/presented -> saves as Referat
      setDeadlineDate(addDaysIso(7));
      setDeadlineTime('08:00');
      setDeadlineModalDeck(newDeck);
    } catch (err) {
      setGenerateError(
        err instanceof Error
          ? err.message
          : 'PowerPoint konnte nicht automatisch erstellt werden.'
      );
    } finally {
      setGenerating(false);
    }
  };

  const openDeadlinePromptForDeck = (deck: GroupPresentation) => {
    setDeadlineDate(deck.dueDate || addDaysIso(7));
    setDeadlineTime(deck.dueTime || '08:00');
    setDeadlineModalDeck(deck);
  };

  const handleSaveDeadlineAsReferat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deadlineModalDeck || savingDeadline) return;
    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(deadlineDate)
      ? deadlineDate
      : addDaysIso(7);
    const cleanTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(deadlineTime.trim())
      ? deadlineTime.trim()
      : undefined;

    setSavingDeadline(true);
    try {
      const nowTs = Date.now();
      const existingHw = deadlineModalDeck.linkedHomeworkId
        ? homeworks.find((h) => h.id === deadlineModalDeck.linkedHomeworkId)
        : homeworks.find((h) => h.linkedPresentationId === deadlineModalDeck.id);
      const hwId = existingHw?.id || `hw_ref_${deadlineModalDeck.id}`;

      const updatedDeck: GroupPresentation = {
        ...deadlineModalDeck,
        dueDate: cleanDate,
        dueTime: cleanTime,
        linkedHomeworkId: hwId,
        updatedAt: nowTs,
      };
      await saveGroupPresentation(updatedDeck);
      await onPresentationsChanged();

      const memberList = updatedDeck.members.map((m) => m.name).join(', ');
      const referatItem: HomeworkItem = {
        id: hwId,
        title: `Referat: ${updatedDeck.title}`.slice(0, 200),
        subject: (updatedDeck.subject || 'Gruppenarbeit').slice(0, 120),
        entryType: 'referat',
        dueDate: cleanDate,
        dueTime: cleanTime,
        notes: `PowerPoint (${updatedDeck.slides.length} Folien) · Gruppe: ${memberList}`,
        priority: 'hoch',
        completed: existingHw?.completed ?? false,
        color: '#6366F1',
        linkedPresentationId: updatedDeck.id,
        createdAt: existingHw?.createdAt ?? nowTs,
        updatedAt: nowTs,
      };

      if (onSaveReferatToCalendar) {
        await onSaveReferatToCalendar(referatItem);
      }

      setDeadlineModalDeck(null);
      setActionBanner({
        ok: true,
        text: `Referat-Abgabe (${cleanDate.split('-').reverse().join('.')}${
          cleanTime ? ` · ${cleanTime} Uhr` : ''
        }) im Schulkalender & auf der Watch eingetragen.`,
      });
    } finally {
      setSavingDeadline(false);
    }
  };

  const updateActiveDeck = async (updated: GroupPresentation) => {
    const withTs: GroupPresentation = {
      ...updated,
      updatedAt: Date.now(),
    };
    await saveGroupPresentation(withTs);
    await onPresentationsChanged();
  };

  const handleUpdateSlide = async (
    slideIdx: number,
    patch: Partial<GroupSlide>
  ) => {
    if (!activeDeck) return;
    const nextSlides = activeDeck.slides.map((s, idx) =>
      idx === slideIdx ? { ...s, ...patch } : s
    );
    await updateActiveDeck({
      ...activeDeck,
      slides: nextSlides,
    });
  };

  const handleRenameMember = async (memberIdx: number, newName: string) => {
    if (!activeDeck) return;
    const nextMembers = activeDeck.members.map((m, idx) =>
      idx === memberIdx ? { ...m, name: newName } : m
    );
    await updateActiveDeck({
      ...activeDeck,
      members: nextMembers,
    });
  };

  const handleDeleteDeck = async (id: string) => {
    await deleteGroupPresentation(id);
    await onPresentationsChanged();
    const remaining = presentations.filter((p) => p.id !== id);
    if (remaining.length > 0) {
      setSelectedDeckId(remaining[0].id);
      setActiveSlideIdx(0);
    } else {
      setSelectedDeckId(null);
      setViewMode('create');
    }
  };

  const handleExportPptx = async () => {
    if (!activeDeck || exportBusy) return;
    setExportBusy('pptx');
    setActionBanner(null);
    try {
      await downloadGroupPresentationAsPptx(activeDeck);
      setActionBanner({
        ok: true,
        text: 'PowerPoint (.pptx) mit Farbverteilung & Vortragstexten in den Notizen heruntergeladen.',
      });
    } catch (err) {
      setActionBanner({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : 'PowerPoint-Export fehlgeschlagen.',
      });
    } finally {
      setExportBusy(null);
    }
  };

  const handleExportPdf = async () => {
    if (!activeDeck || exportBusy) return;
    setExportBusy('pdf');
    setActionBanner(null);
    try {
      await exportGroupPresentationAsPdf(activeDeck);
      setActionBanner({
        ok: true,
        text: 'Folien + Beispieltexte zum Vorlesen als PDF heruntergeladen.',
      });
    } catch (err) {
      setActionBanner({
        ok: false,
        text: err instanceof Error ? err.message : 'PDF-Export fehlgeschlagen.',
      });
    } finally {
      setExportBusy(null);
    }
  };

  const handleSendViaGmail = async () => {
    if (!activeDeck || !onSendPresentationByMail || exportBusy) return;
    setExportBusy('mail');
    try {
      const blob = await buildGroupPresentationPptxBlob(activeDeck);
      const dataUrl = await blobToBase64DataUrl(blob);
      const safeName = (activeDeck.title || 'Gruppenarbeit').replace(/[\\/:*?"<>|]+/g, '_');
      const distributionSummary = activeDeck.members
        .map((m, mIdx) => {
          const folien = activeDeck.slides
            .map((s, sIdx) => ({ s, num: sIdx + 2 }))
            .filter(({ s }) => s.speakerIndex % activeDeck.members.length === mIdx)
            .map(({ num, s }) => `Folie ${num} (${s.title})`);
          return `• ${m.name}: ${folien.join(', ') || '—'}`;
        })
        .join('\n');

      onSendPresentationByMail({
        subject: `Gruppenarbeit Präsentation: ${activeDeck.title}`,
        body: `Hallo,\n\nanbei unsere gemeinsam aufgeteilte PowerPoint-Präsentation "${activeDeck.title}" (${activeDeck.members.length} Personen).\n\nVortrags-Aufteilung:\n${distributionSummary}\n\nDie Beispieltexte zum Vorlesen befinden sich jeweils direkt in den PowerPoint-Sprechernotizen.\n\nViele Grüße`,
        attachments: [
          {
            id: `pptx_${activeDeck.id}_${Date.now()}`,
            filename: `${safeName}.pptx`,
            mimeType:
              'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            base64Data: dataUrl,
            sizeBytes: blob.size,
          },
        ],
      });
    } catch (err) {
      setActionBanner({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : 'Präsentation konnte nicht für Gmail vorbereitet werden.',
      });
    } finally {
      setExportBusy(null);
    }
  };

  const visibleSlideEntries = useMemo(() => {
    if (!activeDeck) return [];
    return activeDeck.slides
      .map((slide, index) => ({ slide, index }))
      .filter(({ slide }) =>
        speakerFilterIdx === null
          ? true
          : slide.speakerIndex % Math.max(1, activeDeck.members.length) === speakerFilterIdx
      );
  }, [activeDeck, speakerFilterIdx]);

  const currentSlideEntry =
    visibleSlideEntries.find((e) => e.index === activeSlideIdx) ??
    visibleSlideEntries[0] ??
    null;

  const currentSlide = currentSlideEntry?.slide ?? null;
  const currentAbsoluteIndex = currentSlideEntry?.index ?? 0;
  const currentSpeaker =
    activeDeck && currentSlide
      ? activeDeck.members[
          currentSlide.speakerIndex % Math.max(1, activeDeck.members.length)
        ] || activeDeck.members[0]
      : null;

  // FULLSCREEN PRESENTATION / TELEPROMPTER MODE
  if (fullscreenPresent && activeDeck && currentSlide && currentSpeaker) {
    return (
      <div className="fixed inset-0 z-[70] bg-slate-950 text-white flex flex-col overflow-hidden">
        <div
          className="h-2 w-full shrink-0"
          style={{ backgroundColor: currentSpeaker.color }}
        />
        <div className="px-5 py-3 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className="px-3 py-1 rounded-lg text-xs font-bold text-white shrink-0"
              style={{ backgroundColor: currentSpeaker.color }}
            >
              Vortrag: {currentSpeaker.name}
            </span>
            <span className="text-xs text-slate-400 font-mono-tabular truncate">
              Folie {currentAbsoluteIndex + 1} / {activeDeck.slides.length} ·{' '}
              {activeDeck.title}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setFullscreenPresent(false)}
            className="min-h-[38px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Minimize2 className="w-4 h-4" />
            <span>Beenden</span>
          </button>
        </div>

        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-5 p-5 overflow-y-auto">
          {/* Slide Display */}
          <div className="lg:col-span-7 rounded-2xl bg-white text-slate-900 p-6 sm:p-10 flex flex-col justify-between shadow-2xl relative overflow-hidden">
            <div
              className="absolute top-0 left-0 right-0 h-2"
              style={{ backgroundColor: currentSpeaker.color }}
            />
            <div>
              <div className="flex items-center justify-between gap-3 mb-4">
                <span
                  className="text-xs font-bold uppercase tracking-wide"
                  style={{ color: currentSpeaker.color }}
                >
                  {activeDeck.subject}
                </span>
                <span
                  className="px-3 py-1 rounded-lg text-xs font-bold text-white"
                  style={{ backgroundColor: currentSpeaker.color }}
                >
                  {currentSpeaker.name}
                </span>
              </div>
              <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-slate-900">
                {currentSlide.title}
              </h2>
              {currentSlide.subtitle && (
                <p className="text-sm sm:text-base text-slate-500 mt-2">
                  {currentSlide.subtitle}
                </p>
              )}
              <ul className="mt-6 space-y-3.5 text-base sm:text-xl text-slate-800">
                {currentSlide.bullets.map((b, i) => (
                  <li key={i} className="flex items-start gap-3">
                    <span
                      className="w-2.5 h-2.5 rounded-full mt-2.5 shrink-0"
                      style={{ backgroundColor: currentSpeaker.color }}
                    />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>
            {currentSlide.visualHint && (
              <div className="mt-6 px-3.5 py-2 rounded-xl bg-slate-100 text-xs text-slate-600">
                Visualisierung: {currentSlide.visualHint}
              </div>
            )}
          </div>

          {/* Teleprompter Speech Script */}
          <div className="lg:col-span-5 rounded-2xl bg-slate-900 border border-slate-800 p-6 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                <Volume2 className="w-4 h-4" style={{ color: currentSpeaker.color }} />
                <span>Beispieltext zum Vorlesen ({currentSpeaker.name})</span>
              </div>
              <p className="text-base sm:text-lg leading-relaxed text-slate-100 whitespace-pre-wrap select-text">
                {currentSlide.speechText}
              </p>
            </div>

            <div className="pt-6 flex items-center justify-between gap-3 border-t border-slate-800 mt-6">
              <button
                type="button"
                disabled={currentAbsoluteIndex <= 0}
                onClick={() => setActiveSlideIdx((i) => Math.max(0, i - 1))}
                className="min-h-[44px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Vorherige</span>
              </button>
              <button
                type="button"
                disabled={currentAbsoluteIndex >= activeDeck.slides.length - 1}
                onClick={() =>
                  setActiveSlideIdx((i) =>
                    Math.min(activeDeck.slides.length - 1, i + 1)
                  )
                }
                className="min-h-[44px] px-4 rounded-xl text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                style={{ backgroundColor: currentSpeaker.color }}
              >
                <span>Nächste Folie</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-slate-50/60 dark:bg-slate-950/60 overflow-hidden">
      {/* Top Bar */}
      <div className="px-3 sm:px-5 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setViewMode('create')}
            className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              viewMode === 'create'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Neue Gruppenarbeit</span>
          </button>

          {presentations.length > 0 && (
            <select
              aria-label="Gespeicherte Gruppenpräsentation auswählen"
              value={activeDeck?.id || ''}
              onChange={(e) => {
                setSelectedDeckId(e.target.value);
                setActiveSlideIdx(0);
                setSpeakerFilterIdx(null);
                setViewMode('deck');
              }}
              className="h-[38px] max-w-[230px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100"
            >
              {presentations.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.members.length} Pers.)
                </option>
              ))}
            </select>
          )}
        </div>

        {viewMode === 'deck' && activeDeck && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => openDeadlinePromptForDeck(activeDeck)}
              className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer border ${
                activeDeck.dueDate
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200'
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>
                {activeDeck.dueDate
                  ? `Referat: ${activeDeck.dueDate.split('-').reverse().join('.')}`
                  : 'Abgabetermin setzen'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setFullscreenPresent(true)}
              className="min-h-[38px] px-3 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Vortragen</span>
            </button>
            <button
              type="button"
              disabled={exportBusy !== null}
              onClick={() => void handleExportPptx()}
              className="min-h-[38px] px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {exportBusy === 'pptx' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>PowerPoint (.pptx)</span>
            </button>
            <button
              type="button"
              disabled={exportBusy !== null}
              onClick={() => void handleExportPdf()}
              className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              {exportBusy === 'pdf' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">Skript-PDF</span>
            </button>
            {onSendPresentationByMail && (
              <button
                type="button"
                disabled={exportBusy !== null}
                onClick={() => void handleSendViaGmail()}
                className="min-h-[38px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                {exportBusy === 'mail' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Mail className="w-3.5 h-3.5" />
                )}
                <span className="hidden md:inline">Per Gmail senden</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleDeleteDeck(activeDeck.id)}
              aria-label="Präsentation löschen"
              className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {actionBanner && (
        <div
          className={`px-4 py-2 text-xs flex items-center justify-between gap-2 border-b shrink-0 ${
            actionBanner.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200'
          }`}
        >
          <span className="flex items-center gap-2">
            {actionBanner.ok ? (
              <Check className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{actionBanner.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="underline cursor-pointer"
          >
            OK
          </button>
        </div>
      )}

      {/* VIEW 1: CREATION WIZARD */}
      {viewMode === 'create' || !activeDeck ? (
        <div className="flex-1 overflow-y-auto os-scroll p-4 sm:p-6">
          <form
            onSubmit={handleGeneratePresentation}
            className="max-w-4xl mx-auto space-y-5"
          >
            <div className="coolzz-enter rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
              <div className="relative h-36 sm:h-44 w-full bg-slate-950 overflow-hidden">
                <img
                  src="/src/assets/images/feature_gruppenarbeit_slides_1797374819098.jpg"
                  alt="KI-Gruppenarbeit mit farblich aufgeteilter PowerPoint-Präsentation"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-transparent flex items-end p-5 sm:p-6">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-indigo-500/25 border border-indigo-400/40 text-indigo-300 flex items-center justify-center shrink-0">
                      <Users className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base sm:text-lg font-semibold text-white">
                        Gruppenarbeit · KI-PowerPoint mit Farb-Aufteilung
                      </h2>
                      <p className="text-xs text-slate-300">
                        Thema eingeben oder scannen — die KI teilt alle Folien fair und farbig auf eure Gruppe auf und schreibt fertige Vortragstexte dazu.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-5 sm:p-6 space-y-5">

              {generateError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{generateError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    Themenfeld / Präsentationstitel
                  </label>
                  <input
                    type="text"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder="z. B. Pflege bei Diabetes mellitus, Demenz-Kommunikation, Klimawandel…"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    Fach / Lernfeld (optional)
                  </label>
                  <input
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="z. B. CE 04 · Pflege"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Beschreibung, Unterthemen oder Aufgabenstellung
                </label>
                <textarea
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Beschreibe kurz, welche Aspekte enthalten sein sollen (z. B. Ursachen, Symptome, Pflegemaßnahmen, Fallbeispiel)…"
                  className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm text-slate-900 dark:text-white leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* Scan / Upload / LernOS Material */}
              <div className="space-y-3 pt-1">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Material einscannen, hochladen oder aus $coolZz.HooD übernehmen
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      void handleFilesSelected(e.target.files);
                      e.currentTarget.value = '';
                    }}
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/*,application/pdf,text/plain,.md,.csv"
                    className="hidden"
                    onChange={(e) => {
                      void handleFilesSelected(e.target.files);
                      e.currentTarget.value = '';
                    }}
                  />

                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="min-h-[40px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Blatt / Buch einscannen</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Datei / PDF hochladen</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowMaterialPicker((v) => !v)}
                    className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FolderOpen className="w-4 h-4 text-indigo-600" />
                    <span>Aus $coolZz.HooD wählen</span>
                  </button>
                </div>

                {showMaterialPicker && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3.5 space-y-3">
                    {activeBook && (
                      <label className="flex items-center gap-2 text-xs text-slate-800 dark:text-slate-100 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeActiveBook}
                          onChange={(e) => setIncludeActiveBook(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        <BookOpen className="w-4 h-4 text-sky-600" />
                        <span>
                          Aktives Fachbuch einbeziehen: <strong>{activeBook.title}</strong>{' '}
                          (ab S. {activeBook.lastPage})
                        </span>
                      </label>
                    )}

                    {scannedDocs.length > 0 && (
                      <div>
                        <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1.5 flex items-center gap-1">
                          <ScanLine className="w-3.5 h-3.5" />
                          <span>Gescannte Arbeitsblätter</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {scannedDocs.slice(0, 8).map((doc) => {
                            const active = selectedScanIds.includes(doc.id);
                            return (
                              <button
                                key={doc.id}
                                type="button"
                                onClick={() =>
                                  setSelectedScanIds((prev) =>
                                    active
                                      ? prev.filter((i) => i !== doc.id)
                                      : [...prev, doc.id]
                                  )
                                }
                                className={`px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer ${
                                  active
                                    ? 'bg-indigo-600 border-indigo-600 text-white'
                                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                {doc.title}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {mappen.some((m) => m.notes.length > 0) && (
                      <div>
                        <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1.5 flex items-center gap-1">
                          <FileText className="w-3.5 h-3.5" />
                          <span>Mein Ordner Notizen</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {mappen.flatMap((m) =>
                            m.notes.slice(0, 3).map((note) => {
                              const active = selectedMappeNoteIds.includes(note.id);
                              return (
                                <button
                                  key={note.id}
                                  type="button"
                                  onClick={() =>
                                    setSelectedMappeNoteIds((prev) =>
                                      active
                                        ? prev.filter((i) => i !== note.id)
                                        : [...prev, note.id]
                                    )
                                  }
                                  className={`px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer ${
                                    active
                                      ? 'bg-indigo-600 border-indigo-600 text-white'
                                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                                  }`}
                                >
                                  {m.ce}: {note.title}
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {attachments.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {attachments.map((att) => (
                      <div
                        key={att.id}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs flex items-center gap-2"
                      >
                        <Paperclip className="w-3.5 h-3.5 text-slate-500" />
                        <span className="truncate max-w-[180px] text-slate-800 dark:text-slate-100">
                          {att.name}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((prev) => prev.filter((a) => a.id !== att.id))
                          }
                          aria-label={`${att.name} entfernen`}
                          className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Group Size + Speaker Colors & Names */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      Wie viele Personen sind in eurer Gruppe?
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Jede Person bekommt eine eigene Farbe und gleich viele Folien + Vorlesetext.
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {[2, 3, 4, 5, 6, 7, 8].map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => setMemberCount(cnt)}
                        className={`w-9 h-9 rounded-xl text-xs font-bold font-mono-tabular transition-colors cursor-pointer ${
                          memberCount === cnt
                            ? 'bg-indigo-600 text-white shadow-xs'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {cnt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
                  {Array.from({ length: memberCount }, (_, idx) => {
                    const color =
                      GROUP_MEMBER_COLORS[idx % GROUP_MEMBER_COLORS.length];
                    return (
                      <div
                        key={idx}
                        className="flex items-center gap-2 p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50"
                      >
                        <span
                          className="w-4 h-4 rounded-md shrink-0"
                          style={{ backgroundColor: color }}
                        />
                        <input
                          type="text"
                          value={memberNames[idx] ?? `Person ${idx + 1}`}
                          onChange={(e) => {
                            const val = e.target.value;
                            setMemberNames((prev) =>
                              prev.map((n, i) => (i === idx ? val : n))
                            );
                          }}
                          placeholder={`Person ${idx + 1}`}
                          className="w-full bg-transparent text-xs font-medium text-slate-900 dark:text-white focus:outline-none"
                        />
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-600 dark:text-slate-300">
                    Umfang pro Person:{' '}
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {slidesPerMember} {slidesPerMember === 1 ? 'Folie' : 'Folien'} (gesamt{' '}
                      {memberCount * slidesPerMember} Inhaltsfolien)
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {[1, 2, 3].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setSlidesPerMember(n)}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-medium cursor-pointer ${
                          slidesPerMember === n
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {n}x pro Person
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={generating}
                className="w-full min-h-[48px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors"
              >
                {generating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      KI erstellt PowerPoint für {memberCount} Personen & teilt farbig auf…
                    </span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>
                      PowerPoint für {memberCount} Personen automatisch erstellen
                    </span>
                  </>
                )}
              </button>
              </div>
            </div>
          </form>
        </div>
      ) : (
        /* VIEW 2: COLOR-CODED PRESENTATION STUDIO */
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Speaker Color Legend & Filter Bar */}
          <div className="px-3 sm:px-5 py-2.5 bg-white/90 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto os-scroll shrink-0">
            <button
              type="button"
              onClick={() => {
                setSpeakerFilterIdx(null);
                setActiveSlideIdx(0);
              }}
              className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer border ${
                speakerFilterIdx === null
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
            >
              Alle Folien ({activeDeck.slides.length})
            </button>

            {activeDeck.members.map((member, mIdx) => {
              const count = activeDeck.slides.filter(
                (s) => s.speakerIndex % activeDeck.members.length === mIdx
              ).length;
              const isSelected = speakerFilterIdx === mIdx;
              return (
                <div
                  key={member.id}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs shrink-0 transition-colors ${
                    isSelected
                      ? 'bg-slate-100 dark:bg-slate-800 shadow-xs'
                      : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                  style={{
                    borderColor: isSelected ? member.color : undefined,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSpeakerFilterIdx(isSelected ? null : mIdx);
                      const firstForSpeaker = activeDeck.slides.findIndex(
                        (s) => s.speakerIndex % activeDeck.members.length === mIdx
                      );
                      if (firstForSpeaker >= 0) setActiveSlideIdx(firstForSpeaker);
                    }}
                    className="flex items-center gap-2 cursor-pointer whitespace-nowrap"
                  >
                    <span
                      className="w-3 h-3 rounded-sm shrink-0"
                      style={{ backgroundColor: member.color }}
                    />
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {member.name}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
                      {count}F
                    </span>
                  </button>
                </div>
              );
            })}
          </div>

          {/* Proportional Speaker Distribution Graphic Bar */}
          <div className="px-3 sm:px-5 py-1.5 bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 shrink-0">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
              Aufteilung:
            </span>
            <div className="flex-1 h-2 rounded-full overflow-hidden flex gap-0.5 bg-slate-200 dark:bg-slate-800">
              {activeDeck.members.map((member, mIdx) => {
                const count = activeDeck.slides.filter(
                  (s) => s.speakerIndex % activeDeck.members.length === mIdx
                ).length;
                const pct =
                  activeDeck.slides.length > 0
                    ? (count / activeDeck.slides.length) * 100
                    : 100 / Math.max(1, activeDeck.members.length);
                return (
                  <div
                    key={member.id}
                    title={`${member.name}: ${count} Folien (${Math.round(pct)}%)`}
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${Math.max(4, pct)}%`,
                      backgroundColor: member.color,
                    }}
                  />
                );
              })}
            </div>
          </div>

          {/* Slide Navigator + Active Slide + Speech Script */}
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
            {/* Slide Thumbnails Strip */}
            <div
              className={
                isPhoneLayout
                  ? 'px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto shrink-0 bg-slate-100/70 dark:bg-slate-900/60'
                  : 'lg:w-64 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 p-3 flex lg:flex-col gap-2 overflow-x-auto lg:overflow-y-auto os-scroll shrink-0 bg-slate-100/60 dark:bg-slate-900/50'
              }
            >
              {visibleSlideEntries.map(({ slide, index }) => {
                const sp =
                  activeDeck.members[
                    slide.speakerIndex % Math.max(1, activeDeck.members.length)
                  ] || activeDeck.members[0];
                const isCurrent = index === currentAbsoluteIndex;
                return (
                  <button
                    key={slide.id}
                    type="button"
                    onClick={() => setActiveSlideIdx(index)}
                    className={`text-left rounded-xl border p-2.5 transition-all cursor-pointer shrink-0 ${
                      isPhoneLayout ? 'w-44' : 'w-48 lg:w-full'
                    } ${
                      isCurrent
                        ? 'bg-white dark:bg-slate-800 shadow-sm'
                        : 'bg-white/75 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 hover:bg-white dark:hover:bg-slate-800'
                    }`}
                    style={{
                      borderColor: isCurrent ? sp.color : undefined,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[11px] font-mono-tabular font-semibold text-slate-500 dark:text-slate-400">
                        Folie {index + 1}
                      </span>
                      <span
                        className="px-2 py-0.5 rounded-md text-[10px] font-bold text-white truncate max-w-[110px]"
                        style={{ backgroundColor: sp.color }}
                      >
                        {sp.name}
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {slide.title}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Slide Canvas + Editable Example Speech Text */}
            {currentSlide && currentSpeaker ? (
              <div className="flex-1 min-h-0 overflow-y-auto os-scroll p-4 sm:p-6 space-y-5">
                <div key={currentSlide.id} className="coolzz-enter max-w-4xl mx-auto space-y-5">
                  {/* Visual PowerPoint Slide Card */}
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                    <div
                      className="h-2.5 w-full"
                      style={{ backgroundColor: currentSpeaker.color }}
                    />
                    <div className="p-5 sm:p-7 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          {activeDeck.subject} · Folie {currentAbsoluteIndex + 1} von{' '}
                          {activeDeck.slides.length}
                        </div>

                        <div className="flex items-center gap-2">
                          <span
                            className="w-3 h-3 rounded-sm shrink-0"
                            style={{ backgroundColor: currentSpeaker.color }}
                          />
                          <select
                            aria-label="Sprecher dieser Folie wechseln"
                            value={
                              currentSlide.speakerIndex %
                              Math.max(1, activeDeck.members.length)
                            }
                            onChange={(e) =>
                              void handleUpdateSlide(currentAbsoluteIndex, {
                                speakerIndex: Number(e.target.value),
                              })
                            }
                            className="h-8 px-2.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                            style={{ backgroundColor: currentSpeaker.color }}
                          >
                            {activeDeck.members.map((m, idx) => (
                              <option
                                key={m.id}
                                value={idx}
                                className="bg-white text-slate-900"
                              >
                                Vortrag: {m.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <input
                        type="text"
                        value={currentSlide.title}
                        onChange={(e) =>
                          void handleUpdateSlide(currentAbsoluteIndex, {
                            title: e.target.value,
                          })
                        }
                        className="w-full text-xl sm:text-2xl font-bold text-slate-900 dark:text-white bg-transparent border-b border-transparent hover:border-slate-200 focus:border-indigo-500 focus:outline-none pb-1"
                      />

                      {currentSlide.subtitle !== undefined && (
                        <input
                          type="text"
                          value={currentSlide.subtitle}
                          onChange={(e) =>
                            void handleUpdateSlide(currentAbsoluteIndex, {
                              subtitle: e.target.value,
                            })
                          }
                          placeholder="Untertitel (optional)…"
                          className="w-full text-xs sm:text-sm text-slate-500 dark:text-slate-400 bg-transparent focus:outline-none"
                        />
                      )}

                      <div className="space-y-2.5 pt-2">
                        {currentSlide.bullets.map((bullet, bIdx) => (
                          <div key={bIdx} className="flex items-start gap-2.5">
                            <span
                              className="w-2.5 h-2.5 rounded-full mt-2 shrink-0"
                              style={{ backgroundColor: currentSpeaker.color }}
                            />
                            <input
                              type="text"
                              value={bullet}
                              onChange={(e) => {
                                const nextBullets = currentSlide.bullets.map((b, i) =>
                                  i === bIdx ? e.target.value : b
                                );
                                void handleUpdateSlide(currentAbsoluteIndex, {
                                  bullets: nextBullets,
                                });
                              }}
                              className="flex-1 text-sm text-slate-800 dark:text-slate-100 bg-slate-50/70 dark:bg-slate-800/50 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                          </div>
                        ))}
                      </div>

                      {currentSlide.visualHint && (
                        <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
                          <Presentation className="w-4 h-4 text-slate-400 shrink-0" />
                          <span>Bild-/Grafik-Idee: {currentSlide.visualHint}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Speech Script Card ("Beispieltext zum Vorlesen") */}
                  <div
                    className="rounded-2xl bg-white dark:bg-slate-900 border-2 p-5 shadow-xs space-y-3"
                    style={{ borderColor: currentSpeaker.color }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="px-2.5 py-1 rounded-lg text-xs font-bold text-white"
                          style={{ backgroundColor: currentSpeaker.color }}
                        >
                          {currentSpeaker.name}
                        </span>
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                          <Volume2 className="w-4 h-4" />
                          <span>Beispieltext zum Vorlesen</span>
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(currentSlide.speechText);
                            setCopiedSpeechId(currentSlide.id);
                            window.setTimeout(() => setCopiedSpeechId(null), 1800);
                          } catch {
                            // ignore
                          }
                        }}
                        className="min-h-[34px] px-3 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedSpeechId === currentSlide.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                            <span>Kopiert</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Text kopieren</span>
                          </>
                        )}
                      </button>
                    </div>

                    <textarea
                      rows={4}
                      value={currentSlide.speechText}
                      onChange={(e) =>
                        void handleUpdateSlide(currentAbsoluteIndex, {
                          speechText: e.target.value,
                        })
                      }
                      className="w-full p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm leading-relaxed text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  {/* Quick Team Member Rename Bar */}
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Namen & Farben der Gruppe anpassen (wird direkt in PowerPoint übernommen)
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {activeDeck.members.map((m, idx) => (
                        <div
                          key={m.id}
                          className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50"
                        >
                          <span
                            className="w-3.5 h-3.5 rounded-sm shrink-0"
                            style={{ backgroundColor: m.color }}
                          />
                          <input
                            type="text"
                            value={m.name}
                            onChange={(e) => void handleRenameMember(idx, e.target.value)}
                            className="w-full bg-transparent text-xs font-medium text-slate-900 dark:text-white focus:outline-none"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Deadline / Abgabetermin Prompt Modal -> saves as Referat in Schulkalender */}
      {deadlineModalDeck && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveDeadlineAsReferat}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <Calendar className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    Wann muss die PowerPoint abgegeben werden?
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Wird automatisch als „Referat“ im Schulkalender & auf der Watch eingetragen
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeadlineModalDeck(null)}
                aria-label="Schließen"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="px-3.5 py-2.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/70">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-300">
                  Referat · {deadlineModalDeck.subject || 'Gruppenarbeit'}
                </div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white truncate mt-0.5">
                  {deadlineModalDeck.title}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Schnellwahl
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: 'Morgen', days: 1 },
                    { label: 'In 3 Tagen', days: 3 },
                    { label: 'In 1 Woche', days: 7 },
                    { label: 'In 2 Wochen', days: 14 },
                  ].map((opt) => {
                    const iso = addDaysIso(opt.days);
                    const active = deadlineDate === iso;
                    return (
                      <button
                        key={opt.days}
                        type="button"
                        onClick={() => setDeadlineDate(iso)}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-medium cursor-pointer border transition-colors ${
                          active
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-400'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Abgabe-/Vortragsdatum *
                  </label>
                  <input
                    type="date"
                    required
                    value={deadlineDate}
                    onChange={(e) => setDeadlineDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono-tabular text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Uhrzeit (optional)
                  </label>
                  <div className="relative">
                    <Clock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="time"
                      value={deadlineTime}
                      onChange={(e) => setDeadlineTime(e.target.value)}
                      className="w-full h-10 pl-8 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono-tabular text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDeadlineModalDeck(null)}
                  className="min-h-[40px] px-3.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Später
                </button>
                {onOpenSchulkalender && (
                  <button
                    type="button"
                    onClick={() => {
                      setDeadlineModalDeck(null);
                      onOpenSchulkalender();
                    }}
                    className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                  >
                    Kalender öffnen
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={savingDeadline}
                className="min-h-[40px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {savingDeadline ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>Als Referat eintragen</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
