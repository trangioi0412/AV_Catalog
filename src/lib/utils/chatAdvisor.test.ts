import { describe, expect, it } from "vitest";
import {
  composeAdvisorReply,
  mentionsPrice,
  parseAdvisorAnswer,
  parseAdvisorQuery,
  toTurns,
  unknownCodes,
} from "./chatAdvisor";
import { buildProductIndex, compactCode, foldText, searchProducts, type ProductDoc } from "./productSearch";

const product = (over: Partial<ProductDoc>): ProductDoc => ({
  id: "p1",
  code: "IWS1608F2-8P-M12",
  title: "IWS1608F2-8P-M12 8 Gigabit M12 ports industrial POE switch",
  brand: "Acme",
  category: "Industrial Poe Switch",
  series: "",
  summary: "Bộ chuyển mạch PoE công nghiệp ngoài trời.",
  features: "8 cổng M12 10/100/1000TX\n2 cổng quang LC",
  specs: [
    { label: "Giao diện mạng", value: "8 cổng M12, tốc độ 10/100/1000M; 2 cổng LC quang" },
    { label: "Cấp bảo vệ", value: "IP67" },
  ],
  url: "https://www.avs-tek.vn/san-pham/chi-tiet/iws1608f2",
  ...over,
});

const CATALOG: ProductDoc[] = [
  product({}),
  product({
    id: "p2",
    code: "DS-2CD2143G2-I",
    title: "4MP AcuSense Fixed Dome Network Camera",
    category: "IP Camera",
    summary: "Camera IP dome 4MP.",
    features: "Hồng ngoại 30m",
    specs: [{ label: "Độ phân giải", value: "2688 × 1520" }],
    url: "",
  }),
  product({
    id: "p3",
    code: "SG1008P",
    title: "8-Port Gigabit Desktop Switch with 4 PoE+ Ports",
    category: "Unmanaged Switch",
    summary: "Switch để bàn.",
    features: "4 cổng PoE+",
    specs: [{ label: "Cổng", value: "8 cổng RJ45 Gigabit" }],
  }),
];

describe("foldText / compactCode", () => {
  it("drops Vietnamese accents and punctuation", () => {
    expect(foldText("Bộ chuyển mạch Đa năng!")).toBe("bo chuyen mach da nang");
    expect(compactCode("iws1608f2 8p-m12")).toBe("iws1608f28pm12");
  });
});

describe("searchProducts", () => {
  const index = buildProductIndex(CATALOG);

  it("puts an exactly named model code first, however it is typed", () => {
    const hits = searchProducts(index, { codes: ["iws1608f2 8p m12"], terms: [] });
    expect(hits[0].doc.id).toBe("p1");
  });

  it("finds products from accent-free Vietnamese and English need words", () => {
    const hits = searchProducts(index, { codes: [], terms: ["camera", "dome", "hong ngoai"] });
    expect(hits[0].doc.id).toBe("p2");
  });

  it("ranks the product matching more of the needs higher", () => {
    const hits = searchProducts(index, { codes: [], terms: ["switch", "poe", "ngoài trời", "công nghiệp"] });
    expect(hits.map((h) => h.doc.id).slice(0, 2)).toEqual(["p1", "p3"]);
  });

  it("returns nothing for an empty query or unknown words", () => {
    expect(searchProducts(index, { codes: [], terms: [] })).toEqual([]);
    expect(searchProducts(index, { codes: [], terms: ["máy pha cà phê"] })).toEqual([]);
  });
});

describe("toTurns", () => {
  it("keeps visible text, oldest first, and drops internal notes", () => {
    const turns = toTurns([
      { id: "1", direction: "in", createdDate: null, sequence: "1", parts: [{ kind: "text", text: "Cần switch PoE" }], preview: "", internal: false },
      { id: "2", direction: "out", createdDate: null, sequence: "2", parts: [{ kind: "text", text: "note" }], preview: "", internal: true },
      { id: "3", direction: "out", createdDate: null, sequence: "3", parts: [], preview: "Dạ anh cần mấy cổng?", internal: false },
    ]);
    expect(turns).toEqual([
      { from: "customer", text: "Cần switch PoE" },
      { from: "business", text: "Dạ anh cần mấy cổng?" },
    ]);
  });
});

describe("parseAdvisorQuery", () => {
  it("reads the model's search request", () => {
    const q = parseAdvisorQuery('{"intent":"product","codes":["SG1008P"],"terms":["switch","poe"],"language":"vi"}');
    expect(q).toEqual({ intent: "product", codes: ["SG1008P"], terms: ["switch", "poe"], language: "vi" });
  });

  it("falls back to a hand-off intent on unreadable output", () => {
    expect(parseAdvisorQuery("not json").intent).toBe("other");
  });
});

describe("mentionsPrice", () => {
  it("flags figures with a currency", () => {
    expect(mentionsPrice("Giá 12.500.000đ")).toBe(true);
    expect(mentionsPrice("khoảng 3 triệu đồng")).toBe(true);
    expect(mentionsPrice("chỉ $120")).toBe(true);
    expect(mentionsPrice("120 USD")).toBe(true);
  });

  it("does not take specifications for prices", () => {
    expect(mentionsPrice("Hỗ trợ 4K, 16,7 triệu màu")).toBe(false);
    expect(mentionsPrice("giá treo 2 màn hình, 8 đường vào")).toBe(false);
  });
});

describe("unknownCodes", () => {
  it("accepts codes and spec values present in the products", () => {
    expect(unknownCodes("IWS1608F2-8P-M12 có 8 cổng M12 tốc độ 10/100/1000M, chuẩn IP67", CATALOG.slice(0, 1))).toEqual([]);
  });

  it("reports a model code the products do not contain", () => {
    expect(unknownCodes("Anh có thể dùng IES-3080 thay thế", CATALOG.slice(0, 1))).toEqual(["IES-3080"]);
  });
});

describe("parseAdvisorAnswer", () => {
  const given = CATALOG.slice(0, 2);

  it("keeps an answer and only the product ids that were given", () => {
    const a = parseAdvisorAnswer(
      JSON.stringify({ action: "answer", reply: "Anh tham khảo IWS1608F2-8P-M12, chuẩn IP67.", productIds: ["p1", "zzz"], reason: "khớp" }),
      given
    );
    expect(a).toEqual({ action: "answer", reply: "Anh tham khảo IWS1608F2-8P-M12, chuẩn IP67.", productIds: ["p1"], reason: "khớp" });
  });

  it("hands off when the reply states a price", () => {
    const a = parseAdvisorAnswer(JSON.stringify({ action: "answer", reply: "Giá 5.000.000 đ", productIds: [], reason: "" }), given);
    expect(a.action).toBe("handoff");
  });

  it("hands off when the reply names a code outside the products", () => {
    const a = parseAdvisorAnswer(JSON.stringify({ action: "answer", reply: "Dùng XYZ-9000 nhé", productIds: [], reason: "" }), given);
    expect(a.action).toBe("handoff");
    expect(a.reason).toContain("XYZ-9000");
  });

  it("hands off on unreadable output or an empty reply", () => {
    expect(parseAdvisorAnswer("{", given).action).toBe("handoff");
    expect(parseAdvisorAnswer(JSON.stringify({ action: "answer", reply: " ", productIds: [], reason: "" }), given).action).toBe("handoff");
  });
});

describe("composeAdvisorReply", () => {
  it("adds the products' names and links from the database, then the AI signature", () => {
    const text = composeAdvisorReply("Dạ anh tham khảo mẫu sau.", CATALOG.slice(0, 1), "vi");
    expect(text).toContain("Sản phẩm gợi ý:\n• IWS1608F2-8P-M12 – IWS1608F2-8P-M12 8 Gigabit");
    expect(text).toContain("https://www.avs-tek.vn/san-pham/chi-tiet/iws1608f2");
    expect(text.endsWith("liên hệ thêm nếu cần.)")).toBe(true);
  });
});
