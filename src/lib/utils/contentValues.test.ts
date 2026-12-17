import { describe, it, expect } from "vitest";
import type { FormField } from "@/config/contentForms";
import {
  convertFields,
  fromFormValue,
  htmlToText,
  isoToVnLocal,
  blocksToRicos,
  parseWixImage,
  ricosToBlocks,
  textToHtml,
  toFormValue,
  type ContentBlock,
  vnLocalToIso,
} from "./contentValues";

const f = (type: FormField["type"], extra: Partial<FormField> = {}): FormField => ({ key: "k", label: "K", type, ...extra });

describe("HTML text", () => {
  it("round-trips plain paragraphs through HTML, escaping markup", () => {
    expect(textToHtml("Dòng 1\n\n<b>x</b> & y")).toBe("<p>Dòng 1</p><p>&lt;b&gt;x&lt;/b&gt; &amp; y</p>");
    expect(htmlToText("<p>Dòng 1</p><p>&lt;b&gt; &amp;&nbsp;y</p>")).toBe("Dòng 1\n<b> & y");
  });

});

describe("Blog content blocks", () => {
  const text = (t: string, decorations: unknown[] = []) => ({ type: "TEXT", id: "", nodes: [], textData: { text: t, decorations } });
  const bold = { type: "BOLD", fontWeightValue: 700 };
  const link = { type: "LINK", linkData: { link: { url: "https://avs-tek.vn", target: "BLANK" } } };
  const doc = {
    nodes: [
      { type: "PARAGRAPH", id: "p1", nodes: [text("Mở đầu")], paragraphData: { textStyle: { textAlignment: "CENTER" } } },
      { type: "PARAGRAPH", id: "s1", nodes: [], paragraphData: {} },
      { type: "PARAGRAPH", id: "p2", nodes: [text("Email: ", [bold]), text("info@x.vn", [link])], paragraphData: {} },
      { type: "HEADING", id: "h1", nodes: [text("Liên hệ", [bold])], headingData: { level: 2 } },
      {
        type: "IMAGE",
        id: "i1",
        nodes: [],
        imageData: { containerData: { alignment: "CENTER" }, image: { src: { id: "7d_a~mv2.jpg" }, width: 2560, height: 1440 }, altText: "Gian hàng" },
      },
      { type: "VIDEO", id: "v1", nodes: [{ type: "CAPTION", nodes: [text("Clip")] }], videoData: {} },
    ],
  };

  it("maps Ricos nodes to blocks", () => {
    const blocks = ricosToBlocks(doc);
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "spacer", "paragraph", "heading", "image", "embed"]);
    expect(blocks[0]).toMatchObject({ text: "Mở đầu", formatted: false });
    expect(blocks[2]).toMatchObject({ text: "Email: info@x.vn", formatted: true });
    expect(blocks[3]).toMatchObject({ level: 2, text: "Liên hệ", formatted: false });
    expect(blocks[4]).toMatchObject({ image: "wix:image://v1/7d_a~mv2.jpg/7d_a~mv2.jpg#originWidth=2560&originHeight=1440", alt: "Gian hàng" });
    expect(blocks[5]).toMatchObject({ label: "Video", preview: "Clip" });
  });

  it("writes unedited blocks back byte for byte", () => {
    const out = blocksToRicos(ricosToBlocks(doc));
    expect(out).toEqual({ doc });
  });

  it("rebuilds edited blocks, keeping a single run's style and node settings", () => {
    const blocks = ricosToBlocks(doc);
    blocks[0] = { ...blocks[0], text: "Dòng 1\nDòng 2" };
    blocks[3] = { ...blocks[3], text: "Liên hệ AVS" };
    blocks[4] = { ...blocks[4], caption: "Techmart 2026" };
    const out = blocksToRicos(blocks);
    if (!("doc" in out)) throw new Error(out.error);
    const [p1, p1b, , , h, img] = out.doc.nodes;
    expect(p1).toEqual({ type: "PARAGRAPH", id: "p1", nodes: [text("Dòng 1")], paragraphData: { textStyle: { textAlignment: "CENTER" } } });
    expect(p1b).toMatchObject({ type: "PARAGRAPH", nodes: [text("Dòng 2")] });
    expect(h).toMatchObject({ type: "HEADING", id: "h1", nodes: [text("Liên hệ AVS", [bold])], headingData: { level: 2 } });
    expect(img).toMatchObject({
      type: "IMAGE",
      id: "i1",
      nodes: [{ type: "CAPTION", nodes: [text("Techmart 2026")] }],
      imageData: { containerData: { alignment: "CENTER" }, image: { src: { id: "7d_a~mv2.jpg" }, width: 2560, height: 1440 }, altText: "Gian hàng" },
    });
  });

  it("builds new image blocks and rejects images without a file or size", () => {
    const fresh: ContentBlock[] = [
      { id: "n1", kind: "image", image: "wix:image://v1/new~mv2.png/new.png#originWidth=800&originHeight=600", caption: "", alt: "" },
      { id: "n2", kind: "spacer" },
    ];
    const out = blocksToRicos(fresh);
    expect(out).toEqual({
      doc: {
        nodes: [
          {
            type: "IMAGE",
            nodes: [],
            imageData: {
              containerData: { width: { size: "CONTENT" }, alignment: "CENTER", textWrap: true },
              image: { src: { id: "new~mv2.png" }, width: 800, height: 600 },
            },
          },
          { type: "PARAGRAPH", nodes: [], paragraphData: {} },
        ],
      },
    });
    expect(blocksToRicos([{ id: "x", kind: "image", image: "" }])).toEqual({ error: expect.stringMatching(/chưa có ảnh/) });
    expect(blocksToRicos([{ id: "x", kind: "image", image: "https://static.wixstatic.com/media/a.jpg" }])).toEqual({
      error: expect.stringMatching(/thiếu kích thước/),
    });
  });

  it("validates a required blocks field through fromFormValue", () => {
    expect(fromFormValue(f("blocks", { required: true }), [{ id: "s", kind: "spacer" }]).error).toBe("Bắt buộc nhập.");
    expect(fromFormValue(f("blocks"), [{ id: "p", kind: "paragraph", text: "Hi" }]).value).toMatchObject({ nodes: [{ type: "PARAGRAPH" }] });
  });
});

describe("Vietnam time", () => {
  it("converts ISO UTC to datetime-local in UTC+7 and back", () => {
    expect(isoToVnLocal("2026-12-31T20:30:00.000Z")).toBe("2027-01-01T03:30");
    expect(vnLocalToIso("2027-01-01T03:30")).toBe("2026-12-31T20:30:00.000Z");
    expect(vnLocalToIso("01/01/2027")).toBeNull();
  });
});

describe("parseWixImage", () => {
  it("parses wix:image URIs with origin size, event image URIs and static URLs", () => {
    expect(parseWixImage("wix:image://v1/ab_c~mv2.jpg/name.jpg#originWidth=800&originHeight=600")).toEqual({
      id: "ab_c~mv2.jpg",
      url: "https://static.wixstatic.com/media/ab_c~mv2.jpg",
      width: 800,
      height: 600,
    });
    expect(parseWixImage("image://v1/x~mv2.png/1600_900/x.png")?.id).toBe("x~mv2.png");
    expect(parseWixImage("https://static.wixstatic.com/media/y~mv2.webp/v1/fill/w_10/y.webp")?.id).toBe("y~mv2.webp");
    expect(parseWixImage("https://example.com/a.png")).toBeNull();
  });
});

describe("form value conversion", () => {
  it("validates required text and max length", () => {
    expect(fromFormValue(f("text", { required: true }), "  ").error).toBe("Bắt buộc nhập.");
    expect(fromFormValue(f("text", { maxLength: 3 }), "abcd").error).toMatch(/Tối đa 3/);
    expect(fromFormValue(f("text"), "  ok ")).toEqual({ value: "ok" });
    expect(fromFormValue(f("text"), "")).toEqual({ value: null });
  });

  it("converts numbers, URLs and images", () => {
    expect(fromFormValue(f("number"), "1,5")).toEqual({ value: 1.5 });
    expect(fromFormValue(f("number"), "abc").error).toBeDefined();
    expect(fromFormValue(f("url"), "ftp://x").error).toBeDefined();
    expect(fromFormValue(f("image"), "wix:image://v1/a~mv2.jpg/a.jpg").value).toBe("wix:image://v1/a~mv2.jpg/a.jpg");
    expect(fromFormValue(f("image"), "http://insecure/a.jpg").error).toBeDefined();
  });

  it("drops empty spec rows and requires a label on the rest", () => {
    expect(fromFormValue(f("specs"), [{ label: " Nguồn ", value: " 12V " }, { label: "", value: "" }])).toEqual({
      value: [{ label: "Nguồn", value: "12V" }],
    });
    expect(fromFormValue(f("specs"), [{ label: "", value: "x" }]).error).toBeDefined();
  });

  it("stores faqJson as a JSON string and reads it back", () => {
    const rows = [{ question: "Q?", answer: "A." }];
    const out = fromFormValue(f("faqJson"), rows);
    expect(out.value).toBe(JSON.stringify(rows));
    expect(toFormValue(f("faqJson"), out.value)).toEqual(rows);
    expect(fromFormValue(f("faq"), [{ question: "Q?", answer: "" }]).error).toBeDefined();
  });

  it("reads rich text, dates and images from Wix values", () => {
    expect(toFormValue(f("richtext"), "<p>a</p><p>b</p>")).toBe("a\nb");
    expect(toFormValue(f("datetime"), "2026-01-01T00:00:00Z")).toBe("2026-01-01T07:00");
    expect(toFormValue(f("image"), { url: "https://x/y.png" })).toBe("https://x/y.png");
    expect(toFormValue(f("boolean"), undefined)).toBe(false);
  });

  it("converts only the requested keys and reports their errors", () => {
    const fields = [f("text", { key: "a", required: true }), f("number", { key: "b" })];
    expect(convertFields(fields, { a: "", b: "2" }, ["b"])).toEqual({ values: { b: 2 }, errors: {} });
    expect(convertFields(fields, { a: "", b: "2" }, ["a", "b"]).errors).toEqual({ a: "Bắt buộc nhập." });
  });
});
