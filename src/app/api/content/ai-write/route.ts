/**
 * POST /api/content/ai-write
 * ─────────────────────────────────────────────────────────────────────────────
 * Drafts a Tin tức post with the local Ollama model (see articleWriter.ts) and
 * returns it as editor blocks. Writes nothing to Wix: the client puts the
 * draft into the form, and the editor reviews and saves it as usual.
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
} from "@/lib/services/articleWriter";

export const runtime = "nodejs";
// One Ollama generation; a long article on a 9B model can take minutes.
export const maxDuration = 300; // Vercel Hobby plan max (1–300s)

const requestSchema = z.object({
  topic: z.string().trim().min(3).max(300),
  notes: z.string().max(6000).optional(),
  keywords: z.string().max(300).optional(),
  tone: z.enum(ARTICLE_TONES),
  length: z.enum(ARTICLE_LENGTHS),
});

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
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return noStore({ error: "Nhập chủ đề (ít nhất 3 ký tự) và kiểm tra lại các trường." }, { status: 400 });
  }

  try {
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
