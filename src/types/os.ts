export type AppId =
  | 'fachbuch'
  | 'collegeblock'
  | 'stundenplan'
  | 'ordner'
  | 'scanner'
  | 'hausaufgaben'
  | 'ki'
  | 'gmail'
  | 'gruppenarbeit'
  | 'schulkalender'
  | 'whatsapp';

export type DeviceMode = 'auto' | 'tablet' | 'smartphone';

export type ThemeMode = 'light' | 'dark';

export interface BookRecord {
  id: string;
  title: string;
  fileName: string;
  pageCount: number;
  renderedPages: number;
  lastPage: number;
  bookmarks: number[];
  uploadedAt: number;
  fileSize: number;
  coverDataUrl?: string;
}

export interface BookPageRecord {
  id: string; // `${bookId}_p_${pageNumber}`
  bookId: string;
  pageNumber: number;
  imageBlob: Blob;
}

export type PaperType = 'liniert' | 'kariert' | 'punktiert' | 'blanko';
export type PaperTone = 'weiss' | 'creme';
export type ToolType = 'pen' | 'highlighter' | 'line' | 'eraser' | 'pan';

export interface StrokePoint {
  x: number; // Logical 0..1200
  y: number; // Logical 0..1600
  p?: number; // Pressure 0..1
}

export interface Stroke {
  id: string;
  tool: 'pen' | 'highlighter' | 'line';
  color: string;
  width: number;
  points: StrokePoint[];
}

export interface Notebook {
  id: string;
  name: string;
  color: string;
  createdAt: number;
  updatedAt: number;
}

export interface NotebookPage {
  id: string;
  notebookId: string;
  pageNumber: number;
  title: string;
  dateLabel: string;
  paperType: PaperType;
  paperTone: PaperTone;
  strokes: Stroke[];
  thumbnailDataUrl?: string;
  updatedAt: number;
}

export type ScheduleDay = 0 | 1 | 2 | 3 | 4; // 0 = Montag .. 4 = Freitag

export interface ScheduleEntry {
  id: string;
  day: ScheduleDay;
  startTime: string; // "HH:MM"
  endTime: string;   // "HH:MM"
  subject: string;
  ce?: string;       // z.B. "CE 01"
  room: string;
  teacher: string;
  color: string;
  note?: string;
}

export interface WorksheetNoteBox {
  id: string;
  x: number; // Normalized 0..1000 of image width
  y: number; // Normalized 0..1000 of image height
  text: string;
  color: string;
  fontSize?: number; // Relative to 1000px base width (e.g. 22)
}

export interface WorksheetExtraPage {
  id: string;
  imageDataUrl: string;
  annotatedImageDataUrl?: string;
  worksheetStrokes?: Stroke[];
  worksheetNotes?: WorksheetNoteBox[];
}

export interface AttachedCollegeblockPage {
  id: string;
  notebookId: string;
  notebookName: string;
  pageId: string;
  pageNumber: number;
  title: string;
  dateLabel: string;
  thumbnailDataUrl?: string;
  attachedAt: number;
}

export interface MappeNote {
  id: string;
  title: string;
  content: string;
  createdAt: number;
  imageDataUrl?: string;
  extraPageImages?: string[];
  attachmentType?: 'note' | 'collegeblock' | 'scan' | 'pdf' | 'doc';
  notebookName?: string;
  pageNumber?: number;
  attachmentName?: string;
  attachmentDataUrl?: string;
  attachedPages?: AttachedCollegeblockPage[];
}

export interface OrdnerMappe {
  id: string;
  ce: string;       // z.B. "CE 01" oder "CE Pflege"
  subject: string;  // z.B. "Mathematik" oder CE-Fachname
  teacher: string;  // z.B. "Hr. Weber"
  color: string;
  notes: MappeNote[];
  createdAt: number;
  updatedAt: number;
}

export type HomeworkPriority = 'normal' | 'hoch';
export type CalendarEntryType = 'hausaufgabe' | 'referat' | 'klausur';

export interface HomeworkItem {
  id: string;
  title: string;
  subject: string;
  ce?: string;
  entryType?: CalendarEntryType;
  dueDate: string; // "YYYY-MM-DD"
  dueTime?: string; // "HH:MM"
  notes?: string;
  priority: HomeworkPriority;
  completed: boolean;
  color?: string;
  linkedDocId?: string;
  linkedPresentationId?: string;
  docFileName?: string;
  docBodyText?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AiTutorMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
}

export interface ScannedDocRecord {
  id: string;
  title: string;
  subject: string;
  content: string;
  googleDocId?: string;
  googleDocUrl?: string;
  imageDataUrl?: string;
  annotatedImageDataUrl?: string;
  worksheetStrokes?: Stroke[];
  worksheetNotes?: WorksheetNoteBox[];
  extraPages?: WorksheetExtraPage[];
  attachedPages?: AttachedCollegeblockPage[];
  attachmentType?: 'scan' | 'pdf' | 'doc';
  attachmentName?: string;
  attachmentDataUrl?: string;
  scanMode?: 'worksheet' | 'homework';
  solutionImageDataUrl?: string;
  docFileName?: string;
  dueDate?: string;
  linkedHomeworkId?: string;
  sourceDevice: 'smartphone' | 'tablet';
  syncStatus: 'local' | 'pending' | 'scanning' | 'synced' | 'docs_linked';
  createdAt: number;
  updatedAt: number;
}

export interface WindowLayoutState {
  openApps: AppId[];
  focusedApp: AppId | null;
  minimizedApps: AppId[];
  splitMode: boolean; // Tablet/Desktop side-by-side: Fachbuch + Collegeblock
}

export type LiveDeviceRole = 'smartphone' | 'tablet' | 'scanner' | 'watch';

export interface LivePairRequest {
  requestId: string;
  channel: string;
  fromDevice: LiveDeviceRole;
  targetDevice: LiveDeviceRole;
  deviceLabel: string;
  status: 'pending' | 'accepted' | 'declined';
  responderDevice?: string;
  createdAt: number;
  updatedAt: number;
}

export type SpickerLayoutStyle = 'kompakt' | 'formeln' | 'stichpunkte' | 'quiz';

export interface SpickerSection {
  heading: string;
  points: string[];
}

export interface SpickerCard {
  id: string;
  title: string;
  subject: string;
  sourceLabel?: string;
  accentColor: string;
  layoutStyle: SpickerLayoutStyle;
  quickFacts: string[];
  sections: SpickerSection[];
  keyFormulaOrMnemonic?: string;
  sentToWatchAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface GroupMember {
  id: string;
  name: string;
  color: string;
}

export interface GroupSlide {
  id: string;
  slideNumber: number;
  title: string;
  subtitle?: string;
  speakerIndex: number;
  bullets: string[];
  speechText: string;
  visualHint?: string;
}

export interface GroupPresentation {
  id: string;
  title: string;
  subject: string;
  topicPrompt: string;
  members: GroupMember[];
  slides: GroupSlide[];
  dueDate?: string; // "YYYY-MM-DD"
  dueTime?: string; // "HH:MM"
  linkedHomeworkId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface GmailAttachmentDraft {
  id: string;
  filename: string;
  mimeType: string;
  base64Data: string;
  sizeBytes: number;
}

export interface GmailComposePrefill {
  to?: string;
  subject?: string;
  body?: string;
  attachments?: GmailAttachmentDraft[];
}

export interface WhatsAppMessage {
  id: string;
  sender: string;
  text: string;
  fromMe: boolean;
  timestamp: number;
  source: 'export_import' | 'android_notification' | 'manual_reply' | 'whatsapp_qr';
  deliveryStatus?: 'sent' | 'opened_in_whatsapp' | 'received';
}

export interface WhatsAppChatThread {
  id: string;
  jid?: string;
  title: string;
  phoneNumber?: string;
  isGroup?: boolean;
  selected: boolean;
  soundMuted: boolean;
  unreadCount: number;
  lastMessageAt: number;
  messages: WhatsAppMessage[];
  createdAt: number;
  updatedAt: number;
}



