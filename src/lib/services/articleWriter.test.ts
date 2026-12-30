import { afterEach, describe, expect, it, vi } from "vitest";
import {
  articleToBlocks,
  buildArticlePrompt,
  buildEventPrompt,
  buildFieldsPrompt,
  getArticleWriterModel,
  getArticleWriterProvider,
  parseArticleResponse,
  parseEventResponse,
  parseFieldsResponse,
  writeFields,
  ArticleWriterError,
  type AiFieldSpec,
} from "./articleWriter";
import { blocksToRicos } from "@/lib/utils/contentValues";
import { aiFillFields, getContentForm } from "@/config/contentForms";

describe("AI writer provider", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("uses GPT with AV_WRITE_SECRET and the gpt-6.2-sol model by default", () => {
    vi.stubEnv("ARTICLE_AI_PROVIDER", "");
    vi.stubEnv("ARTICLE_AI_GPT_MODEL", "");
    vi.stubEnv("AV_WRITE_SECRET", "sk-test");
    expect(getArticleWriterProvider()).toBe("gpt");
    expect(getArticleWriterModel()).toBe("gpt-6.2-sol");
  });

  it("sends the writer key, model and images to OpenAI", async () => {
    vi.stubEnv("ARTICLE_AI_PROVIDER", "");
    vi.stubEnv("ARTICLE_AI_GPT_MODEL", "");
    vi.stubEnv("AV_WRITE_SECRET", "sk-writer");
    vi.stubEnv("CHATBOX_GPT_SECRET", "sk-chat");
    const fetchMock = vi.fn(async () =>
      Response.json({ choices: [{ message: { content: '{"title":"Phòng họp A"}' }, finish_reason: "stop" }] })
    );
    vi.stubGlobal("fetch", fetchMock);
    const values = await writeFields({
      module: "projects",
      moduleLabel: "Dự án",
      fields: [{ key: "title", label: "Tên dự án", type: "text" }],
      tone: "professional",
      notes: "Phòng họp cho khách hàng A",
      images: ["QUJD"],
    });
    expect(values).toEqual({ title: "Phòng họp A" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-writer");
    const sent = JSON.parse(init.body as string);
    expect(sent.model).toBe("gpt-6.2-sol");
    expect(sent.messages[0].content).toMatch(/JSON/);
    expect(sent.messages[1].content[1].image_url.url).toBe("data:image/jpeg;base64,QUJD");
  });
});

describe("fields (Giải pháp / Dịch vụ / Dự án)", () => {
  const fields: AiFieldSpec[] = [
    { key: "title", label: "Tên", type: "text", maxLength: 10 },
    { key: "describe", label: "Mô tả", type: "textarea" },
    { key: "keyOutcomes", label: "Kết quả", type: "richtext" },
  ];

  it("keeps known keys, flattens single-line fields, cuts to the limit", () => {
    const raw = JSON.stringify({
      title: "**Phòng họp**\nhybrid lớn",
      describe: "Đoạn 1.\n\n\n\nĐoạn 2.",
      keyOutcomes: "- Ý 1\n\n- Ý 2",
      other: "bỏ",
    });
    expect(parseFieldsResponse(raw, fields)).toEqual({
      title: "Phòng họp",
      describe: "Đoạn 1.\n\nĐoạn 2.",
      keyOutcomes: "Ý 1\nÝ 2",
    });
  });

  it("rejects answers with no usable field", () => {
    expect(() => parseFieldsResponse('{"title": ""}', fields)).toThrow(ArticleWriterError);
    expect(() => parseFieldsResponse("nope", fields)).toThrow(ArticleWriterError);
  });

  it("lists every field key in the prompt", () => {
    const prompt = buildFieldsPrompt({ module: "solutions", moduleLabel: "Giải pháp", fields, tone: "news", context: { "Lĩnh vực": "Giáo dục" } });
    for (const f of fields) expect(prompt).toContain(`"${f.key}"`);
    expect(prompt).toContain("Lĩnh vực: Giáo dục");
  });

  it("offers only the Vietnamese text fields, never the slug", () => {
    const keys = aiFillFields(getContentForm("services")!).map((f) => f.key);
    expect(keys).toContain("tongQuan");
    expect(keys).not.toContain("slug");
    expect(keys.some((k) => k.endsWith("En"))).toBe(false);
    expect(aiFillFields(getContentForm("projects")!, ["title"]).map((f) => f.key)).not.toContain("title");
  });
});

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

describe("events from a poster", () => {
  it("normalizes dates, trims text and drops an end before the start", () => {
    const d = parseEventResponse(
      JSON.stringify({
        title: "Hội thảo **AV** 2027",
        shortDescription: "Dòng 1\nDòng 2",
        dateText: "9h30 ngày 5/3/2027",
        startDate: "2027-03-05 09:30",
        endDate: "2027-03-04T17:00",
        locationName: "GEM Center",
        address: "",
      })
    );
    expect(d).toEqual({
      title: "Hội thảo AV 2027",
      shortDescription: "Dòng 1 Dòng 2",
      startDate: "2027-03-05T09:30",
      endDate: "",
      locationName: "GEM Center",
      address: "",
    });
  });

  it("accepts a bare date, rejects impossible ones and empty answers", () => {
    const d = parseEventResponse('{"title":"X","dateText":"30/2 - 1/3/2027","startDate":"2027-02-30T08:00","endDate":"2027-03-01"}');
    expect(d.startDate).toBe("");
    expect(d.endDate).toBe("2027-03-01T08:00");
    expect(() => parseEventResponse('{"title":"","startDate":"soon"}')).toThrow(/không đọc được/);
  });

  it("drops dates the poster does not state", () => {
    const d = parseEventResponse('{"title":"Expo","dateText":"","startDate":"2026-12-20T08:00","endDate":"2026-12-20T17:00"}');
    expect(d).toMatchObject({ title: "Expo", startDate: "", endDate: "" });
  });

  it("tells the model today's Vietnam date and mentions attached images", () => {
    const p = buildEventPrompt({ images: ["aGk="], notes: "Mở cửa 8h" }, new Date("2026-12-31T20:00:00Z"));
    expect(p).toContain("Hôm nay là 2027-01-01");
    expect(p).toContain("Có 1 ảnh đính kèm");
    expect(p).toContain("Mở cửa 8h");
  });

  it("lets images stand in for the topic of an article", () => {
    const p = buildArticlePrompt({ topic: "", tone: "news", length: "short", images: ["a", "b"] });
    expect(p).toContain("Có 2 ảnh đính kèm");
    expect(p).toContain("Tự xác định chủ đề bài viết từ ảnh");
    expect(p).not.toContain("Chủ đề:");
  });
});
