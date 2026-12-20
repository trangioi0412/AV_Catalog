/**
 * POST /api/content/ai-write
 * ─────────────────────────────────────────────────────────────────────────────
 * kind "post" (default): drafts a Tin tức post with the local Ollama model (see
 * articleWriter.ts), optionally from attached photos, and returns it as editor
 * blocks. kind "event": reads poster images / notes into event form values.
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
} from "@/lib/services/articleWriter";

export const runtime = "nodejs";
// One Ollama generation; a long article on a 9B model can take minutes.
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

function noStore(json: unknown, init?: ResponseInit) {
  const res = NextResponse.json(json, init);
  res.headers.set("Cache-Control", "no-store");
  return res;
}

export async function POST(req: NextRequest) {
  const denied = await authorizeRequest(req, "editor");
  if (denied) return denied;

  if (!isArticleWriterConfigured()) {
    return noStore({ error: "Chưa cấu hình Ollama (thiếu OLLAMA_BASE_URL).", code: "NOT_CONFIGURED" }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return noStore({ error: "Dữ liệu gửi lên không hợp lệ." }, { status: 400 });
  }
  const isEvent = (body as { kind?: unknown } | null)?.kind === "event";

  try {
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
