import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Eraser,
  Highlighter,
  Loader2,
  Minus,
  PenTool,
  Plus,
  Save,
  Trash2,
  Type as TypeIcon,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { drawNormalizedWorksheetStroke } from '../../lib/worksheetRenderer';
import type { Stroke, StrokePoint, WorksheetNoteBox } from '../../types/os';

type WorksheetTool = 'pen' | 'highlighter' | 'line' | 'text' | 'eraser';

interface WorksheetDirectEditorProps {
  imageDataUrl: string;
  strokes: Stroke[];
  notes: WorksheetNoteBox[];
  pageLabel?: string;
  saving?: boolean;
  onChange: (nextStrokes: Stroke[], nextNotes: WorksheetNoteBox[]) => void;
  onSaveAnnotated: (nextStrokes: Stroke[], nextNotes: WorksheetNoteBox[]) => Promise<void>;
}

const PEN_COLORS = [
  { color: '#0F172A', label: 'Schwarzblau' },
  { color: '#1D4ED8', label: 'Füllerblau' },
  { color: '#DC2626', label: 'Rot' },
  { color: '#059669', label: 'Grün' },
];

const HIGHLIGHTER_COLORS = [
  { color: '#FACC15', label: 'Gelb' },
  { color: '#4ADE80', label: 'Grün' },
  { color: '#F472B6', label: 'Pink' },
];

export const WorksheetDirectEditor: React.FC<WorksheetDirectEditorProps> = ({
  imageDataUrl,
  strokes,
  notes,
  pageLabel,
  saving = false,
  onChange,
  onSaveAnnotated,
}) => {
  const [tool, setTool] = useState<WorksheetTool>('pen');
  const [penColor, setPenColor] = useState<string>('#1D4ED8');
  const [highlighterColor, setHighlighterColor] = useState<string>('#FACC15');
  const [penWidth, setPenWidth] = useState<number>(3.5);
  const [zoom, setZoom] = useState<number>(1);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [aspectRatio, setAspectRatio] = useState<number>(1.414); // default A4
  const [dirty, setDirty] = useState<boolean>(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const isDrawingRef = useRef<boolean>(false);

  const strokesRef = useRef<Stroke[]>(strokes);
  const notesRef = useRef<WorksheetNoteBox[]>(notes);
  strokesRef.current = strokes;
  notesRef.current = notes;

  // Measure image natural aspect ratio for crisp 1:1 canvas overlay
  useEffect(() => {
    let active = true;
    const img = new Image();
    img.onload = () => {
      if (!active) return;
      const w = img.naturalWidth || img.width || 1000;
      const h = img.naturalHeight || img.height || 1414;
      setAspectRatio(h / w);
    };
    img.src = imageDataUrl;
    return () => {
      active = false;
    };
  }, [imageDataUrl]);

  const redrawCanvas = useCallback(
    (previewStroke?: Stroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const w = 1000;
      const h = Math.max(400, Math.round(1000 * aspectRatio));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, w, h);

      const allStrokes = previewStroke
        ? [...strokesRef.current, previewStroke]
        : strokesRef.current;

      for (const s of allStrokes) {
        if (s.tool === 'highlighter') {
          drawNormalizedWorksheetStroke(ctx, s, w, h);
        }
      }
      for (const s of allStrokes) {
        if (s.tool !== 'highlighter') {
          drawNormalizedWorksheetStroke(ctx, s, w, h);
        }
      }
    },
    [aspectRatio]
  );

  useEffect(() => {
    redrawCanvas(activeStrokeRef.current);
  }, [strokes, aspectRatio, redrawCanvas]);

  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): StrokePoint => {
    const stage = stageRef.current;
    if (!stage) return { x: 500, y: 500 };
    const rect = stage.getBoundingClientRect();
    const x = Math.max(0, Math.min(1000, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 1000));
    const y = Math.max(0, Math.min(1000, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 1000));
    return { x, y, p: e.pressure || 0.5 };
  };

  const eraseNearPoint = (pt: StrokePoint) => {
    const threshold = 24;
    const filtered = strokesRef.current.filter(
      (s) =>
        !s.points.some(
          (p) => Math.hypot(p.x - pt.x, (p.y - pt.y) * aspectRatio) <= threshold
        )
    );
    if (filtered.length !== strokesRef.current.length) {
      setDirty(true);
      onChange(filtered, notesRef.current);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const pt = getNormalizedPoint(e);

    if (tool === 'text') {
      e.preventDefault();
      const clampedX = Math.max(20, Math.min(780, pt.x));
      const clampedY = Math.max(15, Math.min(940, pt.y));
      const newBox: WorksheetNoteBox = {
        id: `wbox_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        x: clampedX,
        y: clampedY,
        text: '',
        color: penColor,
        fontSize: 22,
      };
      setDirty(true);
      const nextNotes = [...notesRef.current, newBox];
      onChange(strokesRef.current, nextNotes);
      setSelectedNoteId(newBox.id);
      return;
    }

    setSelectedNoteId(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;

    if (tool === 'eraser') {
      eraseNearPoint(pt);
      return;
    }

    const strokeTool: Stroke['tool'] =
      tool === 'highlighter' ? 'highlighter' : tool === 'line' ? 'line' : 'pen';
    const newStroke: Stroke = {
      id: `ws_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      tool: strokeTool,
      color: tool === 'highlighter' ? highlighterColor : penColor,
      width: tool === 'highlighter' ? 24 : penWidth,
      points: [pt],
    };
    activeStrokeRef.current = newStroke;
    redrawCanvas(newStroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const pt = getNormalizedPoint(e);

    if (tool === 'eraser') {
      eraseNearPoint(pt);
      return;
    }

    const current = activeStrokeRef.current;
    if (!current) return;

    if (current.tool === 'line') {
      current.points = [current.points[0], pt];
    } else {
      const last = current.points[current.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.5) {
        current.points = [...current.points, pt];
      }
    }
    redrawCanvas(current);
  };

  const finishStroke = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    if (finished && finished.points.length > 0) {
      setDirty(true);
      onChange([...strokesRef.current, finished], notesRef.current);
    }
    redrawCanvas(null);
  };

  const handleUndo = () => {
    if (strokes.length > 0) {
      setDirty(true);
      onChange(strokes.slice(0, -1), notes);
    } else if (notes.length > 0) {
      setDirty(true);
      onChange(strokes, notes.slice(0, -1));
    }
  };

  const handleUpdateBox = (id: string, patch: Partial<WorksheetNoteBox>) => {
    setDirty(true);
    onChange(
      strokes,
      notes.map((b) => (b.id === id ? { ...b, ...patch } : b))
    );
  };

  const handleRemoveBox = (id: string) => {
    setDirty(true);
    onChange(
      strokes,
      notes.filter((b) => b.id !== id)
    );
    if (selectedNoteId === id) setSelectedNoteId(null);
  };

  const handleSaveClick = async () => {
    await onSaveAnnotated(strokes, notes);
    setDirty(false);
  };

  const activeColors = tool === 'highlighter' ? HIGHLIGHTER_COLORS : PEN_COLORS;
  const activeColor = tool === 'highlighter' ? highlighterColor : penColor;

  return (
    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 flex flex-col gap-3">
      {/* Compact 1:1 Editing Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'pen', label: 'Stift', icon: <PenTool className="w-3.5 h-3.5" /> },
              { id: 'highlighter', label: 'Marker', icon: <Highlighter className="w-3.5 h-3.5" /> },
              { id: 'line', label: 'Linie', icon: <Minus className="w-3.5 h-3.5" /> },
              { id: 'text', label: 'Textfeld', icon: <TypeIcon className="w-3.5 h-3.5" /> },
              { id: 'eraser', label: 'Radierer', icon: <Eraser className="w-3.5 h-3.5" /> },
            ] as const
          ).map((item) => {
            const active = tool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTool(item.id)}
                className={`min-h-[38px] px-2.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Ink Colors */}
          {tool !== 'eraser' && (
            <div className="flex items-center gap-1 px-1.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-800">
              {activeColors.map((c) => (
                <button
                  key={c.color}
                  type="button"
                  title={c.label}
                  aria-label={c.label}
                  onClick={() =>
                    tool === 'highlighter'
                      ? setHighlighterColor(c.color)
                      : setPenColor(c.color)
                  }
                  className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                    activeColor === c.color
                      ? 'ring-2 ring-sky-500 ring-offset-1 dark:ring-offset-slate-800 scale-110'
                      : 'opacity-80 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: c.color }}
                />
              ))}
            </div>
          )}

          {/* Stroke Width for Pen/Line */}
          {(tool === 'pen' || tool === 'line') && (
            <div className="flex items-center gap-0.5 px-1.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-800">
              {[2.5, 4, 6.5].map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setPenWidth(w)}
                  title={`Strichstärke ${w}`}
                  className={`w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer ${
                    penWidth === w ? 'bg-white dark:bg-slate-700 shadow-xs' : ''
                  }`}
                >
                  <span
                    className="rounded-full bg-slate-800 dark:bg-slate-100"
                    style={{ width: w + 2, height: w + 2 }}
                  />
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            disabled={strokes.length === 0 && notes.length === 0}
            onClick={handleUndo}
            title="Rückgängig"
            className="min-h-[38px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Rückgängig</span>
          </button>

          {/* Zoom Controls */}
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 rounded-xl px-1.5 min-h-[38px]">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
              aria-label="Herauszoomen"
              className="p-1 text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] font-mono-tabular font-semibold text-slate-700 dark:text-slate-200 min-w-[36px] text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.25, Number((z + 0.25).toFixed(2))))}
              aria-label="Hineinzoomen"
              className="p-1 text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveClick()}
            className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50 ${
              dirty
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
            }`}
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : dirty ? (
              <Save className="w-3.5 h-3.5" />
            ) : (
              <Check className="w-3.5 h-3.5" />
            )}
            <span>{saving ? 'Speichert…' : dirty ? '1:1 Sichern & Live' : '1:1 Gesichert'}</span>
          </button>
        </div>
      </div>

      {/* Helper hint line */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <span>
          {pageLabel ? `${pageLabel} · ` : ''}
          {tool === 'text'
            ? 'Tippe auf eine Lücke im Arbeitsblatt, um direkt eine Antwort einzutragen.'
            : tool === 'eraser'
            ? 'Fahre über Striche, um sie zu entfernen.'
            : 'Direkt 1:1 auf das Arbeitsblatt schreiben, markieren oder unterstreichen.'}
        </span>
        {(strokes.length > 0 || notes.length > 0) && (
          <span className="font-mono-tabular">
            {strokes.length} Striche · {notes.length} Textfelder
          </span>
        )}
      </div>

      {/* Scrollable 1:1 Worksheet Stage */}
      <div className="w-full max-h-[680px] overflow-auto os-scroll rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 p-2 sm:p-3">
        <div
          ref={stageRef}
          className="relative mx-auto bg-white shadow-sm rounded-lg overflow-hidden select-none"
          style={{ width: `${Math.round(zoom * 100)}%` }}
        >
          <img
            src={imageDataUrl}
            alt={pageLabel || 'Arbeitsblatt 1:1'}
            referrerPolicy="no-referrer"
            draggable={false}
            className="w-full h-auto block select-none pointer-events-none"
          />

          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishStroke}
            onPointerCancel={finishStroke}
            className={`absolute inset-0 w-full h-full touch-none ${
              tool === 'text'
                ? 'cursor-text'
                : tool === 'eraser'
                ? 'cursor-cell'
                : 'cursor-crosshair'
            }`}
          />

          {/* Interactive 1:1 Text Boxes */}
          {notes.map((box) => {
            const isSelected = selectedNoteId === box.id;
            return (
              <div
                key={box.id}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedNoteId(box.id);
                }}
                className={`absolute z-10 group ${
                  isSelected
                    ? 'ring-2 ring-sky-500 rounded-md bg-white/95 shadow-md'
                    : 'bg-white/80 hover:bg-white/95 rounded'
                }`}
                style={{
                  left: `${box.x / 10}%`,
                  top: `${box.y / 10}%`,
                  maxWidth: `${Math.max(22, 98 - box.x / 10)}%`,
                }}
              >
                <div className="flex items-start gap-1">
                  <textarea
                    value={box.text}
                    autoFocus={isSelected && !box.text}
                    placeholder="Antwort…"
                    rows={Math.max(1, box.text.split('\n').length)}
                    onChange={(e) => handleUpdateBox(box.id, { text: e.target.value })}
                    onFocus={() => setSelectedNoteId(box.id)}
                    className="min-w-[110px] w-full bg-transparent px-1.5 py-0.5 text-xs sm:text-sm font-semibold focus:outline-none resize-none leading-snug"
                    style={{ color: box.color || '#0F172A' }}
                  />
                  {isSelected && (
                    <div className="flex items-center gap-0.5 pr-1 pt-0.5 shrink-0">
                      <button
                        type="button"
                        title="Schrift kleiner"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleUpdateBox(box.id, {
                            fontSize: Math.max(14, (box.fontSize || 22) - 3),
                          });
                        }}
                        className="w-6 h-6 rounded bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="Schrift größer"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleUpdateBox(box.id, {
                            fontSize: Math.min(40, (box.fontSize || 22) + 3),
                          });
                        }}
                        className="w-6 h-6 rounded bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="Textfeld löschen"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveBox(box.id);
                        }}
                        className="w-6 h-6 rounded bg-rose-50 text-rose-600 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
