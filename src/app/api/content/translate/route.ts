/**
 * POST /api/content/translate
 * ─────────────────────────────────────────────────────────────────────────────
 * Vietnamese → English for the editor's "Dịch từ tiếng Việt" button (English
 * half of a news article or item). Translates a small batch of text fields with
 * GPT on the content writer's key (AV_WRITE_SECRET, model ARTICLE_AI_GPT_MODEL,
 * default gpt-6.2-sol); without that key, with the configured translation
 * provider (translationProvider.ts). The client splits a whole article into
 * batches so one request stays well under the 300s limit. Writes nothing; the
 * result only fills the form.
 *
 * Editor role. `proxy.ts` excludes `/api/*` from its route protection, so the
 * session is re-checked here.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authorizeRequest } from "@/lib/auth/guard";
import { getWriterOpenAi } from "@/lib/services/articleWriter";
import {
  createOpenAiTranslationProvider,
  getTranslationProvider,
  TranslationProviderError,
} from "@/lib/services/translationProvider";

export const runtime = "nodejs";
export const maxDuration = 300; // Vercel Hobby plan max (1–300s)

const MAX_FIELDS = 8;
const MAX_FIELD_CHARS = 6000;
const MAX_TOTAL_CHARS = 12000;

const requestSchema = z.object({
  fields: z
    .record(z.string().min(1).max(200), z.string().max(MAX_FIELD_CHARS))
    .refine((f) => Object.keys(f).length >= 1 && Object.keys(f).length <= MAX_FIELDS, "1–8 fields")
    .refine((f) => Object.values(f).reduce((n, s) => n + s.length, 0) <= MAX_TOTAL_CHARS, "too long"),
});

function noStore(json: unknown, init?: ResponseInit) {
  const res = NextResponse.json(json, init);
  res.headers.set("Cache-Control", "no-store");
  return res;
}

export async function POST(req: NextRequest) {
  const denied = await authorizeRequest(req, "editor");
  if (denied) return denied;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return noStore({ error: "Dữ liệu gửi lên không hợp lệ." }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return noStore({ error: "Đoạn cần dịch quá dài hoặc không hợp lệ." }, { status: 400 });

  const fields = Object.fromEntries(Object.entries(parsed.data.fields).filter(([, v]) => v.trim()));
  if (Object.keys(fields).length === 0) return noStore({ fields: {}, warnings: [] });

  try {
    const writer = getWriterOpenAi();
    const provider = writer ? createOpenAiTranslationProvider(writer.apiKey, writer.model) : getTranslationProvider();
    const result = await provider.translate({ fields, sourceLocale: "vi", targetLocale: "en" });
    return noStore({ fields: result.fields, warnings: result.warnings });
  } catch (err) {
    if (err instanceof TranslationProviderError) {
      const status = err.code === "NOT_CONFIGURED" ? 503 : err.code === "TIMEOUT" ? 504 : err.code === "RATE_LIMITED" ? 429 : 502;
      return noStore({ error: `Dịch thất bại: ${err.message}`, code: err.code }, { status });
    }
    console.error("[content/translate] Unexpected error:", err);
    return noStore({ error: "Dịch thất bại." }, { status: 500 });
  }
}
