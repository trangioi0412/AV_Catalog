/**
 * articleWriter.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Drafts a blog post (Tin tức), or reads an event poster into the event form,
 * with a self-hosted Ollama model (vision models also read attached images). The editor
 * gives a topic, optional notes and keywords; the model answers with a title,
 * an excerpt and sections of plain-text paragraphs, which are turned into the
 * editor's content blocks (see ricosToBlocks in contentValues.ts). Nothing is
 * saved here: the draft lands in the form and a person reviews it first.
 *
 * The model has no internet access, so the prompt forbids inventing figures,
 * customers, dates, prices or quotes that are not in the notes.
 *
 * Same Ollama call shape as catalogAiFixOllama.ts: JSON-schema constrained
 * output, `think: false`, an explicit num_ctx.
 *
 * Server-only: never import this from a Client Component.
 */

import { stripCodeFence } from "./translationProvider";
import type { ContentBlock } from "@/lib/utils/contentValues";

const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL;
const OLLAMA_API_KEY = process.env.OLLAMA_API_KEY;
// OLLAMA_MODEL is the translation model (e.g. translategemma), which cannot
// write articles, so it is deliberately not a fallback here.
const ARTICLE_AI_MODEL = process.env.ARTICLE_AI_MODEL || process.env.CATALOG_AI_REVIEW_MODEL || "qwen3.5:9b";
// Below Vercel Hobby's 300s request cap, so a slow model fails cleanly.
const ARTICLE_AI_TIMEOUT_MS = Number(process.env.ARTICLE_AI_TIMEOUT_MS) || 280000;
const ARTICLE_AI_NUM_CTX = Number(process.env.ARTICLE_AI_NUM_CTX) || 16384;

export const ARTICLE_TONES = ["professional", "friendly", "news"] as const;
export const ARTICLE_LENGTHS = ["short", "medium", "long"] as const;
export type ArticleTone = (typeof ARTICLE_TONES)[number];
export type ArticleLength = (typeof ARTICLE_LENGTHS)[number];

export interface ArticleRequest {
  /** May be empty when images are attached. */
  topic: string;
  /** Facts, ideas and products the article must cover. The only source of specifics. */
  notes?: string;
  keywords?: string;
  tone: ArticleTone;
  length: ArticleLength;
  /** Photos / posters, base64 without the data: prefix (the model must support vision). */
  images?: string[];
}

export interface EventRequest {
  notes?: string;
  /** Poster or invitation images, base64 without the data: prefix. */
  images?: string[];
}

/** Event form values read from a poster; "" when the image does not say. Dates: "YYYY-MM-DDTHH:mm", Vietnam time. */
export interface EventDraft {
  title: string;
  shortDescription: string;
  startDate: string;
  endDate: string;
  locationName: string;
  address: string;
}

export interface ArticleSection {
  heading: string;
  paragraphs: string[];
}

export interface ArticleDraft {
  title: string;
  excerpt: string;
  sections: ArticleSection[];
}

export type ArticleWriterErrorCode = "NOT_CONFIGURED" | "TIMEOUT" | "UPSTREAM_ERROR" | "INVALID_RESPONSE";

export class ArticleWriterError extends Error {
  readonly code: ArticleWriterErrorCode;
  constructor(message: string, code: ArticleWriterErrorCode) {
    super(message);
    this.name = "ArticleWriterError";
    this.code = code;
  }
}

export function isArticleWriterConfigured(): boolean {
  return Boolean(OLLAMA_BASE_URL);
}

export function getArticleWriterModel(): string {
  return ARTICLE_AI_MODEL;
}

const TONE_TEXT: Record<ArticleTone, string> = {
  professional: "chuyên nghiệp, đáng tin cậy, phù hợp khách hàng doanh nghiệp",
  friendly: "gần gũi, dễ hiểu, hạn chế thuật ngữ khó",
  news: "văn phong báo chí: khách quan, ngắn gọn, đi thẳng vào sự kiện",
};

const LENGTH_TEXT: Record<ArticleLength, string> = {
  short: "khoảng 300–450 từ, 2–3 phần",
  medium: "khoảng 600–850 từ, 3–5 phần",
  long: "khoảng 1000–1300 từ, 5–7 phần",
};

const ARTICLE_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    excerpt: { type: "string" },
    sections: {
      type: "array",
      items: {
        type: "object",
        properties: {
          heading: { type: "string" },
          paragraphs: { type: "array", items: { type: "string" } },
        },
        required: ["heading", "paragraphs"],
      },
    },
  },
  required: ["title", "excerpt", "sections"],
};

export function buildArticlePrompt(req: ArticleRequest): string {
  const topic = req.topic.trim();
  const notes = req.notes?.trim();
  const keywords = req.keywords?.trim();
  const imageCount = req.images?.length ?? 0;
  const imageText = imageCount
    ? `\nCó ${imageCount} ảnh đính kèm (ảnh sự kiện, sản phẩm, công trình hoặc poster). Quan sát kỹ và dùng những gì THẤY RÕ trong ảnh (chữ trên poster, logo hãng, thiết bị, không gian, hoạt động) làm nguồn thông tin cùng với phần thông tin bên dưới. Không đoán tên người, tên khách hàng hay số liệu không đọc được rõ.${topic ? "" : " Tự xác định chủ đề bài viết từ ảnh."}\n`
    : "";
  return `Bạn là biên tập viên nội dung của AVS-TEK, công ty cung cấp và tích hợp giải pháp nghe nhìn (Audio Visual) tại Việt Nam. Hãy viết một bài tin tức cho website công ty bằng tiếng Việt.
${topic ? `\nChủ đề: ${topic}\n` : ""}${imageText}${notes ? `\nThông tin / ý chính cần có (nguồn DUY NHẤT cho các chi tiết cụ thể${imageCount ? " ngoài ảnh" : ""}):\n${notes}\n` : ""}${keywords ? `\nTừ khoá SEO cần dùng tự nhiên trong bài: ${keywords}\n` : ""}
Giọng văn: ${TONE_TEXT[req.tone]}.
Độ dài: ${LENGTH_TEXT[req.length]}.

QUY TẮC BẮT BUỘC:
- Bạn KHÔNG có Internet. TUYỆT ĐỐI KHÔNG bịa số liệu, thông số kỹ thuật, tên khách hàng, tên dự án, ngày tháng, giá, giải thưởng hay trích dẫn không có trong phần thông tin ở trên. Nếu thiếu chi tiết, viết ở mức khái quát.
- Giữ nguyên tên hãng, mã model và thuật ngữ kỹ thuật phổ biến (HDMI, DSP, 4K, PoE…).
- Văn bản thuần: KHÔNG dùng Markdown (không **, #, -, bảng, emoji).
- "title": tiêu đề hấp dẫn, tối đa 120 ký tự.
- "excerpt": đoạn tóm tắt 1–2 câu, tối đa 300 ký tự.
- "sections": phần đầu tiên là mở bài với "heading" rỗng; các phần sau có "heading" ngắn gọn; phần cuối là kết bài. Mỗi đoạn văn 2–5 câu.

Trả lời DUY NHẤT một JSON object đúng dạng:
{"title": "...", "excerpt": "...", "sections": [{"heading": "", "paragraphs": ["..."]}]}`;
}

/** Strips the Markdown a model sometimes adds despite the prompt. */
function plain(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

/** Validates and cleans the model's JSON. Throws INVALID_RESPONSE when unusable. */
export function parseArticleResponse(raw: string): ArticleDraft {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(raw));
  } catch {
    throw new ArticleWriterError("AI trả về JSON không hợp lệ.", "INVALID_RESPONSE");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ArticleWriterError("AI trả về dữ liệu không đúng dạng.", "INVALID_RESPONSE");
  }
  const obj = parsed as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? plain(v) : "");

  const sections: ArticleSection[] = [];
  for (const s of Array.isArray(obj.sections) ? obj.sections : []) {
    if (!s || typeof s !== "object") continue;
    const rec = s as Record<string, unknown>;
    const paragraphs = (Array.isArray(rec.paragraphs) ? rec.paragraphs : [])
      .map(str)
      .flatMap((p) => p.split(/\n{2,}/))
      .map((p) => p.trim())
      .filter(Boolean);
    const heading = str(rec.heading).replace(/\n+/g, " ");
    if (paragraphs.length > 0 || heading) sections.push({ heading, paragraphs });
  }
  if (!sections.some((s) => s.paragraphs.length > 0)) {
    throw new ArticleWriterError("AI không trả về nội dung bài viết.", "INVALID_RESPONSE");
  }
  return {
    title: str(obj.title).replace(/\n+/g, " ").slice(0, 200),
    excerpt: str(obj.excerpt).replace(/\n+/g, " ").slice(0, 500),
    sections,
  };
}

/**
 * Turns a draft into editor blocks: an H2 per titled section, one paragraph
 * block per paragraph, and an empty-paragraph spacer between blocks (Wix adds
 * no gap of its own).
 */
export function articleToBlocks(draft: ArticleDraft, idPrefix: string): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  let n = 0;
  const id = () => `${idPrefix}${(n++).toString(36)}`;
  const push = (b: Omit<ContentBlock, "id">) => {
    if (blocks.length > 0) blocks.push({ id: id(), kind: "spacer" });
    blocks.push({ id: id(), ...b });
  };
  for (const s of draft.sections) {
    if (s.heading) push({ kind: "heading", level: 2, text: s.heading });
    for (const p of s.paragraphs) push({ kind: "paragraph", text: p });
  }
  return blocks;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let handle: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    handle = setTimeout(() => reject(new ArticleWriterError("AI xử lý quá thời gian chờ.", "TIMEOUT")), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(handle!);
  }
}

/** One schema-constrained Ollama generation; returns the raw JSON text and why it stopped. */
async function generateJson(
  prompt: string,
  schema: object,
  images: string[] | undefined,
  temperature: number
): Promise<{ text: string; doneReason?: string }> {
  if (!OLLAMA_BASE_URL) {
    throw new ArticleWriterError("OLLAMA_BASE_URL chưa được cấu hình.", "NOT_CONFIGURED");
  }
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (OLLAMA_API_KEY) headers.Authorization = `Bearer ${OLLAMA_API_KEY}`;

  let response: Response;
  try {
    response = await withTimeout(
      fetch(`${OLLAMA_BASE_URL.replace(/\/+$/, "")}/api/generate`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: ARTICLE_AI_MODEL,
          prompt,
          ...(images && images.length > 0 ? { images } : {}),
          stream: false,
          think: false,
          format: schema,
          options: { temperature, num_ctx: ARTICLE_AI_NUM_CTX },
        }),
      }),
      ARTICLE_AI_TIMEOUT_MS
    );
  } catch (err) {
    if (err instanceof ArticleWriterError) throw err;
    throw new ArticleWriterError(
      `Không kết nối được Ollama: ${err instanceof Error ? err.message : String(err)}`,
      "UPSTREAM_ERROR"
    );
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    const noVision = /image|vision|multimodal/i.test(text) ? ` Model ${ARTICLE_AI_MODEL} có thể không đọc được ảnh.` : "";
    throw new ArticleWriterError(`Ollama lỗi ${response.status}: ${text.slice(0, 300)}${noVision}`, "UPSTREAM_ERROR");
  }

  const json = (await response.json()) as { response?: string; done_reason?: string };
  if (!json.response) throw new ArticleWriterError("AI trả về rỗng.", "INVALID_RESPONSE");
  return { text: json.response, doneReason: json.done_reason };
}

/** Asks Ollama for one article draft. */
export async function writeArticle(req: ArticleRequest): Promise<ArticleDraft> {
  const { text, doneReason } = await generateJson(buildArticlePrompt(req), ARTICLE_SCHEMA, req.images, 0.6);
  try {
    return parseArticleResponse(text);
  } catch (err) {
    if (doneReason === "length") {
      throw new ArticleWriterError("AI hết token giữa chừng: chọn độ dài ngắn hơn.", "INVALID_RESPONSE");
    }
    throw err;
  }
}

// ─── Events: read a poster into the event form ─────────────────────────────

const EVENT_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    shortDescription: { type: "string" },
    dateText: { type: "string" },
    startDate: { type: "string" },
    endDate: { type: "string" },
    locationName: { type: "string" },
    address: { type: "string" },
  },
  required: ["title", "shortDescription", "dateText", "startDate", "endDate", "locationName", "address"],
};

/** Today in Vietnam (UTC+7) as YYYY-MM-DD: lets the model resolve posters that omit the year. */
function vietnamToday(now: Date): string {
  return new Date(now.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

export function buildEventPrompt(req: EventRequest, now = new Date()): string {
  const notes = req.notes?.trim();
  const imageCount = req.images?.length ?? 0;
  return `Bạn là trợ lý nhập liệu sự kiện cho website AVS-TEK (công ty giải pháp nghe nhìn tại Việt Nam).
${imageCount ? `Có ${imageCount} ảnh đính kèm (poster, thư mời hoặc banner sự kiện). Đọc kỹ chữ trong ảnh.` : ""}
${notes ? `Thông tin thêm từ người nhập:\n${notes}\n` : ""}
Hôm nay là ${vietnamToday(now)} (giờ Việt Nam). Ngày này CHỈ dùng để suy ra NĂM khi ảnh có ngày/tháng nhưng thiếu năm (chọn năm gần nhất để sự kiện không ở quá khứ). KHÔNG BAO GIỜ dùng ngày hôm nay làm ngày sự kiện.

Điền các trường sau bằng tiếng Việt, CHỈ dựa trên những gì đọc được rõ ràng trong ảnh và phần thông tin. Trường nào không có căn cứ thì để chuỗi rỗng "", TUYỆT ĐỐI KHÔNG đoán:
- "title": tên sự kiện, tối đa 120 ký tự.
- "shortDescription": mô tả ngắn 1–3 câu về sự kiện, tối đa 400 ký tự.
- "dateText": chép NGUYÊN VĂN dòng ghi ngày/giờ sự kiện như in trên ảnh hoặc trong phần thông tin (VD "29-30/10/2026, 8h00"). Không có dòng nào ghi ngày thì để "".
- "startDate", "endDate": chỉ điền khi "dateText" có ngày; dạng "YYYY-MM-DDTHH:mm" (giờ Việt Nam, 24 giờ). Có ngày mà không có giờ thì dùng 08:00 cho bắt đầu và 17:00 cho kết thúc. Sự kiện một ngày thì endDate cùng ngày với startDate.
- "locationName": tên địa điểm (hội trường, khách sạn, trung tâm hội nghị…).
- "address": địa chỉ đầy đủ nếu có.

Trả lời DUY NHẤT một JSON object đúng dạng:
{"title": "", "shortDescription": "", "dateText": "", "startDate": "", "endDate": "", "locationName": "", "address": ""}`;
}

const DATETIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/;

/** Normalizes a model date to "YYYY-MM-DDTHH:mm"; anything else becomes "". */
function normalizeDateTime(value: unknown): string {
  if (typeof value !== "string") return "";
  const v = value.trim();
  const m = v.match(DATETIME) ?? (/^\d{4}-\d{2}-\d{2}$/.test(v) ? [v, ...v.split("-"), "08", "00"] : null);
  if (!m) return "";
  const [, y, mo, d, h, mi] = m;
  const date = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi));
  if (Number.isNaN(date.getTime()) || date.getUTCMonth() !== +mo - 1 || date.getUTCDate() !== +d || +h > 23 || +mi > 59) return "";
  return `${y}-${mo}-${d}T${h}:${mi}`;
}

/** Validates the model's event JSON. Throws INVALID_RESPONSE when nothing usable came back. */
export function parseEventResponse(raw: string): EventDraft {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(raw));
  } catch {
    throw new ArticleWriterError("AI trả về JSON không hợp lệ.", "INVALID_RESPONSE");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ArticleWriterError("AI trả về dữ liệu không đúng dạng.", "INVALID_RESPONSE");
  }
  const obj = parsed as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === "string" ? plain(v).replace(/\s*\n+\s*/g, " ").slice(0, max) : "");
  const draft: EventDraft = {
    title: text(obj.title, 120),
    shortDescription: text(obj.shortDescription, 500),
    startDate: normalizeDateTime(obj.startDate),
    endDate: normalizeDateTime(obj.endDate),
    locationName: text(obj.locationName, 200),
    address: text(obj.address, 500),
  };
  // Dates must be backed by date text the model copied from the poster or notes;
  // without it they are guesses (seen live: "today" for a poster with no date).
  const dateText = typeof obj.dateText === "string" ? obj.dateText.trim() : "";
  if (!/\d/.test(dateText)) {
    draft.startDate = "";
    draft.endDate = "";
  }
  if (draft.startDate && draft.endDate && draft.endDate < draft.startDate) draft.endDate = "";
  if (!Object.values(draft).some(Boolean)) {
    throw new ArticleWriterError("AI không đọc được thông tin sự kiện nào từ ảnh.", "INVALID_RESPONSE");
  }
  return draft;
}

/** Reads poster images (and notes) into event form values. */
export async function writeEvent(req: EventRequest): Promise<EventDraft> {
  const { text } = await generateJson(buildEventPrompt(req), EVENT_SCHEMA, req.images, 0.1);
  return parseEventResponse(text);
}
