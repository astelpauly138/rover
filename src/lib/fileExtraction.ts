// ============================================================
// fileExtraction — extract plain-text content from uploaded
// project reference files. Supports text formats, PDF, DOCX,
// and XLSX/XLS. Other binaries (images, DWG) are accepted but
// their text content is left empty — the AI still sees metadata.
// ============================================================

const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.markdown', '.csv', '.json', '.xml',
  '.yaml', '.yml', '.log', '.ini', '.cfg', '.html', '.htm',
]);

const DOCX_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
]);

const XLSX_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
]);

// 600 KB per file cap — safe headroom for Claude's 200K context window
// while still preventing a single huge file from monopolizing the prompt.
const MAX_TEXT_BYTES_PER_FILE = 600_000;

export interface ExtractionResult {
  text     : string;
  truncated: boolean;
}

export interface FileContent {
  /** Extracted text (for DOCX/XLSX/TXT/CSV/etc.). Empty when base64Data set. */
  text     : string;
  truncated: boolean;
  /** Raw base64-encoded bytes for files sent to Claude as native content
   *  blocks (PDFs + images). Empty for text-extracted files. */
  base64Data?: string;
}

const NATIVE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

/** Decide whether a file should go to Claude as a native binary content
 *  block (PDF or image) or as extracted text. PDFs + images go native so
 *  Claude reads diagrams, scanned content, and full visual context. */
export async function extractOrEncodeFile(file: File): Promise<FileContent> {
  const lowerName = file.name.toLowerCase();
  const ext = lowerName.slice(lowerName.lastIndexOf('.'));

  // PDFs → native binary (Claude reads text + images in the doc)
  if (file.type === 'application/pdf' || ext === '.pdf') {
    return { text: '', truncated: false, base64Data: await toBase64(file) };
  }

  // PNG/JPG/GIF/WEBP → native binary (Claude vision)
  if (NATIVE_IMAGE_MIMES.has(file.type)) {
    return { text: '', truncated: false, base64Data: await toBase64(file) };
  }

  // Everything else → text extraction (DOCX, XLSX, TXT, CSV, etc.)
  const { text, truncated } = await extractTextFromFile(file);
  return { text, truncated };
}

async function toBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  // Chunk to avoid `Maximum call stack size exceeded` on large files.
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/**
 * Extract plain-text content from a File. Always resolves — never throws.
 * Returns empty string + truncated:false for unsupported formats.
 */
export async function extractTextFromFile(file: File): Promise<ExtractionResult> {
  try {
    const lowerName = file.name.toLowerCase();
    const ext       = lowerName.slice(lowerName.lastIndexOf('.'));

    // Plain-text formats
    if (file.type.startsWith('text/') || TEXT_EXTENSIONS.has(ext)) {
      const text = await file.text();
      return clip(text);
    }

    // PDF
    if (file.type === 'application/pdf' || ext === '.pdf') {
      const text = await extractPdfText(file);
      return clip(text);
    }

    // DOCX / DOC (Word)
    if (DOCX_MIMES.has(file.type) || ext === '.docx' || ext === '.doc') {
      const text = await extractDocxText(file);
      return clip(text);
    }

    // XLSX / XLS (Excel)
    if (XLSX_MIMES.has(file.type) || ext === '.xlsx' || ext === '.xls') {
      const text = await extractXlsxText(file);
      return clip(text);
    }

    // Unsupported (binary): metadata only
    return { text: '', truncated: false };
  } catch (err) {
    console.warn('[fileExtraction] Failed to extract', file.name, err);
    return { text: '', truncated: false };
  }
}

function clip(text: string): ExtractionResult {
  if (text.length <= MAX_TEXT_BYTES_PER_FILE) {
    return { text, truncated: false };
  }
  return { text: text.slice(0, MAX_TEXT_BYTES_PER_FILE), truncated: true };
}

async function extractPdfText(file: File): Promise<string> {
  const pdfjs       = await import('pdfjs-dist');
  const workerUrl   = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const buf = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: buf }).promise;

  const out: string[] = [];
  const maxPages = Math.min(pdf.numPages, 200); // raised from 50 — modern engineering specs run long
  for (let i = 1; i <= maxPages; i++) {
    const page    = await pdf.getPage(i);
    const content = await page.getTextContent();
    const text    = content.items
      .map((it) => ('str' in it ? (it as { str: string }).str : ''))
      .join(' ');
    out.push(text);
  }
  return out.join('\n\n');
}

async function extractDocxText(file: File): Promise<string> {
  const mammoth = await import('mammoth/mammoth.browser');
  const buf = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer: buf });
  return result.value || '';
}

async function extractXlsxText(file: File): Promise<string> {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });

  const blocks: string[] = [];
  for (const name of wb.SheetNames) {
    const sheet = wb.Sheets[name];
    if (!sheet) continue;
    // CSV is the most token-efficient representation; preserves rows + columns
    const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false }).trim();
    if (!csv) continue;
    blocks.push(`### Sheet: ${name}\n${csv}`);
  }
  return blocks.join('\n\n');
}

// ── Helpers used by the UI ───────────────────────────────────────────────────

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function fileTypeBadge(file: { name: string; mimeType: string }): string {
  const ext = file.name.toLowerCase().slice(file.name.lastIndexOf('.') + 1);
  if (ext) return ext.toUpperCase();
  if (file.mimeType.includes('pdf')) return 'PDF';
  if (file.mimeType.startsWith('image/')) return 'IMG';
  return 'FILE';
}
