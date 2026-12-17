import { describe, expect, it } from "vitest";
import { articleToBlocks, buildArticlePrompt, parseArticleResponse, ArticleWriterError } from "./articleWriter";
import { blocksToRicos } from "@/lib/utils/contentValues";

describe("parseArticleResponse", () => {
  it("cleans markdown and splits paragraphs", () => {
    const raw = JSON.stringify({
      title: "## Phòng họp **hybrid**",
      excerpt: "Tóm tắt\nngắn.",
      sections: [
        { heading: "", paragraphs: ["Mở bài **quan trọng**.\n\nĐoạn hai."] },
        { heading: "### Lợi ích", paragraphs: ["- Ý một", "  "] },
        { heading: "", paragraphs: [] },
      ],
    });
    const d = parseArticleResponse("```json\n" + raw + "\n```");
    expect(d.title).toBe("Phòng họp hybrid");
    expect(d.excerpt).toBe("Tóm tắt ngắn.");
    expect(d.sections).toEqual([
      { heading: "", paragraphs: ["Mở bài quan trọng.", "Đoạn hai."] },
      { heading: "Lợi ích", paragraphs: ["Ý một"] },
    ]);
  });

  it("rejects invalid JSON and empty articles", () => {
    expect(() => parseArticleResponse("not json")).toThrow(ArticleWriterError);
    expect(() => parseArticleResponse('{"title":"x","excerpt":"","sections":[]}')).toThrow(/không trả về nội dung/);
    expect(() => parseArticleResponse("[]")).toThrow(ArticleWriterError);
  });
});

describe("articleToBlocks", () => {
  it("builds headings and paragraphs separated by spacers, valid for Ricos", () => {
    const blocks = articleToBlocks(
      {
        title: "T",
        excerpt: "E",
        sections: [
          { heading: "", paragraphs: ["Mở bài."] },
          { heading: "Phần 1", paragraphs: ["A.", "B."] },
        ],
      },
      "ai-"
    );
    expect(blocks.map((b) => b.kind)).toEqual([
      "paragraph",
      "spacer",
      "heading",
      "spacer",
      "paragraph",
      "spacer",
      "paragraph",
    ]);
    expect(blocks[2]).toMatchObject({ kind: "heading", level: 2, text: "Phần 1" });
    expect(new Set(blocks.map((b) => b.id)).size).toBe(blocks.length);

    const r = blocksToRicos(blocks);
    expect("doc" in r).toBe(true);
  });
});

describe("buildArticlePrompt", () => {
  it("includes the brief and omits empty optional parts", () => {
    const p = buildArticlePrompt({ topic: "Loa hội trường", notes: "Shure MXA920", tone: "news", length: "short", keywords: " " });
    expect(p).toContain("Chủ đề: Loa hội trường");
    expect(p).toContain("Shure MXA920");
    expect(p).not.toContain("Từ khoá SEO");
    expect(p).toContain("KHÔNG bịa");
  });
});
