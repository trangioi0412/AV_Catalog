/**
 * contentTranslate.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Client-safe helpers for "Dịch từ tiếng Việt": collect the texts of the
 * source fields (plain text and the text parts of content blocks), split them
 * into request-sized batches, and rebuild the target fields from the
 * translations. Images, spacers and kept Wix nodes (video, gallery…) are
 * copied as they are.
 */

import type { ContentBlock, FormValue, FormValues } from "./contentValues";

export interface TranslationPlan {
  /** Request key → Vietnamese text (only non-empty texts). */
  texts: Record<string, string>;
  /** Builds the target fields from request key → English text. */
  build: (translated: Record<string, string>) => Record<string, FormValue>;
}

const SEP = "|";

/**
 * `map`: target field key → source field key. String fields translate as a
 * whole; block fields translate each block's text, caption and alt text.
 */
export function planTranslation(map: Record<string, string>, values: FormValues, idPrefix: string): TranslationPlan {
  const texts: Record<string, string> = {};
  const add = (key: string, text: string | undefined) => {
    if (text && text.trim()) texts[key] = text;
  };

  for (const [target, source] of Object.entries(map)) {
    const v = values[source];
    if (typeof v === "string") add(target, v);
    else if (Array.isArray(v)) {
      (v as ContentBlock[]).forEach((b, i) => {
        if (b.kind === "paragraph" || b.kind === "heading") add([target, i, "text"].join(SEP), b.text);
        if (b.kind === "image") {
          add([target, i, "caption"].join(SEP), b.caption);
          add([target, i, "alt"].join(SEP), b.alt);
        }
      });
    }
  }

  const build = (translated: Record<string, string>) => {
    const pick = (key: string, original: string | undefined) => (key in translated ? translated[key] : original);
    const out: Record<string, FormValue> = {};
    for (const [target, source] of Object.entries(map)) {
      const v = values[source];
      if (typeof v === "string") out[target] = pick(target, v) ?? "";
      else if (Array.isArray(v)) {
        out[target] = (v as ContentBlock[]).map((b, i): ContentBlock => {
          const key = (part: string) => [target, i, part].join(SEP);
          const copy: ContentBlock = { ...b, id: `${idPrefix}${i.toString(36)}` };
          if (b.kind === "paragraph" || b.kind === "heading") copy.text = pick(key("text"), b.text);
          if (b.kind === "image") {
            copy.caption = pick(key("caption"), b.caption);
            copy.alt = pick(key("alt"), b.alt);
          }
          return copy;
        });
      }
    }
    return out;
  };

  return { texts, build };
}

/** Splits texts into batches of at most `maxFields` entries and about `maxChars` characters. */
export function batchTexts(texts: Record<string, string>, maxFields = 4, maxChars = 2500): Record<string, string>[] {
  const batches: Record<string, string>[] = [];
  let current: Record<string, string> = {};
  let count = 0;
  let chars = 0;
  for (const [key, text] of Object.entries(texts)) {
    if (count > 0 && (count >= maxFields || chars + text.length > maxChars)) {
      batches.push(current);
      current = {};
      count = 0;
      chars = 0;
    }
    current[key] = text;
    count += 1;
    chars += text.length;
  }
  if (count > 0) batches.push(current);
  return batches;
}

/** The target fields already hold content (translating would overwrite it). */
export function targetsHaveContent(map: Record<string, string>, values: FormValues): boolean {
  return Object.keys(map).some((target) => {
    const v = values[target];
    if (typeof v === "string") return v.trim() !== "";
    if (Array.isArray(v)) {
      return (v as ContentBlock[]).some((b) => b.kind === "image" || b.kind === "embed" || !!b.text?.trim());
    }
    return false;
  });
}
