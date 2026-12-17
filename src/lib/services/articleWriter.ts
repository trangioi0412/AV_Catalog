/**
 * articleWriter.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Drafts a blog post (Tin tức) with a self-hosted Ollama model. The editor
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
  topic: string;
  /** Facts, ideas and products the article must cover. The only source of specifics. */
  notes?: string;
  keywords?: string;
  tone: ArticleTone;
  length: ArticleLength;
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
  const notes = req.notes?.trim();
  const keywords = req.keywords?.trim();
  return `Bạn là biên tập viên nội dung của AVS-TEK, công ty cung cấp và tích hợp giải pháp nghe nhìn (Audio Visual) tại Việt Nam. Hãy viết một bài tin tức cho website công ty bằng tiếng Việt.

Chủ đề: ${req.topic.trim()}
${notes ? `\nThông tin / ý chính cần có (nguồn DUY NHẤT cho các chi tiết cụ thể):\n${notes}\n` : ""}${keywords ? `\nTừ khoá SEO cần dùng tự nhiên trong bài: ${keywords}\n` : ""}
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
    handle = setTimeout(() => reject(new ArticleWriterError("AI viết bài quá thời gian chờ.", "TIMEOUT")), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(handle!);
  }
}

/** Asks Ollama for one article draft. */
export async function writeArticle(req: ArticleRequest): Promise<ArticleDraft> {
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
          prompt: buildArticlePrompt(req),
          stream: false,
          think: false,
          format: ARTICLE_SCHEMA,
          options: { temperature: 0.6, num_ctx: ARTICLE_AI_NUM_CTX },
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
    throw new ArticleWriterError(`Ollama lỗi ${response.status}: ${text.slice(0, 300)}`, "UPSTREAM_ERROR");
  }

  const json = (await response.json()) as { response?: string; done_reason?: string };
  if (!json.response) {
    throw new ArticleWriterError("AI trả về rỗng.", "INVALID_RESPONSE");
  }
  try {
    return parseArticleResponse(json.response);
  } catch (err) {
    if (json.done_reason === "length") {
      throw new ArticleWriterError("AI hết token giữa chừng: chọn độ dài ngắn hơn.", "INVALID_RESPONSE");
    }
    throw err;
  }
}
