import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type {
  HomeworkItem,
  MappeNote,
  OrdnerMappe,
  ScannedDocRecord,
  ScheduleDay,
  ScheduleEntry,
} from '../types/os';
import {
  type CloudUser,
  db,
  handleFirestoreError,
  isFirebaseConfigured,
  OperationType,
} from './firebase';

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_YYYYMMDD_RE = /^\d{4}-\d{2}-\d{2}$/;

export function sanitizeCloudId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  if (VALID_ID_RE.test(cleaned)) return cleaned;
  return `${fallbackPrefix}_${Date.now()}`;
}

function sanitizeTime(raw: string | undefined, fallback: string): string {
  const val = String(raw || '').trim();
  return TIME_HHMM_RE.test(val) ? val : fallback;
}

function sanitizeColor(raw: string | undefined, fallback = '#0284C7'): string {
  const val = String(raw || '').trim();
  return HEX_COLOR_RE.test(val) ? val : fallback;
}

function sanitizeDateYYYYMMDD(raw: string | undefined): string {
  const val = String(raw || '').trim();
  if (DATE_YYYYMMDD_RE.test(val)) return val;
  return new Date().toISOString().slice(0, 10);
}

function toMillis(val: unknown, fallback: number): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof (val as { toMillis?: unknown }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return fallback;
}

function existingTimestampOrServer(data: Record<string, unknown> | undefined) {
  const ts = data?.createdAt;
  if (ts instanceof Timestamp) return ts;
  return serverTimestamp();
}

export async function upsertUserProfile(user: CloudUser): Promise<void> {
  if (!isFirebaseConfigured() || !user.uid || !user.email || !user.emailVerified) return;

  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  const email = user.email.trim().slice(0, 254);
  const displayName = (user.displayName || email.split('@')[0] || '$coolZz.HooD')
    .trim()
    .slice(0, 120);

  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  try {
    if (existingSnap.exists()) {
      await updateDoc(userRef, {
        email,
        displayName,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(userRef, {
        uid: user.uid,
        email,
        displayName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }
}

// ==========================================
// SCHEDULE ENTRIES CLOUD SYNC (FIRESTORE)
// ==========================================

export async function syncScheduleToCloud(
  uid: string,
  entries: ScheduleEntry[]
): Promise<void> {
  if (!isFirebaseConfigured() || !uid) return;
  const basePath = `users/${uid}/scheduleEntries`;
  const colRef = collection(db, 'users', uid, 'scheduleEntries');

  let existingDocs;
  try {
    const q = query(colRef, where('ownerId', '==', uid), limit(100));
    existingDocs = await getDocs(q);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, basePath);
  }

  const existingMap = new Map<string, Record<string, unknown>>();
  for (const snap of existingDocs.docs) {
    existingMap.set(snap.id, snap.data() as Record<string, unknown>);
  }

  const targetIds = new Set<string>();

  for (const entry of entries.slice(0, 100)) {
    const id = sanitizeCloudId(entry.id, 'tt');
    targetIds.add(id);
    const entryPath = `${basePath}/${id}`;
    const entryRef = doc(db, 'users', uid, 'scheduleEntries', id);
    const prev = existingMap.get(id);

    const dayVal = Number.isFinite(entry.day)
      ? Math.min(4, Math.max(0, Math.round(entry.day)))
      : 0;

    try {
      if (prev) {
        await updateDoc(entryRef, {
          day: dayVal,
          startTime: sanitizeTime(entry.startTime, '08:00'),
          endTime: sanitizeTime(entry.endTime, '09:30'),
          subject: (entry.subject.trim() || 'Unterricht').slice(0, 120),
          ce: (entry.ce || '').trim().slice(0, 60),
          room: (entry.room || '').trim().slice(0, 60),
          teacher: (entry.teacher || '').trim().slice(0, 100),
          color: sanitizeColor(entry.color, '#0284C7'),
          note: (entry.note || '').trim().slice(0, 300),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(entryRef, {
          id,
          ownerId: uid,
          day: dayVal,
          startTime: sanitizeTime(entry.startTime, '08:00'),
          endTime: sanitizeTime(entry.endTime, '09:30'),
          subject: (entry.subject.trim() || 'Unterricht').slice(0, 120),
          ce: (entry.ce || '').trim().slice(0, 60),
          room: (entry.room || '').trim().slice(0, 60),
          teacher: (entry.teacher || '').trim().slice(0, 100),
          color: sanitizeColor(entry.color, '#0284C7'),
          note: (entry.note || '').trim().slice(0, 300),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, entryPath);
    }
  }

  for (const existingId of existingMap.keys()) {
    if (!targetIds.has(existingId)) {
      const delPath = `${basePath}/${existingId}`;
      try {
        await deleteDoc(doc(db, 'users', uid, 'scheduleEntries', existingId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, delPath);
      }
    }
  }
}

export function subscribeCloudSchedule(
  uid: string,
  onData: (entries: ScheduleEntry[]) => void
): () => void {
  if (!isFirebaseConfigured() || !uid) return () => {};
  const path = `users/${uid}/scheduleEntries`;
  const q = query(
    collection(db, 'users', uid, 'scheduleEntries'),
    where('ownerId', '==', uid),
    limit(100)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: ScheduleEntry[] = snapshot.docs.map((snap) => {
        const r = snap.data() as Record<string, unknown>;
        return {
          id: String(r.id || snap.id),
          day: Math.min(4, Math.max(0, Number(r.day) || 0)) as ScheduleDay,
          startTime: String(r.startTime || '08:00'),
          endTime: String(r.endTime || '09:30'),
          subject: String(r.subject || ''),
          ce: r.ce ? String(r.ce) : undefined,
          room: String(r.room || ''),
          teacher: String(r.teacher || ''),
          color: String(r.color || '#0284C7'),
          note: r.note ? String(r.note) : undefined,
        };
      });
      onData(items.sort((a, b) => a.day - b.day || a.startTime.localeCompare(b.startTime)));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

// ==========================================
// SCANNED DOCS CLOUD SYNC (FIRESTORE)
// ==========================================

export async function upsertScannedDocToCloud(
  uid: string,
  docRecord: ScannedDocRecord
): Promise<void> {
  if (!isFirebaseConfigured() || !uid) return;
  const id = sanitizeCloudId(docRecord.id, 'scan');
  const path = `users/${uid}/scannedDocs/${id}`;
  const docRef = doc(db, 'users', uid, 'scannedDocs', id);

  let existingSnap;
  try {
    existingSnap = await getDoc(docRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  const syncStatus: ScannedDocRecord['syncStatus'] =
    docRecord.syncStatus === 'local' ||
    docRecord.syncStatus === 'pending' ||
    docRecord.syncStatus === 'scanning' ||
    docRecord.syncStatus === 'synced' ||
    docRecord.syncStatus === 'docs_linked'
      ? docRecord.syncStatus
      : 'synced';

  const baseFields: Record<string, unknown> = {
    id,
    ownerId: uid,
    title: (docRecord.title.trim() || 'Arbeitsblatt').slice(0, 200),
    subject: (docRecord.subject || 'Allgemein').trim().slice(0, 120),
    content: (docRecord.content || '').slice(0, 100000),
    sourceDevice: docRecord.sourceDevice === 'tablet' ? 'tablet' : 'smartphone',
    syncStatus,
    updatedAt: serverTimestamp(),
  };

  if (docRecord.googleDocId && docRecord.googleDocId.trim()) {
    baseFields.googleDocId = docRecord.googleDocId.trim().slice(0, 160);
  }
  if (docRecord.googleDocUrl && docRecord.googleDocUrl.trim()) {
    baseFields.googleDocUrl = docRecord.googleDocUrl.trim().slice(0, 500);
  }
  if (docRecord.scanMode === 'worksheet' || docRecord.scanMode === 'homework') {
    baseFields.scanMode = docRecord.scanMode;
  }
  if (docRecord.docFileName && docRecord.docFileName.trim()) {
    baseFields.docFileName = docRecord.docFileName.trim().slice(0, 200);
  }
  if (docRecord.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(docRecord.dueDate.trim())) {
    baseFields.dueDate = docRecord.dueDate.trim();
  }
  if (docRecord.linkedHomeworkId && docRecord.linkedHomeworkId.trim()) {
    baseFields.linkedHomeworkId = sanitizeCloudId(docRecord.linkedHomeworkId, 'hw');
  }

  try {
    if (existingSnap.exists()) {
      const prevData = existingSnap.data() as Record<string, unknown>;
      await setDoc(docRef, {
        ...baseFields,
        createdAt: existingTimestampOrServer(prevData),
      });
    } else {
      await setDoc(docRef, {
        ...baseFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteScannedDocInCloud(uid: string, docIdRaw: string): Promise<void> {
  if (!isFirebaseConfigured() || !uid) return;
  const id = sanitizeCloudId(docIdRaw, 'scan');
  const path = `users/${uid}/scannedDocs/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'scannedDocs', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeCloudScannedDocs(
  uid: string,
  onData: (docs: ScannedDocRecord[]) => void
): () => void {
  if (!isFirebaseConfigured() || !uid) return () => {};
  const path = `users/${uid}/scannedDocs`;
  const q = query(
    collection(db, 'users', uid, 'scannedDocs'),
    where('ownerId', '==', uid),
    limit(100)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const nowFallback = Date.now();
      const items: ScannedDocRecord[] = snapshot.docs.map((snap) => {
        const r = snap.data() as Record<string, unknown>;
        return {
          id: String(r.id || snap.id),
          title: String(r.title || 'Arbeitsblatt'),
          subject: String(r.subject || 'Allgemein'),
          content: String(r.content || ''),
          googleDocId: r.googleDocId ? String(r.googleDocId) : undefined,
          googleDocUrl: r.googleDocUrl ? String(r.googleDocUrl) : undefined,
          scanMode:
            r.scanMode === 'homework' || r.scanMode === 'worksheet' ? r.scanMode : undefined,
          docFileName: r.docFileName ? String(r.docFileName) : undefined,
          dueDate: r.dueDate ? String(r.dueDate) : undefined,
          linkedHomeworkId: r.linkedHomeworkId ? String(r.linkedHomeworkId) : undefined,
          sourceDevice: r.sourceDevice === 'tablet' ? 'tablet' : 'smartphone',
          syncStatus: (r.syncStatus as ScannedDocRecord['syncStatus']) || 'synced',
          createdAt: toMillis(r.createdAt, nowFallback),
          updatedAt: toMillis(r.updatedAt, nowFallback),
        };
      });
      items.sort((a, b) => b.updatedAt - a.updatedAt);
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

// ==========================================
// MEIN ORDNER MAPPEN & NOTES CLOUD SYNC (FIRESTORE)
// ==========================================

export async function upsertMappeToCloud(uid: string, mappe: OrdnerMappe): Promise<void> {
  if (!isFirebaseConfigured() || !uid) return;

  const mappeId = sanitizeCloudId(mappe.id, 'mappe');
  const mappePath = `users/${uid}/mappen/${mappeId}`;
  const mappeRef = doc(db, 'users', uid, 'mappen', mappeId);

  let existingMappeSnap;
  try {
    existingMappeSnap = await getDoc(mappeRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, mappePath);
  }

  // Master Gate: parent Mappe MUST exist before child notes are written
  try {
    const mappeFields = {
      ce: (mappe.ce.trim() || 'CE').slice(0, 80),
      subject: (mappe.subject || mappe.ce).trim().slice(0, 120),
      teacher: (mappe.teacher || '').trim().slice(0, 100),
      color: sanitizeColor(mappe.color, '#0284C7'),
      updatedAt: serverTimestamp(),
    };
    if (existingMappeSnap.exists()) {
      await updateDoc(mappeRef, mappeFields);
    } else {
      await setDoc(mappeRef, {
        id: mappeId,
        ownerId: uid,
        ...mappeFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, mappePath);
  }

  const notesPath = `${mappePath}/notes`;
  const notesColRef = collection(db, 'users', uid, 'mappen', mappeId, 'notes');

  let existingNotesSnap;
  try {
    existingNotesSnap = await getDocs(
      query(notesColRef, where('ownerId', '==', uid), limit(100))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, notesPath);
  }

  const existingNotesMap = new Map<string, Record<string, unknown>>();
  for (const snap of existingNotesSnap.docs) {
    existingNotesMap.set(snap.id, snap.data() as Record<string, unknown>);
  }

  const targetNoteIds = new Set<string>();
  for (const n of mappe.notes.slice(0, 100)) {
    const noteId = sanitizeCloudId(n.id, 'note');
    targetNoteIds.add(noteId);
    const notePath = `${notesPath}/${noteId}`;
    const noteRef = doc(db, 'users', uid, 'mappen', mappeId, 'notes', noteId);
    const prev = existingNotesMap.get(noteId);

    const notePayload: Record<string, unknown> = {
      id: noteId,
      ownerId: uid,
      mappeId,
      title: (n.title.trim() || 'Notiz').slice(0, 200),
      content: (n.content || '').slice(0, 20000),
      updatedAt: serverTimestamp(),
      createdAt: prev ? existingTimestampOrServer(prev) : serverTimestamp(),
    };

    if (
      n.attachmentType === 'collegeblock' ||
      n.attachmentType === 'scan' ||
      n.attachmentType === 'pdf' ||
      n.attachmentType === 'doc' ||
      n.attachmentType === 'note'
    ) {
      notePayload.attachmentType = n.attachmentType;
    }
    if (n.notebookName && n.notebookName.trim()) {
      notePayload.notebookName = n.notebookName.trim().slice(0, 120);
    }
    if (typeof n.pageNumber === 'number' && Number.isFinite(n.pageNumber)) {
      const clamped = Math.min(9999, Math.max(1, Math.round(n.pageNumber)));
      notePayload.pageNumber = clamped;
    }
    if (n.attachmentName && n.attachmentName.trim()) {
      notePayload.attachmentName = n.attachmentName.trim().slice(0, 200);
    }

    try {
      await setDoc(noteRef, notePayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, notePath);
    }
  }

  for (const oldNoteId of existingNotesMap.keys()) {
    if (!targetNoteIds.has(oldNoteId)) {
      const delPath = `${notesPath}/${oldNoteId}`;
      try {
        await deleteDoc(doc(db, 'users', uid, 'mappen', mappeId, 'notes', oldNoteId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, delPath);
      }
    }
  }
}

export async function deleteMappeInCloud(uid: string, mappeIdRaw: string): Promise<void> {
  if (!isFirebaseConfigured() || !uid) return;
  const mappeId = sanitizeCloudId(mappeIdRaw, 'mappe');
  const mappePath = `users/${uid}/mappen/${mappeId}`;
  const notesPath = `${mappePath}/notes`;

  try {
    const notesSnap = await getDocs(
      query(
        collection(db, 'users', uid, 'mappen', mappeId, 'notes'),
        where('ownerId', '==', uid),
        limit(100)
      )
    );
    for (const nSnap of notesSnap.docs) {
      await deleteDoc(doc(db, 'users', uid, 'mappen', mappeId, 'notes', nSnap.id));
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, notesPath);
  }

  try {
    await deleteDoc(doc(db, 'users', uid, 'mappen', mappeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, mappePath);
  }
}

export function subscribeCloudMappen(
  uid: string,
  onData: (mappen: OrdnerMappe[]) => void
): () => void {
  if (!isFirebaseConfigured() || !uid) return () => {};

  const mappenPath = `users/${uid}/mappen`;
  const qMappen = query(
    collection(db, 'users', uid, 'mappen'),
    where('ownerId', '==', uid),
    limit(100)
  );

  let active = true;
  const mappeBaseMap = new Map<string, Omit<OrdnerMappe, 'notes'>>();
  const notesByMappe = new Map<string, MappeNote[]>();
  const noteUnsubs = new Map<string, () => void>();

  const emit = () => {
    if (!active) return;
    const list: OrdnerMappe[] = Array.from(mappeBaseMap.values())
      .map((base) => ({
        ...base,
        notes: notesByMappe.get(base.id) ?? [],
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    onData(list);
  };

  const unsubMappen = onSnapshot(
    qMappen,
    (snapshot) => {
      const nowFallback = Date.now();
      const nextIds = new Set<string>();
      mappeBaseMap.clear();

      for (const snap of snapshot.docs) {
        const r = snap.data() as Record<string, unknown>;
        const id = String(r.id || snap.id);
        nextIds.add(id);
        mappeBaseMap.set(id, {
          id,
          ce: String(r.ce || 'CE'),
          subject: String(r.subject || ''),
          teacher: String(r.teacher || ''),
          color: String(r.color || '#0284C7'),
          createdAt: toMillis(r.createdAt, nowFallback),
          updatedAt: toMillis(r.updatedAt, nowFallback),
        });

        if (!noteUnsubs.has(id)) {
          const notesPath = `${mappenPath}/${id}/notes`;
          const qNotes = query(
            collection(db, 'users', uid, 'mappen', id, 'notes'),
            where('ownerId', '==', uid),
            limit(100)
          );
          const unsubNotes = onSnapshot(
            qNotes,
            (notesSnap) => {
              const noteFallback = Date.now();
              const parsed: MappeNote[] = notesSnap.docs
                .map((nSnap): MappeNote => {
                  const nr = nSnap.data() as Record<string, unknown>;
                  const attType = nr.attachmentType;
                  const attachmentType: MappeNote['attachmentType'] =
                    attType === 'collegeblock' ||
                    attType === 'scan' ||
                    attType === 'pdf' ||
                    attType === 'doc' ||
                    attType === 'note'
                      ? attType
                      : undefined;
                  return {
                    id: String(nr.id || nSnap.id),
                    title: String(nr.title || 'Notiz'),
                    content: String(nr.content || ''),
                    attachmentType,
                    notebookName: nr.notebookName ? String(nr.notebookName) : undefined,
                    pageNumber:
                      typeof nr.pageNumber === 'number' && Number.isFinite(nr.pageNumber)
                        ? nr.pageNumber
                        : undefined,
                    attachmentName: nr.attachmentName ? String(nr.attachmentName) : undefined,
                    createdAt: toMillis(nr.createdAt, noteFallback),
                  };
                })
                .sort((a, b) => b.createdAt - a.createdAt);
              notesByMappe.set(id, parsed);
              emit();
            },
            (err) => {
              handleFirestoreError(err, OperationType.LIST, notesPath);
            }
          );
          noteUnsubs.set(id, unsubNotes);
        }
      }

      for (const [oldId, unsub] of noteUnsubs.entries()) {
        if (!nextIds.has(oldId)) {
          unsub();
          noteUnsubs.delete(oldId);
          notesByMappe.delete(oldId);
        }
      }

      emit();
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, mappenPath);
    }
  );

  return () => {
    active = false;
    unsubMappen();
    for (const unsub of noteUnsubs.values()) {
      unsub();
    }
    noteUnsubs.clear();
  };
}

// ==========================================
// HAUSAUFGABEN CLOUD SYNC (FIRESTORE)
// ==========================================

export async function upsertHomeworkToCloud(uid: string, hw: HomeworkItem): Promise<void> {
  if (!isFirebaseConfigured() || !uid) return;
  const id = sanitizeCloudId(hw.id, 'hw');
  const path = `users/${uid}/homeworks/${id}`;
  const hwRef = doc(db, 'users', uid, 'homeworks', id);

  let existingSnap;
  try {
    existingSnap = await getDoc(hwRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  const payload: Record<string, unknown> = {
    id,
    ownerId: uid,
    title: (hw.title.trim() || 'Hausaufgabe').slice(0, 200),
    subject: (hw.subject || 'Allgemein').trim().slice(0, 120),
    dueDate: sanitizeDateYYYYMMDD(hw.dueDate),
    priority: hw.priority === 'hoch' ? 'hoch' : 'normal',
    completed: Boolean(hw.completed),
    updatedAt: serverTimestamp(),
  };

  if (hw.ce && hw.ce.trim()) {
    payload.ce = hw.ce.trim().slice(0, 60);
  }
  if (
    hw.entryType === 'hausaufgabe' ||
    hw.entryType === 'referat' ||
    hw.entryType === 'klausur'
  ) {
    payload.entryType = hw.entryType;
  }
  if (hw.dueTime && hw.dueTime.trim()) {
    payload.dueTime = hw.dueTime.trim().slice(0, 5);
  }
  if (hw.notes && hw.notes.trim()) {
    payload.notes = hw.notes.trim().slice(0, 2000);
  }
  if (hw.color && HEX_COLOR_RE.test(hw.color.trim())) {
    payload.color = hw.color.trim();
  }
  if (hw.linkedDocId && hw.linkedDocId.trim()) {
    payload.linkedDocId = sanitizeCloudId(hw.linkedDocId, 'scan');
  }
  if (hw.linkedPresentationId && hw.linkedPresentationId.trim()) {
    payload.linkedPresentationId = sanitizeCloudId(hw.linkedPresentationId, 'grp');
  }
  if (hw.docFileName && hw.docFileName.trim()) {
    payload.docFileName = hw.docFileName.trim().slice(0, 200);
  }
  if (hw.docBodyText && hw.docBodyText.trim()) {
    payload.docBodyText = hw.docBodyText.trim().slice(0, 16000);
  }

  try {
    if (existingSnap.exists()) {
      await setDoc(hwRef, {
        ...payload,
        createdAt: existingTimestampOrServer(existingSnap.data() as Record<string, unknown>),
      });
    } else {
      await setDoc(hwRef, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteHomeworkInCloud(uid: string, hwIdRaw: string): Promise<void> {
  if (!isFirebaseConfigured() || !uid) return;
  const id = sanitizeCloudId(hwIdRaw, 'hw');
  const path = `users/${uid}/homeworks/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'homeworks', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeCloudHomeworks(
  uid: string,
  onData: (homeworks: HomeworkItem[]) => void
): () => void {
  if (!isFirebaseConfigured() || !uid) return () => {};
  const path = `users/${uid}/homeworks`;
  const q = query(
    collection(db, 'users', uid, 'homeworks'),
    where('ownerId', '==', uid),
    limit(150)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const nowFallback = Date.now();
      const items: HomeworkItem[] = snapshot.docs.map((snap) => {
        const r = snap.data() as Record<string, unknown>;
        return {
          id: String(r.id || snap.id),
          title: String(r.title || 'Hausaufgabe'),
          subject: String(r.subject || 'Allgemein'),
          ce: r.ce ? String(r.ce) : undefined,
          entryType:
            r.entryType === 'referat' || r.entryType === 'klausur' || r.entryType === 'hausaufgabe'
              ? r.entryType
              : 'hausaufgabe',
          dueDate: String(r.dueDate || new Date().toISOString().slice(0, 10)),
          dueTime: r.dueTime ? String(r.dueTime) : undefined,
          notes: r.notes ? String(r.notes) : undefined,
          priority: r.priority === 'hoch' ? 'hoch' : 'normal',
          completed: Boolean(r.completed),
          color: r.color ? String(r.color) : undefined,
          linkedDocId: r.linkedDocId ? String(r.linkedDocId) : undefined,
          linkedPresentationId: r.linkedPresentationId
            ? String(r.linkedPresentationId)
            : undefined,
          docFileName: r.docFileName ? String(r.docFileName) : undefined,
          docBodyText: r.docBodyText ? String(r.docBodyText) : undefined,
          createdAt: toMillis(r.createdAt, nowFallback),
          updatedAt: toMillis(r.updatedAt, nowFallback),
        };
      });

      onData(
        items.sort((a, b) => {
          if (a.completed !== b.completed) return a.completed ? 1 : -1;
          if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
          return b.updatedAt - a.updatedAt;
        })
      );
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}
