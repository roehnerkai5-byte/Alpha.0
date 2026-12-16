import type {
  BookPageRecord,
  BookRecord,
  DeviceMode,
  GroupPresentation,
  HomeworkItem,
  HomeworkPriority,
  Notebook,
  NotebookPage,
  OrdnerMappe,
  ScannedDocRecord,
  ScheduleEntry,
  SpickerCard,
  ThemeMode,
  WhatsAppChatThread,
} from '../types/os';

const DB_NAME = 'lernos_persistent_db';
const DB_VERSION = 8;

const STORE_BOOKS = 'books';
const STORE_BOOK_FILES = 'bookFiles';
const STORE_BOOK_PAGES = 'bookPages';
const STORE_BOOK_TEXT_INDEX = 'bookTextIndex';
const STORE_NOTEBOOKS = 'notebooks';
const STORE_NOTEBOOK_PAGES = 'notebookPages';
const STORE_TIMETABLE = 'timetable';
const STORE_MAPPEN = 'ordnerMappen';
const STORE_SCANNED_DOCS = 'scannedDocs';
const STORE_HOMEWORKS = 'homeworks';
const STORE_SPICKER = 'spicker';
const STORE_GRUPPENARBEIT = 'gruppenarbeit';
const STORE_WHATSAPP = 'whatsappChats';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB ist in dieser Ansicht nicht verfügbar.'));
  }
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_BOOKS)) {
        db.createObjectStore(STORE_BOOKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BOOK_FILES)) {
        db.createObjectStore(STORE_BOOK_FILES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BOOK_PAGES)) {
        const pageStore = db.createObjectStore(STORE_BOOK_PAGES, { keyPath: 'id' });
        pageStore.createIndex('bookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BOOK_TEXT_INDEX)) {
        db.createObjectStore(STORE_BOOK_TEXT_INDEX, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_NOTEBOOKS)) {
        db.createObjectStore(STORE_NOTEBOOKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_NOTEBOOK_PAGES)) {
        const npStore = db.createObjectStore(STORE_NOTEBOOK_PAGES, { keyPath: 'id' });
        npStore.createIndex('notebookId', 'notebookId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_TIMETABLE)) {
        db.createObjectStore(STORE_TIMETABLE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MAPPEN)) {
        db.createObjectStore(STORE_MAPPEN, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SCANNED_DOCS)) {
        db.createObjectStore(STORE_SCANNED_DOCS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_HOMEWORKS)) {
        db.createObjectStore(STORE_HOMEWORKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SPICKER)) {
        db.createObjectStore(STORE_SPICKER, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_GRUPPENARBEIT)) {
        db.createObjectStore(STORE_GRUPPENARBEIT, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_WHATSAPP)) {
        db.createObjectStore(STORE_WHATSAPP, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
    request.onblocked = () => {
      dbPromise = null;
      reject(new Error('Lokaler Speicher ist durch ein anderes Tab blockiert.'));
    };
  });
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// ==========================================
// FACHBUCH (PDF Books & Rendered Page Images)
// ==========================================

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function safeStr(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function safeNum(val: unknown, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function safeArr<T>(val: unknown): T[] {
  return Array.isArray(val) ? (val as T[]) : [];
}

function normalizeBookRecord(raw: unknown): BookRecord | null {
  if (!isPlainRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  const pageCount = Math.max(1, safeNum(raw.pageCount, 1));
  const lastPage = Math.min(pageCount, Math.max(1, safeNum(raw.lastPage, 1)));
  return {
    ...(raw as unknown as BookRecord),
    id: raw.id,
    title: safeStr(raw.title, 'Fachbuch'),
    fileName: safeStr(raw.fileName, 'buch.pdf'),
    pageCount,
    lastPage,
    bookmarks: safeArr<number>(raw.bookmarks).filter((n) => typeof n === 'number'),
    uploadedAt: safeNum(raw.uploadedAt, 0),
  };
}

export async function getAllBooks(): Promise<BookRecord[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDB();
  const tx = db.transaction(STORE_BOOKS, 'readonly');
  const raw = await reqToPromise(tx.objectStore(STORE_BOOKS).getAll());
  return safeArr<unknown>(raw)
    .map(normalizeBookRecord)
    .filter((b): b is BookRecord => Boolean(b))
    .sort((a, b) => b.uploadedAt - a.uploadedAt);
}

export async function saveBookRecord(book: BookRecord): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOKS, 'readwrite');
  tx.objectStore(STORE_BOOKS).put(book);
  await txDone(tx);
}

export async function saveBookPdfBinary(bookId: string, buffer: ArrayBuffer): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOK_FILES, 'readwrite');
  tx.objectStore(STORE_BOOK_FILES).put({ id: bookId, buffer });
  await txDone(tx);
}

export async function getBookPdfBinary(bookId: string): Promise<ArrayBuffer | null> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOK_FILES, 'readonly');
  const rec = await reqToPromise<{ id: string; buffer: ArrayBuffer } | undefined>(
    tx.objectStore(STORE_BOOK_FILES).get(bookId)
  );
  return rec ? rec.buffer : null;
}

export async function saveBookPageImage(
  bookId: string,
  pageNumber: number,
  imageBlob: Blob
): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOK_PAGES, 'readwrite');
  const record: BookPageRecord = {
    id: `${bookId}_p_${pageNumber}`,
    bookId,
    pageNumber,
    imageBlob,
  };
  tx.objectStore(STORE_BOOK_PAGES).put(record);
  await txDone(tx);
}

export async function getBookPageImage(
  bookId: string,
  pageNumber: number
): Promise<Blob | null> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOK_PAGES, 'readonly');
  const rec = await reqToPromise<BookPageRecord | undefined>(
    tx.objectStore(STORE_BOOK_PAGES).get(`${bookId}_p_${pageNumber}`)
  );
  return rec ? rec.imageBlob : null;
}

export interface BookTextPage {
  page: number;
  text: string;
}

export async function saveBookTextIndex(
  bookId: string,
  pages: BookTextPage[]
): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOK_TEXT_INDEX, 'readwrite');
  tx.objectStore(STORE_BOOK_TEXT_INDEX).put({ id: bookId, pages, updatedAt: Date.now() });
  await txDone(tx);
}

export async function getBookTextIndex(bookId: string): Promise<BookTextPage[] | null> {
  const db = await openDB();
  const tx = db.transaction(STORE_BOOK_TEXT_INDEX, 'readonly');
  const rec = await reqToPromise<{ id: string; pages: BookTextPage[] } | undefined>(
    tx.objectStore(STORE_BOOK_TEXT_INDEX).get(bookId)
  );
  return rec && Array.isArray(rec.pages) ? rec.pages : null;
}

export async function deleteBook(bookId: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(
    [STORE_BOOKS, STORE_BOOK_FILES, STORE_BOOK_PAGES, STORE_BOOK_TEXT_INDEX],
    'readwrite'
  );
  tx.objectStore(STORE_BOOKS).delete(bookId);
  tx.objectStore(STORE_BOOK_FILES).delete(bookId);
  tx.objectStore(STORE_BOOK_TEXT_INDEX).delete(bookId);

  const pageStore = tx.objectStore(STORE_BOOK_PAGES);
  const idx = pageStore.index('bookId');
  const keys = await reqToPromise(idx.getAllKeys(bookId));
  for (const key of keys) {
    pageStore.delete(key);
  }
  await txDone(tx);
}

// ==========================================
// COLLEGEBLOCK (Notebooks & Lined Pages)
// ==========================================

function normalizeNotebookRecord(raw: unknown): Notebook | null {
  if (!isPlainRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  return {
    ...(raw as unknown as Notebook),
    id: raw.id,
    name: safeStr(raw.name, 'Collegeblock'),
    color: safeStr(raw.color, '#0284C7'),
    createdAt: safeNum(raw.createdAt, 0),
    updatedAt: safeNum(raw.updatedAt, 0),
  };
}

function normalizeNotebookPageRecord(raw: unknown): NotebookPage | null {
  if (!isPlainRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  const pt = raw.paperType;
  const paperType =
    pt === 'kariert' || pt === 'blanko' || pt === 'punktiert' || pt === 'liniert'
      ? pt
      : 'liniert';
  const paperTone = raw.paperTone === 'creme' ? 'creme' : 'weiss';
  return {
    ...(raw as unknown as NotebookPage),
    id: raw.id,
    notebookId: safeStr(raw.notebookId, 'nb_allgemein'),
    pageNumber: Math.max(1, safeNum(raw.pageNumber, 1)),
    title: safeStr(raw.title, 'Mitschrift'),
    dateLabel: safeStr(raw.dateLabel, ''),
    paperType,
    paperTone,
    strokes: safeArr(raw.strokes),
    updatedAt: safeNum(raw.updatedAt, 0),
  };
}

export async function getAllNotebooks(): Promise<Notebook[]> {
  if (typeof indexedDB === 'undefined') {
    return [
      {
        id: 'nb_allgemein',
        name: 'Allgemeiner Collegeblock',
        color: '#0284C7',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ];
  }
  const db = await openDB();
  const tx = db.transaction(STORE_NOTEBOOKS, 'readonly');
  const raw = await reqToPromise(tx.objectStore(STORE_NOTEBOOKS).getAll());
  const list = safeArr<unknown>(raw)
    .map(normalizeNotebookRecord)
    .filter((n): n is Notebook => Boolean(n));
  if (list.length === 0) {
    const starter: Notebook = {
      id: 'nb_allgemein',
      name: 'Allgemeiner Collegeblock',
      color: '#0284C7',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await saveNotebook(starter);
    return [starter];
  }
  return list.sort((a, b) => a.createdAt - b.createdAt);
}

export async function saveNotebook(notebook: Notebook): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_NOTEBOOKS, 'readwrite');
  tx.objectStore(STORE_NOTEBOOKS).put(notebook);
  await txDone(tx);
}

export async function deleteNotebook(notebookId: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction([STORE_NOTEBOOKS, STORE_NOTEBOOK_PAGES], 'readwrite');
  tx.objectStore(STORE_NOTEBOOKS).delete(notebookId);
  const store = tx.objectStore(STORE_NOTEBOOK_PAGES);
  const keys = await reqToPromise(store.index('notebookId').getAllKeys(notebookId));
  for (const key of keys) {
    store.delete(key);
  }
  await txDone(tx);
}

export async function getNotebookPages(notebookId: string): Promise<NotebookPage[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_NOTEBOOK_PAGES, 'readonly');
  const raw = await reqToPromise(
    tx.objectStore(STORE_NOTEBOOK_PAGES).index('notebookId').getAll(notebookId)
  );
  return safeArr<unknown>(raw)
    .map(normalizeNotebookPageRecord)
    .filter((p): p is NotebookPage => Boolean(p))
    .sort((a, b) => a.pageNumber - b.pageNumber);
}

export async function getAllNotebookPages(): Promise<NotebookPage[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDB();
  const tx = db.transaction(STORE_NOTEBOOK_PAGES, 'readonly');
  const raw = await reqToPromise(tx.objectStore(STORE_NOTEBOOK_PAGES).getAll());
  return safeArr<unknown>(raw)
    .map(normalizeNotebookPageRecord)
    .filter((p): p is NotebookPage => Boolean(p))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveNotebookPage(page: NotebookPage): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_NOTEBOOK_PAGES, 'readwrite');
  tx.objectStore(STORE_NOTEBOOK_PAGES).put(page);
  await txDone(tx);
}

export async function deleteNotebookPage(pageId: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_NOTEBOOK_PAGES, 'readwrite');
  tx.objectStore(STORE_NOTEBOOK_PAGES).delete(pageId);
  await txDone(tx);
}

import { DEFAULT_TIMETABLE_PFA_26_27B } from './defaultTimetable';

// ==========================================
// STUNDENPLAN (Timetable)
// ==========================================

const TIMETABLE_INIT_KEY = 'lernos_timetable_initialized_v1';
const TIMETABLE_PFA_SEEDED_KEY = 'lernos_pfa_26_27b_seeded_v1';

export async function loadDefaultPfaTimetable(): Promise<ScheduleEntry[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_TIMETABLE, 'readwrite');
  const store = tx.objectStore(STORE_TIMETABLE);
  store.clear();
  for (const entry of DEFAULT_TIMETABLE_PFA_26_27B) {
    store.put(entry);
  }
  await txDone(tx);
  try {
    localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    localStorage.setItem(TIMETABLE_PFA_SEEDED_KEY, '1');
  } catch {
    // ignore
  }
  return [...DEFAULT_TIMETABLE_PFA_26_27B].sort(
    (a, b) => a.day - b.day || a.startTime.localeCompare(b.startTime)
  );
}

function normalizeScheduleEntry(raw: unknown): ScheduleEntry | null {
  if (!isPlainRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  const rawDay = safeNum(raw.day, 0);
  const day = (rawDay >= 0 && rawDay <= 4 ? Math.floor(rawDay) : 0) as ScheduleEntry['day'];
  return {
    ...(raw as unknown as ScheduleEntry),
    id: raw.id,
    day,
    startTime: safeStr(raw.startTime, '08:00'),
    endTime: safeStr(raw.endTime, '08:45'),
    subject: safeStr(raw.subject, 'Unterricht'),
    teacher: safeStr(raw.teacher, ''),
    color: safeStr(raw.color, '#0284C7'),
  };
}

export async function replaceTimetableEntries(list: ScheduleEntry[]): Promise<void> {
  const sanitized = safeArr<unknown>(list)
    .map(normalizeScheduleEntry)
    .filter((e): e is ScheduleEntry => Boolean(e));
  const db = await openDB();
  const tx = db.transaction(STORE_TIMETABLE, 'readwrite');
  const store = tx.objectStore(STORE_TIMETABLE);
  store.clear();
  for (const entry of sanitized) {
    store.put(entry);
  }
  await txDone(tx);
  try {
    localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    localStorage.setItem(TIMETABLE_PFA_SEEDED_KEY, '1');
  } catch {
    // ignore
  }
}

export async function getTimetable(): Promise<ScheduleEntry[]> {
  if (typeof indexedDB === 'undefined') {
    return [...DEFAULT_TIMETABLE_PFA_26_27B].sort(
      (a, b) => a.day - b.day || a.startTime.localeCompare(b.startTime)
    );
  }
  const db = await openDB();
  const tx = db.transaction(STORE_TIMETABLE, 'readonly');
  const raw = await reqToPromise(tx.objectStore(STORE_TIMETABLE).getAll());
  const entries = safeArr<unknown>(raw)
    .map(normalizeScheduleEntry)
    .filter((e): e is ScheduleEntry => Boolean(e));

  let alreadySeeded = false;
  try {
    alreadySeeded = localStorage.getItem(TIMETABLE_PFA_SEEDED_KEY) === '1';
  } catch {
    alreadySeeded = false;
  }

  if (entries.length === 0 && !alreadySeeded) {
    return loadDefaultPfaTimetable();
  }

  try {
    if (!localStorage.getItem(TIMETABLE_INIT_KEY)) {
      localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    }
  } catch {
    // ignore
  }

  return entries.sort((a, b) => a.day - b.day || a.startTime.localeCompare(b.startTime));
}

export async function saveTimetableEntry(entry: ScheduleEntry): Promise<void> {
  try {
    localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    localStorage.setItem(TIMETABLE_PFA_SEEDED_KEY, '1');
  } catch {
    // ignore
  }
  const db = await openDB();
  const tx = db.transaction(STORE_TIMETABLE, 'readwrite');
  tx.objectStore(STORE_TIMETABLE).put(entry);
  await txDone(tx);
}

export async function deleteTimetableEntry(id: string): Promise<void> {
  try {
    localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    localStorage.setItem(TIMETABLE_PFA_SEEDED_KEY, '1');
  } catch {
    // ignore
  }
  const db = await openDB();
  const tx = db.transaction(STORE_TIMETABLE, 'readwrite');
  tx.objectStore(STORE_TIMETABLE).delete(id);
  await txDone(tx);
}

export async function clearTimetable(): Promise<void> {
  try {
    localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    localStorage.setItem(TIMETABLE_PFA_SEEDED_KEY, '1');
  } catch {
    // ignore
  }
  const db = await openDB();
  const tx = db.transaction(STORE_TIMETABLE, 'readwrite');
  tx.objectStore(STORE_TIMETABLE).clear();
  await txDone(tx);
}

// ==========================================
// MEIN ORDNER (CE-Fächer Mappen)
// ==========================================

function normalizeMappeRecord(raw: unknown): OrdnerMappe | null {
  if (!isPlainRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  return {
    ...(raw as unknown as OrdnerMappe),
    id: raw.id,
    ce: safeStr(raw.ce, 'CE'),
    subject: safeStr(raw.subject, ''),
    teacher: safeStr(raw.teacher, ''),
    color: safeStr(raw.color, '#0284C7'),
    notes: safeArr(raw.notes),
    createdAt: safeNum(raw.createdAt, 0),
    updatedAt: safeNum(raw.updatedAt, 0),
  };
}

export async function getAllMappen(): Promise<OrdnerMappe[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDB();
  const tx = db.transaction(STORE_MAPPEN, 'readonly');
  const raw = await reqToPromise(tx.objectStore(STORE_MAPPEN).getAll());
  return safeArr<unknown>(raw)
    .map(normalizeMappeRecord)
    .filter((m): m is OrdnerMappe => Boolean(m))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveMappe(mappe: OrdnerMappe): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_MAPPEN, 'readwrite');
  tx.objectStore(STORE_MAPPEN).put(mappe);
  await txDone(tx);
}

export async function deleteMappe(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_MAPPEN, 'readwrite');
  tx.objectStore(STORE_MAPPEN).delete(id);
  await txDone(tx);
}

const DISMISSED_SUGGESTIONS_KEY = 'lernos_dismissed_mappe_suggestions_v1';

export function getDismissedMappeSuggestions(): string[] {
  try {
    const raw = localStorage.getItem(DISMISSED_SUGGESTIONS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string')
      : [];
  } catch {
    return [];
  }
}

export function dismissMappeSuggestion(key: string): void {
  const list = getDismissedMappeSuggestions();
  if (!list.includes(key)) {
    try {
      localStorage.setItem(DISMISSED_SUGGESTIONS_KEY, JSON.stringify([...list, key]));
    } catch {
      // ignore
    }
  }
}

// ==========================================
// ARBEITSBLATT SCANNER & DOCS MIRROR
// ==========================================

function normalizeScannedDocRecord(raw: unknown): ScannedDocRecord | null {
  if (!isPlainRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  return {
    ...(raw as unknown as ScannedDocRecord),
    id: raw.id,
    title: safeStr(raw.title, 'Dokument'),
    subject: safeStr(raw.subject, 'Allgemein'),
    content: safeStr(raw.content, ''),
    sourceDevice: raw.sourceDevice === 'tablet' ? 'tablet' : 'smartphone',
    syncStatus:
      raw.syncStatus === 'pending' ||
      raw.syncStatus === 'scanning' ||
      raw.syncStatus === 'synced' ||
      raw.syncStatus === 'docs_linked' ||
      raw.syncStatus === 'local'
        ? raw.syncStatus
        : 'local',
    createdAt: safeNum(raw.createdAt, 0),
    updatedAt: safeNum(raw.updatedAt, 0),
  };
}

export async function getAllScannedDocs(): Promise<ScannedDocRecord[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDB();
  const tx = db.transaction(STORE_SCANNED_DOCS, 'readonly');
  const raw = await reqToPromise(tx.objectStore(STORE_SCANNED_DOCS).getAll());
  return safeArr<unknown>(raw)
    .map(normalizeScannedDocRecord)
    .filter((d): d is ScannedDocRecord => Boolean(d))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveScannedDoc(doc: ScannedDocRecord): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_SCANNED_DOCS, 'readwrite');
  tx.objectStore(STORE_SCANNED_DOCS).put(doc);
  await txDone(tx);
}

export async function deleteScannedDoc(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_SCANNED_DOCS, 'readwrite');
  tx.objectStore(STORE_SCANNED_DOCS).delete(id);
  await txDone(tx);
}

// ==========================================
// HAUSAUFGABEN (Homework Tasks)
// ==========================================

function normalizeHomeworkItem(raw: unknown): HomeworkItem | null {
  if (!isPlainRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  const fallbackDate = new Date().toISOString().slice(0, 10);
  const dueDate =
    typeof raw.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.dueDate)
      ? raw.dueDate
      : fallbackDate;
  const priority: HomeworkPriority = raw.priority === 'hoch' ? 'hoch' : 'normal';
  return {
    ...(raw as unknown as HomeworkItem),
    id: raw.id,
    title: safeStr(raw.title, 'Aufgabe'),
    subject: safeStr(raw.subject, 'Allgemein'),
    dueDate,
    priority,
    completed: Boolean(raw.completed),
    color: safeStr(raw.color, '#0284C7'),
    createdAt: safeNum(raw.createdAt, 0),
    updatedAt: safeNum(raw.updatedAt, 0),
  };
}

export async function getAllHomeworks(): Promise<HomeworkItem[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDB();
  const tx = db.transaction(STORE_HOMEWORKS, 'readonly');
  const raw = await reqToPromise(tx.objectStore(STORE_HOMEWORKS).getAll());
  return safeArr<unknown>(raw)
    .map(normalizeHomeworkItem)
    .filter((h): h is HomeworkItem => Boolean(h))
    .sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      return b.updatedAt - a.updatedAt;
    });
}

export async function saveHomework(item: HomeworkItem): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_HOMEWORKS, 'readwrite');
  tx.objectStore(STORE_HOMEWORKS).put(item);
  await txDone(tx);
}

export async function deleteHomework(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_HOMEWORKS, 'readwrite');
  tx.objectStore(STORE_HOMEWORKS).delete(id);
  await txDone(tx);
}

// ==========================================
// SPICKER (Watch Cheat Sheets)
// ==========================================

function normalizeSpickerCard(raw: unknown): SpickerCard | null {
  if (!isPlainRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  const rawStyle = raw.layoutStyle ?? raw.style;
  const layoutStyle: SpickerCard['layoutStyle'] =
    rawStyle === 'kompakt' ||
    rawStyle === 'formeln' ||
    rawStyle === 'stichpunkte' ||
    rawStyle === 'quiz'
      ? rawStyle
      : 'kompakt';
  return {
    ...(raw as unknown as SpickerCard),
    id: raw.id,
    title: safeStr(raw.title, 'Spicker'),
    subject: safeStr(raw.subject, 'Allgemein'),
    layoutStyle,
    accentColor: safeStr(raw.accentColor, '#0EA5E9'),
    quickFacts: safeArr<string>(raw.quickFacts).filter((x): x is string => typeof x === 'string'),
    sections: safeArr(raw.sections),
    createdAt: safeNum(raw.createdAt, 0),
    updatedAt: safeNum(raw.updatedAt, 0),
  };
}

export async function getAllSpickerCards(): Promise<SpickerCard[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDB();
  const tx = db.transaction(STORE_SPICKER, 'readonly');
  const raw = await reqToPromise(tx.objectStore(STORE_SPICKER).getAll());
  return safeArr<unknown>(raw)
    .map(normalizeSpickerCard)
    .filter((s): s is SpickerCard => Boolean(s))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveSpickerCard(card: SpickerCard): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_SPICKER, 'readwrite');
  tx.objectStore(STORE_SPICKER).put(card);
  await txDone(tx);
}

export async function deleteSpickerCard(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_SPICKER, 'readwrite');
  tx.objectStore(STORE_SPICKER).delete(id);
  await txDone(tx);
}

export async function replaceSpickerCards(cards: SpickerCard[]): Promise<void> {
  const sanitized = safeArr<unknown>(cards)
    .map(normalizeSpickerCard)
    .filter((s): s is SpickerCard => Boolean(s));
  const db = await openDB();
  const tx = db.transaction(STORE_SPICKER, 'readwrite');
  const store = tx.objectStore(STORE_SPICKER);
  store.clear();
  for (const c of sanitized) {
    store.put(c);
  }
  await txDone(tx);
}

// ==========================================
// GRUPPENARBEIT (AI PowerPoint Decks)
// ==========================================

function normalizeGroupPresentation(raw: unknown): GroupPresentation | null {
  if (!isPlainRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  return {
    ...(raw as unknown as GroupPresentation),
    id: raw.id,
    title: safeStr(raw.title, 'Präsentation'),
    subject: safeStr(raw.subject, 'Allgemein'),
    topicPrompt: safeStr(raw.topicPrompt ?? raw.topic, ''),
    members: safeArr(raw.members),
    slides: safeArr(raw.slides),
    createdAt: safeNum(raw.createdAt, 0),
    updatedAt: safeNum(raw.updatedAt, 0),
  };
}

export async function getAllGroupPresentations(): Promise<GroupPresentation[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDB();
  const tx = db.transaction(STORE_GRUPPENARBEIT, 'readonly');
  const raw = await reqToPromise(tx.objectStore(STORE_GRUPPENARBEIT).getAll());
  return safeArr<unknown>(raw)
    .map(normalizeGroupPresentation)
    .filter((gp): gp is GroupPresentation => Boolean(gp))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveGroupPresentation(deck: GroupPresentation): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_GRUPPENARBEIT, 'readwrite');
  tx.objectStore(STORE_GRUPPENARBEIT).put(deck);
  await txDone(tx);
}

export async function deleteGroupPresentation(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_GRUPPENARBEIT, 'readwrite');
  tx.objectStore(STORE_GRUPPENARBEIT).delete(id);
  await txDone(tx);
}

// ==========================================
// WHATSAPP (Ausgewählte Chats, Stumm)
// ==========================================

function normalizeWhatsAppChat(raw: unknown): WhatsAppChatThread | null {
  if (!isPlainRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  return {
    ...(raw as unknown as WhatsAppChatThread),
    id: raw.id,
    title: safeStr(raw.title, 'Chat'),
    selected: Boolean(raw.selected),
    soundMuted: raw.soundMuted !== false,
    messages: safeArr(raw.messages),
    unreadCount: safeNum(raw.unreadCount, 0),
    lastMessageAt: safeNum(raw.lastMessageAt, 0),
    createdAt: safeNum(raw.createdAt, 0),
    updatedAt: safeNum(raw.updatedAt, 0),
  };
}

export async function getAllWhatsAppChats(): Promise<WhatsAppChatThread[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDB();
  const tx = db.transaction(STORE_WHATSAPP, 'readonly');
  const raw = await reqToPromise(tx.objectStore(STORE_WHATSAPP).getAll());
  return safeArr<unknown>(raw)
    .map(normalizeWhatsAppChat)
    .filter((wa): wa is WhatsAppChatThread => Boolean(wa))
    .sort((a, b) => (b.lastMessageAt || b.updatedAt) - (a.lastMessageAt || a.updatedAt));
}

export async function saveWhatsAppChat(chat: WhatsAppChatThread): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_WHATSAPP, 'readwrite');
  tx.objectStore(STORE_WHATSAPP).put(chat);
  await txDone(tx);
}

export async function deleteWhatsAppChat(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_WHATSAPP, 'readwrite');
  tx.objectStore(STORE_WHATSAPP).delete(id);
  await txDone(tx);
}

const WHATSAPP_SILENT_KEY = 'lernos_whatsapp_sounds_disabled_v1';

export function isWhatsAppSoundsDisabled(): boolean {
  try {
    const val = localStorage.getItem(WHATSAPP_SILENT_KEY);
    // Default strictly true: Benachrichtigungstöne deaktiviert
    return val !== '0';
  } catch {
    return true;
  }
}

export function setWhatsAppSoundsDisabled(disabled: boolean): void {
  try {
    localStorage.setItem(WHATSAPP_SILENT_KEY, disabled ? '1' : '0');
  } catch {
    // ignore
  }
}

const SYNC_CHANNEL_KEY = 'lernos_sync_channel_v1';
const SYNC_CHANNEL_CUSTOM_KEY = 'lernos_sync_channel_custom_v1';
export const DEFAULT_PERMANENT_SYNC_CHANNEL = 'PFA-26-27B';

export function getSyncChannelCode(): string {
  try {
    if (typeof window !== 'undefined') {
      const urlParam = new URLSearchParams(window.location.search).get('channel');
      if (urlParam && urlParam.trim()) {
        const cleanParam = urlParam
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9_-]/g, '')
          .slice(0, 32);
        if (cleanParam) {
          return setSyncChannelCode(cleanParam);
        }
      }
    }
    const isCustom = localStorage.getItem(SYNC_CHANNEL_CUSTOM_KEY) === '1';
    const existing = localStorage.getItem(SYNC_CHANNEL_KEY);
    if (isCustom && existing && existing.trim()) {
      return existing.trim().toUpperCase();
    }
    localStorage.setItem(SYNC_CHANNEL_KEY, DEFAULT_PERMANENT_SYNC_CHANNEL);
    return DEFAULT_PERMANENT_SYNC_CHANNEL;
  } catch {
    return DEFAULT_PERMANENT_SYNC_CHANNEL;
  }
}

export function setSyncChannelCode(code: string): string {
  const clean =
    code
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 32) || DEFAULT_PERMANENT_SYNC_CHANNEL;
  try {
    localStorage.setItem(SYNC_CHANNEL_KEY, clean);
    if (clean === DEFAULT_PERMANENT_SYNC_CHANNEL) {
      localStorage.removeItem(SYNC_CHANNEL_CUSTOM_KEY);
    } else {
      localStorage.setItem(SYNC_CHANNEL_CUSTOM_KEY, '1');
    }
  } catch {
    // ignore
  }
  return clean;
}

// ==========================================
// OS PREFERENCES (localStorage)
// ==========================================

const SETTINGS_KEY = 'lernos_settings_v1';

export interface OsSettings {
  theme: ThemeMode;
  deviceMode: DeviceMode;
  activeBookId: string | null;
  activeNotebookId: string | null;
}

export function loadOsSettings(): OsSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isPlainRecord(parsed)) {
        const theme: ThemeMode = parsed.theme === 'dark' ? 'dark' : 'light';
        const deviceMode: DeviceMode =
          parsed.deviceMode === 'tablet' || parsed.deviceMode === 'smartphone'
            ? parsed.deviceMode
            : 'auto';
        return {
          theme,
          deviceMode,
          activeBookId: typeof parsed.activeBookId === 'string' ? parsed.activeBookId : null,
          activeNotebookId:
            typeof parsed.activeNotebookId === 'string' ? parsed.activeNotebookId : null,
        };
      }
    }
  } catch {
    // ignore
  }
  return {
    theme: 'light',
    deviceMode: 'auto',
    activeBookId: null,
    activeNotebookId: null,
  };
}

export function saveOsSettings(partial: Partial<OsSettings>): OsSettings {
  const next = { ...loadOsSettings(), ...partial };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

const CLEAN_ZERO_RESET_KEY = 'lernos_clean_zero_reset_20261214';

export async function resetAllLernOsStorage(): Promise<void> {
  const db = await openDB();
  const allStores = [
    STORE_BOOKS,
    STORE_BOOK_FILES,
    STORE_BOOK_PAGES,
    STORE_BOOK_TEXT_INDEX,
    STORE_NOTEBOOKS,
    STORE_NOTEBOOK_PAGES,
    STORE_TIMETABLE,
    STORE_MAPPEN,
    STORE_SCANNED_DOCS,
    STORE_HOMEWORKS,
    STORE_SPICKER,
    STORE_GRUPPENARBEIT,
    STORE_WHATSAPP,
  ];
  const tx = db.transaction(allStores, 'readwrite');
  for (const storeName of allStores) {
    tx.objectStore(storeName).clear();
  }
  await txDone(tx);

  try {
    localStorage.removeItem(DISMISSED_SUGGESTIONS_KEY);
    localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    localStorage.setItem(TIMETABLE_PFA_SEEDED_KEY, '1');
    localStorage.setItem(CLEAN_ZERO_RESET_KEY, '1');
    saveOsSettings({ activeBookId: null, activeNotebookId: null });
  } catch {
    // ignore
  }
}

export async function ensureCleanZeroStateMigration(): Promise<void> {
  if (typeof indexedDB === 'undefined') {
    return;
  }
  try {
    if (localStorage.getItem(CLEAN_ZERO_RESET_KEY) === '1') {
      return;
    }
  } catch {
    return;
  }
  await resetAllLernOsStorage();
  try {
    localStorage.removeItem(TIMETABLE_PFA_SEEDED_KEY);
  } catch {
    // ignore
  }
}

export interface LernPaketBackup {
  format: 'lernos-backup-v1';
  appVersion: string;
  exportedAt: number;
  syncChannel: string;
  settings: OsSettings;
  timetable: ScheduleEntry[];
  mappen: OrdnerMappe[];
  notebooks: Notebook[];
  notebookPages: NotebookPage[];
  scannedDocs: ScannedDocRecord[];
  homeworks?: HomeworkItem[];
  spickers?: SpickerCard[];
  groupPresentations?: GroupPresentation[];
  whatsappChats?: WhatsAppChatThread[];
}

export async function exportLernPaketBackup(): Promise<LernPaketBackup> {
  const [
    timetable,
    mappen,
    notebooks,
    notebookPages,
    scannedDocs,
    homeworks,
    spickers,
    groupPresentations,
    whatsappChats,
  ] = await Promise.all([
    getTimetable(),
    getAllMappen(),
    getAllNotebooks(),
    getAllNotebookPages(),
    getAllScannedDocs(),
    getAllHomeworks(),
    getAllSpickerCards(),
    getAllGroupPresentations(),
    getAllWhatsAppChats(),
  ]);

  return {
    format: 'lernos-backup-v1',
    appVersion: '2.0.0-alpha',
    exportedAt: Date.now(),
    syncChannel: getSyncChannelCode(),
    settings: loadOsSettings(),
    timetable,
    mappen,
    notebooks,
    notebookPages,
    scannedDocs,
    homeworks,
    spickers,
    groupPresentations,
    whatsappChats,
  };
}

export interface BackupImportSummary {
  timetableCount: number;
  mappenCount: number;
  notebooksCount: number;
  pagesCount: number;
  docsCount: number;
  homeworksCount?: number;
  spickersCount?: number;
  presentationsCount?: number;
  whatsappChatsCount?: number;
}

export async function importLernPaketBackup(rawJson: string): Promise<BackupImportSummary> {
  let parsed: Partial<LernPaketBackup>;
  try {
    parsed = JSON.parse(rawJson) as Partial<LernPaketBackup>;
  } catch {
    throw new Error('Die Backup-Datei enthält kein gültiges JSON (.lernos-backup.json).');
  }
  if (!parsed || parsed.format !== 'lernos-backup-v1') {
    throw new Error('Ungültiges Backup-Format (erwartet .lernos-backup.json).');
  }

  const timetable = (Array.isArray(parsed.timetable) ? parsed.timetable : []).filter(
    (entry) => Boolean(entry && entry.id && entry.subject)
  );
  const mappen = (Array.isArray(parsed.mappen) ? parsed.mappen : []).filter(
    (m) => Boolean(m && m.id && Array.isArray(m.notes))
  );
  const notebooks = (Array.isArray(parsed.notebooks) ? parsed.notebooks : []).filter(
    (nb) => Boolean(nb && nb.id && nb.name)
  );
  const notebookPages = (Array.isArray(parsed.notebookPages) ? parsed.notebookPages : []).filter(
    (p) => Boolean(p && p.id && p.notebookId)
  );
  const scannedDocs = (Array.isArray(parsed.scannedDocs) ? parsed.scannedDocs : []).filter(
    (d) => Boolean(d && d.id && d.title)
  );
  const homeworks = (Array.isArray(parsed.homeworks) ? parsed.homeworks : []).filter(
    (hw) => Boolean(hw && hw.id && hw.title)
  );
  const spickers = (Array.isArray(parsed.spickers) ? parsed.spickers : []).filter(
    (sp) => Boolean(sp && sp.id && sp.title && Array.isArray(sp.sections))
  );
  const groupPresentations = (
    Array.isArray(parsed.groupPresentations) ? parsed.groupPresentations : []
  ).filter((gp) => Boolean(gp && gp.id && gp.title && Array.isArray(gp.slides)));
  const whatsappChats = (
    Array.isArray(parsed.whatsappChats) ? parsed.whatsappChats : []
  ).filter((wa) => Boolean(wa && wa.id && wa.title && Array.isArray(wa.messages)));

  const db = await openDB();
  const tx = db.transaction(
    [
      STORE_TIMETABLE,
      STORE_MAPPEN,
      STORE_NOTEBOOKS,
      STORE_NOTEBOOK_PAGES,
      STORE_SCANNED_DOCS,
      STORE_HOMEWORKS,
      STORE_SPICKER,
      STORE_GRUPPENARBEIT,
      STORE_WHATSAPP,
    ],
    'readwrite'
  );

  if (timetable.length > 0) {
    const ttStore = tx.objectStore(STORE_TIMETABLE);
    ttStore.clear();
    for (const entry of timetable) {
      ttStore.put(entry);
    }
  }

  const mappenStore = tx.objectStore(STORE_MAPPEN);
  for (const m of mappen) {
    mappenStore.put(m);
  }

  const nbStore = tx.objectStore(STORE_NOTEBOOKS);
  for (const nb of notebooks) {
    nbStore.put(nb);
  }

  const npStore = tx.objectStore(STORE_NOTEBOOK_PAGES);
  for (const p of notebookPages) {
    npStore.put(p);
  }

  const docStore = tx.objectStore(STORE_SCANNED_DOCS);
  for (const d of scannedDocs) {
    docStore.put(d);
  }

  const hwStore = tx.objectStore(STORE_HOMEWORKS);
  for (const hw of homeworks) {
    hwStore.put(hw);
  }

  const spickerStore = tx.objectStore(STORE_SPICKER);
  for (const sp of spickers) {
    spickerStore.put(sp);
  }

  const gpStore = tx.objectStore(STORE_GRUPPENARBEIT);
  for (const gp of groupPresentations) {
    gpStore.put(gp);
  }

  const waStore = tx.objectStore(STORE_WHATSAPP);
  for (const wa of whatsappChats) {
    waStore.put(wa);
  }

  await txDone(tx);

  try {
    localStorage.setItem(TIMETABLE_INIT_KEY, '1');
    localStorage.setItem(TIMETABLE_PFA_SEEDED_KEY, '1');
    if (typeof parsed.syncChannel === 'string' && parsed.syncChannel.trim()) {
      setSyncChannelCode(parsed.syncChannel);
    }
    if (parsed.settings && typeof parsed.settings === 'object') {
      saveOsSettings({
        theme: parsed.settings.theme === 'dark' ? 'dark' : 'light',
        deviceMode: parsed.settings.deviceMode || 'auto',
      });
    }
  } catch {
    // ignore localStorage errors
  }

  return {
    timetableCount: timetable.length,
    mappenCount: mappen.length,
    notebooksCount: notebooks.length,
    pagesCount: notebookPages.length,
    docsCount: scannedDocs.length,
    homeworksCount: homeworks.length,
    spickersCount: spickers.length,
    presentationsCount: groupPresentations.length,
    whatsappChatsCount: whatsappChats.length,
  };
}

