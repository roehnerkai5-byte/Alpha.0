import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  type BookTextPage,
  getBookPageImage,
  getBookPdfBinary,
  getBookTextIndex,
  saveBookPageImage,
  saveBookTextIndex,
} from './storage';

const WORKER_POLYFILL_PREAMBLE = `(function(){try{if(typeof Map!=='undefined'){if(!Map.prototype.getOrInsert){Map.prototype.getOrInsert=function(k,d){if(this.has(k))return this.get(k);this.set(k,d);return d;};}if(!Map.prototype.getOrInsertComputed){Map.prototype.getOrInsertComputed=function(k,f){if(this.has(k))return this.get(k);var v=f(k);this.set(k,v);return v;};}}if(typeof URL!=='undefined'&&!URL.parse){URL.parse=function(u,b){try{return b!==undefined?new URL(u,b):new URL(u);}catch(e){return null;}};}if(typeof Promise!=='undefined'&&!Promise.withResolvers){Promise.withResolvers=function(){var res,rej;var p=new Promise(function(a,b){res=a;rej=b;});return{promise:p,resolve:res,reject:rej};};}if(typeof Uint8Array!=='undefined'&&!Uint8Array.fromBase64){Uint8Array.fromBase64=function(s){var c=String(s).replace(/\\s/g,'').replace(/-/g,'+').replace(/_/g,'/');while(c.length%4!==0)c+='=';var b=atob(c),a=new Uint8Array(b.length);for(var i=0;i<b.length;i++)a[i]=b.charCodeAt(i);return a;};}}catch(e){}})();\n`;

let pdfJsPromise: Promise<typeof import('pdfjs-dist')> | null = null;

async function getPdfJs(): Promise<typeof import('pdfjs-dist')> {
  if (!pdfJsPromise) {
    pdfJsPromise = (async () => {
      const [pdfjsLib, workerMod] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ]);
      const workerUrl = workerMod.default;
      try {
        const res = await fetch(workerUrl);
        if (res.ok) {
          const workerCode = await res.text();
          const blob = new Blob([WORKER_POLYFILL_PREAMBLE, workerCode], {
            type: 'application/javascript',
          });
          pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(blob);
        } else {
          pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
        }
      } catch {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
      }
      return pdfjsLib;
    })();
  }
  return pdfJsPromise;
}

/**
 * Renders a single page of an already-loaded PDFDocumentProxy into a crisp WebP/JPEG Blob.
 */
async function renderPdfPageToBlob(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  scale = 1.75
): Promise<{ blob: Blob; thumbDataUrl?: string }> {
  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D Kontext konnte nicht erstellt werden.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({
    canvasContext: ctx,
    viewport,
    canvas,
  }).promise;

  let thumbDataUrl: string | undefined;
  if (pageNumber === 1) {
    const thumbCanvas = document.createElement('canvas');
    const thumbScale = 280 / viewport.width;
    thumbCanvas.width = 280;
    thumbCanvas.height = Math.floor(viewport.height * thumbScale);
    const tCtx = thumbCanvas.getContext('2d');
    if (tCtx) {
      tCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
      thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.8);
    }
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) {
          resolve(result);
          return;
        }
        canvas.toBlob(
          (fallbackResult) => {
            if (fallbackResult) resolve(fallbackResult);
            else reject(new Error('Bild-Konvertierung fehlgeschlagen.'));
          },
          'image/jpeg',
          0.9
        );
      },
      'image/webp',
      0.88
    );
  });

  // Clean up canvas memory immediately
  canvas.width = 0;
  canvas.height = 0;

  return { blob, thumbDataUrl };
}

export interface PdfIngestResult {
  pageCount: number;
  renderedInitial: number;
  coverDataUrl?: string;
}

/**
 * Loads a PDF ArrayBuffer, gets total page count, and renders initial pages immediately
 * so even large textbooks open right away as a finished Fachbuch.
 */
export async function ingestPdfAndRenderPages(
  bookId: string,
  arrayBuffer: ArrayBuffer,
  onProgress?: (rendered: number, total: number) => void
): Promise<PdfIngestResult> {
  const pdfjsLib = await getPdfJs();
  // Clone buffer so pdfjs doesn't detach the original buffer stored in IndexedDB
  const bufferCopy = arrayBuffer.slice(0);
  const loadingTask = pdfjsLib.getDocument({ data: bufferCopy });
  const pdfDoc = await loadingTask.promise;
  const pageCount = pdfDoc.numPages;
  const initialLimit = Math.min(pageCount, 12);

  let coverDataUrl: string | undefined;

  for (let p = 1; p <= initialLimit; p++) {
    const { blob, thumbDataUrl } = await renderPdfPageToBlob(pdfDoc, p, 1.75);
    if (p === 1 && thumbDataUrl) {
      coverDataUrl = thumbDataUrl;
    }
    await saveBookPageImage(bookId, p, blob);
    onProgress?.(p, initialLimit);
  }

  await pdfDoc.cleanup();
  await loadingTask.destroy();
  return { pageCount, renderedInitial: initialLimit, coverDataUrl };
}

/**
 * Continues rendering remaining PDF pages in the background after the book is already open.
 */
export async function renderRemainingPdfPagesInBackground(
  bookId: string,
  startPage: number,
  pageCount: number,
  onPageRendered?: (renderedCount: number) => void
): Promise<void> {
  if (startPage > pageCount) return;
  const pdfBuffer = await getBookPdfBinary(bookId);
  if (!pdfBuffer) return;

  const pdfjsLib = await getPdfJs();
  const loadingTask = pdfjsLib.getDocument({ data: pdfBuffer.slice(0) });
  const pdfDoc = await loadingTask.promise;
  try {
    for (let p = startPage; p <= pageCount; p++) {
      const existing = await getBookPageImage(bookId, p);
      if (!existing) {
        const { blob } = await renderPdfPageToBlob(pdfDoc, p, 1.75);
        await saveBookPageImage(bookId, p, blob);
      }
      onPageRendered?.(p);
    }
  } finally {
    await pdfDoc.cleanup();
    await loadingTask.destroy();
  }
}

/**
 * Ensures a specific page image Blob exists in IndexedDB.
 * If somehow missing (e.g. interrupted earlier), renders it on demand from the saved PDF binary.
 */
export async function loadOrRenderPageImage(
  bookId: string,
  pageNumber: number
): Promise<Blob | null> {
  const existing = await getBookPageImage(bookId, pageNumber);
  if (existing) return existing;

  const pdfBuffer = await getBookPdfBinary(bookId);
  if (!pdfBuffer) return null;

  const pdfjsLib = await getPdfJs();
  const loadingTask = pdfjsLib.getDocument({ data: pdfBuffer.slice(0) });
  const pdfDoc = await loadingTask.promise;
  if (pageNumber < 1 || pageNumber > pdfDoc.numPages) {
    await pdfDoc.cleanup();
    await loadingTask.destroy();
    return null;
  }

  const { blob } = await renderPdfPageToBlob(pdfDoc, pageNumber, 1.75);
  await saveBookPageImage(bookId, pageNumber, blob);
  await pdfDoc.cleanup();
  await loadingTask.destroy();
  return blob;
}

/**
 * Extracts and caches searchable plain text for every page of a saved PDF Fachbuch.
 */
export async function extractPdfTextIndex(
  bookId: string,
  onProgress?: (done: number, total: number) => void
): Promise<BookTextPage[]> {
  const cached = await getBookTextIndex(bookId);
  if (cached && cached.length > 0) {
    return cached;
  }

  const pdfBuffer = await getBookPdfBinary(bookId);
  if (!pdfBuffer) return [];

  const pdfjsLib = await getPdfJs();
  const loadingTask = pdfjsLib.getDocument({ data: pdfBuffer.slice(0) });
  const pdfDoc = await loadingTask.promise;
  const pages: BookTextPage[] = [];

  try {
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const tc = await page.getTextContent();
      const text = tc.items
        .map((item) => ('str' in item ? String(item.str) : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      pages.push({ page: p, text });
      if (p === 1 || p % 5 === 0 || p === pdfDoc.numPages) {
        onProgress?.(p, pdfDoc.numPages);
      }
    }
    await saveBookTextIndex(bookId, pages);
  } finally {
    await pdfDoc.cleanup();
    await loadingTask.destroy();
  }

  return pages;
}
