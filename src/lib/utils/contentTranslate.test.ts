import { describe, expect, it } from "vitest";
import { batchTexts, planTranslation, targetsHaveContent } from "./contentTranslate";
import type { ContentBlock, FormValues } from "./contentValues";

const MAP = { titleEn: "title", contentEn: "content" };

describe("planTranslation", () => {
  const blocks: ContentBlock[] = [
    { id: "b0", kind: "heading", level: 2, text: "Giới thiệu" },
    { id: "b1", kind: "spacer" },
    { id: "b2", kind: "image", image: "wix:image://v1/x/x.jpg", caption: "Ảnh hội trường", alt: "" },
    { id: "b3", kind: "embed", label: "Video", raw: { type: "VIDEO" }, orig: "embed" },
    { id: "b4", kind: "paragraph", text: "  " },
  ];
  const values: FormValues = { title: "Tin mới", content: blocks, titleEn: "", contentEn: [] };

  it("collects only non-empty texts", () => {
    expect(planTranslation(MAP, values, "t-").texts).toEqual({
      titleEn: "Tin mới",
      "contentEn|0|text": "Giới thiệu",
      "contentEn|2|caption": "Ảnh hội trường",
    });
  });

  it("rebuilds blocks with new ids, translated texts and untouched media", () => {
    const { build } = planTranslation(MAP, values, "t-");
    const out = build({ titleEn: "New post", "contentEn|0|text": "Introduction", "contentEn|2|caption": "Hall photo" });
    expect(out.titleEn).toBe("New post");
    const en = out.contentEn as ContentBlock[];
    expect(en.map((b) => b.id)).toEqual(["t-0", "t-1", "t-2", "t-3", "t-4"]);
    expect(en[0]).toMatchObject({ kind: "heading", level: 2, text: "Introduction" });
    expect(en[2]).toMatchObject({ image: "wix:image://v1/x/x.jpg", caption: "Hall photo", alt: "" });
    expect(en[3]).toMatchObject({ kind: "embed", raw: { type: "VIDEO" }, orig: "embed" });
    expect(blocks[0].id).toBe("b0");
  });
});

describe("batchTexts", () => {
  it("splits by field count and size", () => {
    const texts = { a: "x".repeat(10), b: "y".repeat(10), c: "z".repeat(30), d: "w" };
    expect(batchTexts(texts, 2, 25).map((b) => Object.keys(b))).toEqual([["a", "b"], ["c"], ["d"]]);
    expect(batchTexts({})).toEqual([]);
  });
});

describe("targetsHaveContent", () => {
  it("ignores empty text and spacers", () => {
    expect(targetsHaveContent(MAP, { titleEn: " ", contentEn: [{ id: "s", kind: "spacer" }] })).toBe(false);
    expect(targetsHaveContent(MAP, { titleEn: "", contentEn: [{ id: "p", kind: "paragraph", text: "Hi" }] })).toBe(true);
  });
});
