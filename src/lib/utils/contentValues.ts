/**
 * contentValues.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Pure conversions between what the content editor shows and what Wix stores,
 * shared by the editor (client) and wixContentWrite.ts (server):
 *
 *   - RICH_TEXT HTML  ⇄ plain paragraphs
 *   - Blog Ricos JSON ⇄ editor blocks (paragraph, heading, image, spacer, kept embeds)
 *   - ISO date        ⇄ "YYYY-MM-DDTHH:mm" in Vietnam time (UTC+7, no DST)
 *   - Wix image values → { id, url, width, height }
 *   - Form values     → validated Wix values per field type
 */

import type { FormField } from "@/config/contentForms";

export interface SpecRow {
  label: string;
  value: string;
}

export interface FaqRow {
  question: string;
  answer: string;
}

/** A value as the editor holds it. */
export type FormValue = string | boolean | SpecRow[] | FaqRow[] | ContentBlock[];
export type FormValues = Record<string, FormValue>;

// ─── HTML ⇄ text ───────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };

export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** One <p> per non-empty line. */
export function textToHtml(text: string): string {
  return text
    .split(/\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => `<p>${escapeHtml(l)}</p>`)
    .join("");
}

// ─── Blog content: Ricos ⇄ editor blocks ───────────────────────────────────
//
// A Wix Blog post body is a Ricos document: a list of top-level nodes
// (PARAGRAPH, HEADING, IMAGE, VIDEO, lists…). The editor shows one block per
// top-level node:
//   - paragraph / heading: edited as text
//   - image:   Wix Media image + caption + alt text
//   - spacer:  an empty PARAGRAPH, which Wix uses as the gap between blocks
//   - embed:   anything else (video, gallery, list, table…), kept as is
// Every block loaded from Wix carries its original node (`raw`) and a
// signature of its editable parts (`orig`). While the signature is unchanged
// the original node is written back untouched, so bold/links/colours and
// node settings survive a save.

interface RicosNode {
  type?: string;
  id?: string;
  nodes?: RicosNode[];
  textData?: { text?: string; decorations?: unknown[] };
  [key: string]: unknown;
}

export type ContentBlockKind = "paragraph" | "heading" | "image" | "spacer" | "embed";

export interface ContentBlock {
  /** Stable key for the editor list. */
  id: string;
  kind: ContentBlockKind;
  /** paragraph / heading text. Each line of a paragraph becomes its own Ricos paragraph. */
  text?: string;
  /** heading level, 1–6. */
  level?: number;
  /** image: wix:image://v1/<id>/<name>#originWidth=…&originHeight=… */
  image?: string;
  caption?: string;
  alt?: string;
  /** embed: what the kept node is ("Video", "Danh sách"…). */
  label?: string;
  /** embed: its text, for a preview. */
  preview?: string;
  /** Formatting that is lost if the block's text is edited (several styled runs, mentions…). */
  formatted?: boolean;
  /** Original Ricos node, written back as is while `orig` still matches. */
  raw?: unknown;
  /** blockSignature() of the block when it was loaded. */
  orig?: string;
}

const EMBED_LABELS: Record<string, string> = {
  VIDEO: "Video",
  GALLERY: "Thư viện ảnh",
  BULLETED_LIST: "Danh sách",
  ORDERED_LIST: "Danh sách đánh số",
  BLOCKQUOTE: "Trích dẫn",
  DIVIDER: "Đường kẻ",
  TABLE: "Bảng",
  CODE_BLOCK: "Khối code",
  BUTTON: "Nút bấm",
  HTML: "Mã nhúng (HTML)",
  AUDIO: "Âm thanh",
  COLLAPSIBLE_LIST: "Danh sách thu gọn",
  FILE: "Tệp đính kèm",
  LINK_PREVIEW: "Xem trước liên kết",
  EMBED: "Nội dung nhúng",
  POLL: "Bình chọn",
  IMAGE: "Ảnh",
};

/** Editable parts of a block: equal signatures mean the block was not edited. */
export function blockSignature(b: ContentBlock): string {
  switch (b.kind) {
    case "paragraph":
      return JSON.stringify(["p", b.text ?? ""]);
    case "heading":
      return JSON.stringify(["h", b.level ?? 2, b.text ?? ""]);
    case "image":
      return JSON.stringify(["i", b.image ?? "", b.caption ?? "", b.alt ?? ""]);
    default:
      return b.kind;
  }
}

function plainText(n: RicosNode): string {
  if (n.type === "TEXT") return n.textData?.text ?? "";
  return (n.nodes ?? []).map(plainText).join(n.type === "PARAGRAPH" || n.type === "HEADING" ? "" : " ");
}

function textRuns(n: RicosNode): { text: string; formatted: boolean; runs: RicosNode[] } {
  const children = n.nodes ?? [];
  const runs = children.filter((c) => c.type === "TEXT");
  const text = runs.map((c) => c.textData?.text ?? "").join("");
  // One styled run is kept on edit (its decorations are reused); several runs or
  // non-text children (mentions, emoji…) cannot be mapped onto edited text.
  const formatted =
    runs.length !== children.length || (runs.length > 1 && runs.some((r) => (r.textData?.decorations ?? []).length > 0));
  return { text, formatted, runs };
}

function withSignature(b: ContentBlock): ContentBlock {
  return { ...b, orig: blockSignature(b) };
}

function nodeToBlock(n: RicosNode, id: string): ContentBlock {
  if (n.type === "PARAGRAPH") {
    const { text, formatted } = textRuns(n);
    if (!text && (n.nodes ?? []).every((c) => c.type === "TEXT")) return withSignature({ id, kind: "spacer", raw: n });
    return withSignature({ id, kind: "paragraph", text, formatted, raw: n });
  }
  if (n.type === "HEADING") {
    const { text, formatted } = textRuns(n);
    const level = Number((n.headingData as { level?: unknown } | undefined)?.level) || 2;
    return withSignature({ id, kind: "heading", level, text, formatted, raw: n });
  }
  if (n.type === "IMAGE") {
    const data = (n.imageData ?? {}) as {
      image?: { src?: { id?: string }; width?: number; height?: number };
      altText?: string;
      caption?: string;
    };
    const srcId = data.image?.src?.id;
    if (srcId) {
      const w = data.image?.width;
      const h = data.image?.height;
      const dims = w && h ? `#originWidth=${w}&originHeight=${h}` : "";
      const captionNode = (n.nodes ?? []).find((c) => c.type === "CAPTION");
      return withSignature({
        id,
        kind: "image",
        image: `wix:image://v1/${srcId}/${srcId}${dims}`,
        caption: captionNode ? plainText(captionNode) : (data.caption ?? ""),
        alt: data.altText ?? "",
        raw: n,
      });
    }
  }
  const type = n.type ?? "UNKNOWN";
  let label = EMBED_LABELS[type] ?? type;
  if (type === "GALLERY") {
    const count = ((n.galleryData as { items?: unknown[] } | undefined)?.items ?? []).length;
    label = `${label} (${count} ảnh)`;
  }
  return withSignature({ id, kind: "embed", label, preview: plainText(n).trim().slice(0, 200), raw: n });
}

/** Ricos document → editor blocks. */
export function ricosToBlocks(content: unknown): ContentBlock[] {
  const nodes = (content as { nodes?: unknown } | null)?.nodes;
  if (!Array.isArray(nodes)) return [];
  return nodes
    .filter((n): n is RicosNode => !!n && typeof n === "object")
    .map((n, i) => nodeToBlock(n, `b${i}`));
}

function textNode(text: string, decorations: unknown[] = []): RicosNode {
  return { type: "TEXT", id: "", nodes: [], textData: { text, decorations } };
}

const DEFAULT_TEXT_STYLE = { textStyle: { textAlignment: "AUTO" } };

/** Decorations of a node's only text run, reused when its text is edited. */
function singleRunDecorations(raw: RicosNode | undefined): unknown[] {
  if (!raw) return [];
  const { runs, formatted } = textRuns(raw);
  return !formatted && runs.length === 1 ? (runs[0].textData?.decorations ?? []) : [];
}

function blockToNodes(b: ContentBlock, index: number): RicosNode[] | string {
  const raw = b.raw && typeof b.raw === "object" ? (b.raw as RicosNode) : undefined;
  if (raw && b.orig !== undefined && b.orig === blockSignature(b)) return [raw];
  const n = index + 1;

  switch (b.kind) {
    case "spacer":
      return [{ type: "PARAGRAPH", nodes: [], paragraphData: {} }];
    case "embed":
      return raw ? [raw] : [];
    case "paragraph": {
      const decorations = singleRunDecorations(raw);
      const paragraphData = raw?.paragraphData ?? DEFAULT_TEXT_STYLE;
      const lines = (b.text ?? "").split("\n").map((l) => l.trimEnd());
      return lines.map((line, i) => ({
        type: "PARAGRAPH",
        ...(i === 0 && raw?.id ? { id: raw.id } : {}),
        nodes: line ? [textNode(line, decorations)] : [],
        paragraphData,
      }));
    }
    case "heading": {
      const text = (b.text ?? "").replace(/\s*\n\s*/g, " ").trim();
      const level = Math.min(6, Math.max(1, Math.round(b.level ?? 2)));
      return [
        {
          type: "HEADING",
          ...(raw?.id ? { id: raw.id } : {}),
          nodes: text ? [textNode(text, singleRunDecorations(raw))] : [],
          headingData: { ...((raw?.headingData as object | undefined) ?? DEFAULT_TEXT_STYLE), level },
        },
      ];
    }
    case "image": {
      const info = parseWixImage(b.image ?? "");
      if (!info) return `Khối ảnh #${n} chưa có ảnh: tải ảnh lên hoặc xoá khối.`;
      if (!info.width || !info.height) {
        return `Ảnh ở khối #${n} thiếu kích thước: dùng nút "Tải ảnh lên" thay vì dán link.`;
      }
      // Caption goes in a CAPTION child node; imageData.caption is the old, deprecated place.
      const keep: Record<string, unknown> = { ...((raw?.imageData as object | undefined) ?? {}) };
      delete keep.caption;
      delete keep.altText;
      const caption = (b.caption ?? "").trim();
      const alt = (b.alt ?? "").trim();
      return [
        {
          type: "IMAGE",
          ...(raw?.id ? { id: raw.id } : {}),
          nodes: caption ? [{ type: "CAPTION", nodes: [textNode(caption)] }] : [],
          imageData: {
            containerData: { width: { size: "CONTENT" }, alignment: "CENTER", textWrap: true },
            ...keep,
            image: { src: { id: info.id }, width: info.width, height: info.height },
            ...(alt ? { altText: alt } : {}),
          },
        },
      ];
    }
  }
}

/** Editor blocks → Ricos document, or the first problem found. */
export function blocksToRicos(blocks: ContentBlock[]): { doc: { nodes: RicosNode[] } } | { error: string } {
  const nodes: RicosNode[] = [];
  for (const [i, b] of blocks.entries()) {
    const out = blockToNodes(b, i);
    if (typeof out === "string") return { error: out };
    nodes.push(...out);
  }
  return { doc: { nodes } };
}

/** True when the blocks hold any text or media (spacers alone count as empty). */
export function blocksHaveContent(blocks: ContentBlock[]): boolean {
  return blocks.some(
    (b) => b.kind === "image" || b.kind === "embed" || ((b.kind === "paragraph" || b.kind === "heading") && !!b.text?.trim())
  );
}

// ─── Dates (Vietnam time, UTC+7 all year) ──────────────────────────────────

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** ISO → "YYYY-MM-DDTHH:mm" as shown in an <input type="datetime-local"> in Vietnam time. */
export function isoToVnLocal(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return new Date(t + VN_OFFSET_MS).toISOString().slice(0, 16);
}

/** "YYYY-MM-DDTHH:mm" (Vietnam time) → ISO UTC, or null when malformed. */
export function vnLocalToIso(local: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const t = Date.parse(`${local}:00Z`);
  if (Number.isNaN(t)) return null;
  return new Date(t - VN_OFFSET_MS).toISOString();
}

// ─── Wix images ────────────────────────────────────────────────────────────

export interface WixImageInfo {
  /** Media Manager file id, e.g. "72f935_abc~mv2.jpg". */
  id: string;
  url: string;
  width: number | null;
  height: number | null;
}

/** Accepts wix:image://v1/<id>/<name>#originWidth=..&originHeight=.., image://v1/…, or a static.wixstatic.com URL. */
export function parseWixImage(value: string): WixImageInfo | null {
  const v = value.trim();
  if (!v) return null;
  const uri = v.match(/^(?:wix:)?image:\/\/v1\/([^/#]+)(?:\/[^#]*)?(?:#(.*))?$/);
  if (uri) {
    const params = new URLSearchParams(uri[2] ?? "");
    const w = Number(params.get("originWidth"));
    const h = Number(params.get("originHeight"));
    return {
      id: uri[1],
      url: `https://static.wixstatic.com/media/${uri[1]}`,
      width: w > 0 ? w : null,
      height: h > 0 ? h : null,
    };
  }
  const stat = v.match(/^https:\/\/static\.wixstatic\.com\/media\/([^/?#]+)/);
  if (stat) return { id: stat[1], url: `https://static.wixstatic.com/media/${stat[1]}`, width: null, height: null };
  return null;
}

/** Public URL of a Wix vector (SVG) value, wix:vector://v1/<id>/<name>; null for anything else. */
export function wixVectorUrl(value: string): string | null {
  const m = value.trim().match(/^wix:vector:\/\/v1\/([^/#]+)/);
  return m ? `https://static.wixstatic.com/shapes/${m[1]}` : null;
}

/** Preview URL for any image value the editor holds. */
export function imagePreviewUrl(value: string): string | null {
  const info = parseWixImage(value);
  if (info) return info.url;
  const vector = wixVectorUrl(value);
  if (vector) return vector;
  return /^https?:\/\//i.test(value.trim()) ? value.trim() : null;
}

// ─── Form value ⇄ Wix value ────────────────────────────────────────────────

function toRows<T>(raw: unknown, map: (r: Record<string, unknown>) => T): T[] {
  let arr: unknown = raw;
  if (typeof raw === "string") {
    try {
      arr = JSON.parse(raw);
    } catch {
      arr = [];
    }
  }
  return Array.isArray(arr)
    ? arr.filter((r): r is Record<string, unknown> => !!r && typeof r === "object").map(map)
    : [];
}

/** Wix stored value → editor value for one field. */
export function toFormValue(field: FormField, raw: unknown): FormValue {
  switch (field.type) {
    case "boolean":
      return raw === true;
    case "number":
      return typeof raw === "number" && Number.isFinite(raw) ? String(raw) : "";
    case "richtext":
      return typeof raw === "string" ? htmlToText(raw) : "";
    case "specs":
      return toRows(raw, (r) => ({ label: String(r.label ?? ""), value: String(r.value ?? "") }));
    case "faq":
    case "faqJson":
      return toRows(raw, (r) => ({ question: String(r.question ?? ""), answer: String(r.answer ?? "") }));
    case "datetime": {
      // Events give ISO strings; CMS DATETIME fields give { $date: ISO }.
      const iso = raw && typeof raw === "object" && "$date" in raw ? (raw as { $date?: unknown }).$date : raw;
      return typeof iso === "string" ? isoToVnLocal(iso) : "";
    }
    case "blocks":
      return ricosToBlocks(raw);
    case "image":
      if (typeof raw === "string") return raw;
      if (raw && typeof raw === "object") {
        const o = raw as { url?: unknown; src?: unknown };
        return String(o.url ?? o.src ?? "");
      }
      return "";
    default:
      if (raw == null) return "";
      return typeof raw === "string" ? raw : String(raw);
  }
}

export interface ConvertResult {
  /** Wix value; `null` clears the field. */
  value: unknown;
  error?: string;
}

/** Editor value → Wix value for one field, with validation. */
export function fromFormValue(field: FormField, v: FormValue | undefined): ConvertResult {
  const str = typeof v === "string" ? v.trim() : "";
  const fail = (error: string): ConvertResult => ({ value: null, error });
  const empty = (): ConvertResult => (field.required ? fail("Bắt buộc nhập.") : { value: null });

  switch (field.type) {
    case "boolean":
      return { value: v === true };
    case "number": {
      if (!str) return empty();
      const n = Number(str.replace(",", "."));
      return Number.isFinite(n) ? { value: n } : fail("Phải là số.");
    }
    case "specs": {
      const rows = (Array.isArray(v) ? (v as SpecRow[]) : [])
        .map((r) => ({ label: String(r.label ?? "").trim(), value: String(r.value ?? "").trim() }))
        .filter((r) => r.label || r.value);
      if (rows.some((r) => !r.label)) return fail("Mỗi dòng thông số cần có tên.");
      return { value: rows };
    }
    case "faq":
    case "faqJson": {
      const rows = (Array.isArray(v) ? (v as FaqRow[]) : [])
        .map((r) => ({ question: String(r.question ?? "").trim(), answer: String(r.answer ?? "").trim() }))
        .filter((r) => r.question || r.answer);
      if (rows.some((r) => !r.question || !r.answer)) return fail("Mỗi câu hỏi cần có cả câu hỏi và trả lời.");
      return { value: field.type === "faqJson" ? JSON.stringify(rows) : rows };
    }
    case "datetime": {
      if (!str) return empty();
      const iso = vnLocalToIso(str);
      return iso ? { value: iso } : fail("Ngày giờ không hợp lệ.");
    }
    case "url":
      if (!str) return empty();
      return /^https?:\/\/\S+$/i.test(str) ? { value: str } : fail("Link phải bắt đầu bằng http:// hoặc https://");
    case "image":
      if (!str) return empty();
      return parseWixImage(str) || wixVectorUrl(str) || /^https:\/\/\S+$/i.test(str)
        ? { value: str }
        : fail("Ảnh phải là ảnh Wix hoặc link https.");
    case "richtext":
      if (!str) return empty();
      return { value: textToHtml(str) };
    case "blocks": {
      const blocks = Array.isArray(v) ? (v as ContentBlock[]) : [];
      if (field.required && !blocksHaveContent(blocks)) return fail("Bắt buộc nhập.");
      const r = blocksToRicos(blocks);
      return "error" in r ? fail(r.error) : { value: r.doc };
    }
    default:
      if (!str) return empty();
      if (field.maxLength && str.length > field.maxLength) return fail(`Tối đa ${field.maxLength} ký tự.`);
      return { value: str };
  }
}

/**
 * Converts the given keys of a form to Wix values. Returns per-field errors;
 * `values` holds only fields that converted cleanly.
 */
export function convertFields(
  fields: FormField[],
  values: FormValues,
  keys: readonly string[]
): { values: Record<string, unknown>; errors: Record<string, string> } {
  const out: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    if (!keys.includes(field.key)) continue;
    const r = fromFormValue(field, values[field.key]);
    if (r.error) errors[field.key] = r.error;
    else out[field.key] = r.value;
  }
  return { values: out, errors };
}

/** Empty editor value for a field (new item). */
export function emptyFormValue(field: FormField): FormValue {
  if (field.type === "boolean") return field.defaultOn === true;
  if (field.type === "specs" || field.type === "faq" || field.type === "faqJson") return [];
  if (field.type === "blocks") return [{ id: "b0", kind: "paragraph", text: "" }];
  return "";
}
