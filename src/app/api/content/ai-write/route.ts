/**
 * POST /api/content/ai-write
 * ─────────────────────────────────────────────────────────────────────────────
 * The editor's AI writer (see articleWriter.ts: GPT with AV_WRITE_SECRET, else
 * Ollama), optionally from attached photos:
 *   kind "post" (default): drafts a Tin tức post, returned as editor blocks.
 *   kind "event": reads poster images / notes into event form values.
 *   kind "fields": writes the Vietnamese text fields of a Giải pháp / Dịch vụ /
 *                  Dự án item (fields chosen from contentForms.ts aiFillFields).
 * Writes nothing to Wix: the client puts the result into the form, and the
 * editor reviews and saves it as usual.
 *
 * Editor role. `proxy.ts` excludes `/api/*` from its route protection, so the
 * session is re-checked here (same pattern as /api/catalog-upload/ai-fix-ollama).
 */

import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authorizeRequest } from "@/lib/auth/guard";
import {
  ARTICLE_LENGTHS,
  ARTICLE_TONES,
  ArticleWriterError,
  articleToBlocks,
  getArticleWriterModel,
  isArticleWriterConfigured,
  writeArticle,
  writeEvent,
  writeFields,
  type AiFieldSpec,
} from "@/lib/services/articleWriter";
import { AI_FILL_MODULES, aiFillFields, formFields, getContentForm, translationKeys } from "@/config/contentForms";
import { getContentModule } from "@/config/contentModules";

export const runtime = "nodejs";
// One AI generation; a long article on a self-hosted 9B model can take minutes.
export const maxDuration = 300; // Vercel Hobby plan max (1–300s)

// The client shrinks each image to ~1280px JPEG (a few hundred KB); this cap
// keeps the whole request under Vercel's 4.5 MB body limit.
const MAX_IMAGES = 4;
const images = z
  .array(z.string().regex(/^[A-Za-z0-9+/=]+$/, "base64").max(1_000_000))
  .max(MAX_IMAGES)
  .optional();

const postSchema = z
  .object({
    kind: z.literal("post").default("post"),
    topic: z.string().trim().max(300).default(""),
    notes: z.string().max(6000).optional(),
    keywords: z.string().max(300).optional(),
    tone: z.enum(ARTICLE_TONES),
    length: z.enum(ARTICLE_LENGTHS),
    images,
  })
  .refine((r) => r.topic.length >= 3 || (r.images?.length ?? 0) > 0, "topic or image");

const eventSchema = z
  .object({ kind: z.literal("event"), notes: z.string().max(6000).optional(), images })
  .refine((r) => (r.images?.length ?? 0) > 0 || (r.notes?.trim().length ?? 0) >= 10, "image or notes");

const fieldsSchema = z
  .object({
    kind: z.literal("fields"),
    module: z.enum(AI_FILL_MODULES),
    /** Field keys to write (the editor leaves out locked ones); default: all AI-fillable fields. */
    keys: z.array(z.string().max(100)).max(50).optional(),
    /** Current string values of the form, as context. */
    current: z.record(z.string().max(100), z.string().max(6000)).optional(),
    notes: z.string().max(6000).optional(),
    keywords: z.string().max(300).optional(),
    tone: z.enum(ARTICLE_TONES),
    images,
  })
  .refine(
    (r) =>
      (r.images?.length ?? 0) > 0 ||
      (r.notes?.trim().length ?? 0) >= 10 ||
      Object.values(r.current ?? {}).some((v) => v.trim().length >= 3),
    "image, notes or existing content"
  );

function noStore(json: unknown, init?: ResponseInit) {
  const res = NextResponse.json(json, init);
  res.headers.set("Cache-Control", "no-store");
  return res;
}

export async function POST(req: NextRequest) {
  const denied = await authorizeRequest(req, "editor");
  if (denied) return denied;

  if (!isArticleWriterConfigured()) {
    return noStore(
      { error: "Chưa cấu hình AI viết bài (thiếu AV_WRITE_SECRET hoặc OLLAMA_BASE_URL).", code: "NOT_CONFIGURED" },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return noStore({ error: "Dữ liệu gửi lên không hợp lệ." }, { status: 400 });
  }
  const kind = (body as { kind?: unknown } | null)?.kind;
  const isEvent = kind === "event";

  try {
    if (kind === "fields") {
      const parsed = fieldsSchema.safeParse(body);
      if (!parsed.success) {
        return noStore({ error: "Thêm ảnh, nhập thông tin (ít nhất 10 ký tự) hoặc điền sẵn vài trường, rồi thử lại." }, { status: 400 });
      }
      const req = parsed.data;
      const form = getContentForm(req.module);
      if (!form) return noStore({ error: "Mục nội dung không hỗ trợ AI." }, { status: 400 });
      const wanted = req.keys ? new Set(req.keys) : null;
      const fields: AiFieldSpec[] = aiFillFields(form)
        .filter((f) => !wanted || wanted.has(f.key))
        .map((f) => ({ key: f.key, label: f.label, type: f.type as AiFieldSpec["type"], maxLength: f.maxLength, help: f.help }));
      if (fields.length === 0) return noStore({ error: "Không có trường nào để AI viết." }, { status: 400 });
      // Context: labelled current values of the text and fixed-choice fields (not reference ids, images or links).
      const english = translationKeys(form);
      const context: Record<string, string> = {};
      for (const f of formFields(form)) {
        const v = req.current?.[f.key]?.trim();
        const usable = f.type === "text" || f.type === "textarea" || f.type === "richtext" || (f.type === "select" && !f.reference);
        if (v && usable && !english.has(f.key)) context[f.label] = v;
      }
      const values = await writeFields({
        module: req.module,
        moduleLabel: getContentModule(req.module)?.label ?? req.module,
        fields,
        context,
        notes: req.notes,
        keywords: req.keywords,
        tone: req.tone,
        images: req.images,
      });
      return noStore({ values, model: getArticleWriterModel() });
    }

    if (isEvent) {
      const parsed = eventSchema.safeParse(body);
      if (!parsed.success) {
        return noStore({ error: "Thêm ảnh poster hoặc nhập thông tin sự kiện (ít nhất 10 ký tự)." }, { status: 400 });
      }
      const fields = await writeEvent(parsed.data);
      return noStore({ fields, model: getArticleWriterModel() });
    }

    const parsed = postSchema.safeParse(body);
    if (!parsed.success) {
      return noStore({ error: "Nhập chủ đề (ít nhất 3 ký tự) hoặc thêm ảnh, rồi kiểm tra lại các trường." }, { status: 400 });
    }
    const draft = await writeArticle(parsed.data);
    const blocks = articleToBlocks(draft, `ai${randomUUID().slice(0, 8)}-`);
    return noStore({ title: draft.title, excerpt: draft.excerpt, blocks, model: getArticleWriterModel() });
  } catch (err) {
    if (err instanceof ArticleWriterError) {
      const status = err.code === "TIMEOUT" ? 504 : err.code === "NOT_CONFIGURED" ? 503 : 502;
      return noStore({ error: err.message, code: err.code }, { status });
    }
    console.error("[ai-write] Unexpected error:", err);
    return noStore({ error: "AI viết bài thất bại." }, { status: 500 });
  }
}
