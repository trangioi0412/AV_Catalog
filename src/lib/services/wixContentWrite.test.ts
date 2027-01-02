import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/wix/server-client", () => {
  class WixServerClientError extends Error {
    constructor(
      message: string,
      readonly status: number,
      readonly code: string
    ) {
      super(message);
    }
  }
  return { wixDataFetch: vi.fn(), wixApiFetch: vi.fn(), WixServerClientError };
});

import { wixApiFetch, wixDataFetch, WixServerClientError } from "@/lib/wix/server-client";
import { getContentModule } from "@/config/contentModules";
import type { FormValues } from "@/lib/utils/contentValues";
import {
  ContentWriteError,
  changePublishState,
  deleteItem,
  getEditableItem,
  newItemValues,
  saveItem,
} from "./wixContentWrite";

const data = vi.mocked(wixDataFetch);
const api = vi.mocked(wixApiFetch);
const mod = (key: string) => getContentModule(key)!;

beforeEach(() => {
  data.mockReset();
  api.mockReset();
  vi.unstubAllEnvs();
});

describe("Popup thông báo (CMS DATETIME fields)", () => {
  const img = "wix:image://v1/p~mv2.png/p.png#originWidth=1920&originHeight=1080";

  it("writes dates as { $date } in UTC and reads them back in Vietnam time", async () => {
    data.mockResolvedValue({ dataItem: { id: "pop-1" } });
    await saveItem(
      mod("popups"),
      null,
      { ...newItemValues(mod("popups")), title: "Tết", anhVi: img, batDau: "2026-12-31T00:00", ketThuc: "2027-01-02T23:59" },
      [],
      false
    );
    const body = data.mock.calls[0][1] as { dataCollectionId: string; dataItem: { data: Record<string, unknown> } };
    expect(body.dataCollectionId).toBe("popup_thong_bao");
    expect(body.dataItem.data).toMatchObject({
      title: "Tết",
      batTat: true,
      anhVi: img,
      batDau: { $date: "2026-12-30T17:00:00.000Z" },
      ketThuc: { $date: "2027-01-02T16:59:00.000Z" },
    });
    expect(body.dataItem.data).not.toHaveProperty("linkEn");

    data.mockReset();
    data.mockResolvedValue({ dataItem: { data: { title: "Tết", batDau: { $date: "2026-12-30T17:00:00Z" } } } });
    const item = await getEditableItem(mod("popups"), "pop-1", "");
    expect(item.values.batDau).toBe("2026-12-31T00:00");
    expect(item.values.ketThuc).toBe("");
  });

  it("patches a changed date as { $date } and rejects an end before the start", async () => {
    data.mockResolvedValue({});
    await saveItem(mod("popups"), "pop-1", { batDau: "2027-01-01T08:00", ketThuc: "" }, ["batDau"], false);
    expect(data.mock.calls[0][1]).toMatchObject({
      patch: { fieldModifications: [{ fieldPath: "batDau", action: "SET_FIELD", setFieldOptions: { value: { $date: "2027-01-01T01:00:00.000Z" } } }] },
    });

    data.mockReset();
    const err = await saveItem(mod("popups"), "pop-1", { batDau: "2027-01-02T08:00", ketThuc: "2027-01-01T08:00" }, ["ketThuc"], false).catch(
      (e) => e
    );
    expect(err).toBeInstanceOf(ContentWriteError);
    expect(err.fieldErrors).toEqual({ ketThuc: "Phải sau thời điểm bắt đầu." });
    expect(data).not.toHaveBeenCalled();
  });
});

describe("CMS collections", () => {
  it("patches only changed fields: SET_FIELD for values, REMOVE_FIELD for cleared ones", async () => {
    data.mockResolvedValue({});
    await saveItem(mod("projects"), "p1", { title: "Mới", location: "", stt: "3", describe: "ignored" }, ["title", "location", "stt", "bogus"], false);
    expect(data).toHaveBeenCalledWith(
      "items/p1",
      {
        dataCollectionId: "project",
        patch: {
          dataItemId: "p1",
          fieldModifications: [
            { fieldPath: "title", action: "SET_FIELD", setFieldOptions: { value: "Mới" } },
            { fieldPath: "location", action: "REMOVE_FIELD" },
            { fieldPath: "stt", action: "SET_FIELD", setFieldOptions: { value: 3 } },
          ],
        },
      },
      "PATCH"
    );
  });

  it("creates with every field validated and empty fields left out", async () => {
    data.mockResolvedValue({ dataItem: { id: "new-1" } });
    const values: FormValues = { ...newItemValues(mod("solutions")), stackName: "Hội trường" };
    expect(values.isActive).toBe(true);
    const { id } = await saveItem(mod("solutions"), null, values, [], false);
    expect(id).toBe("new-1");
    expect(data).toHaveBeenCalledWith("items", {
      dataCollectionId: "compatibilityStacks",
      dataItem: { data: { stackName: "Hội trường", isActive: true } },
    });
  });

  it("rejects invalid values with field errors before calling Wix", async () => {
    const err = await saveItem(mod("products"), null, newItemValues(mod("products")), [], false).catch((e) => e);
    expect(err).toBeInstanceOf(ContentWriteError);
    expect(err.fieldErrors).toEqual({ title: "Bắt buộc nhập." });
    expect(data).not.toHaveBeenCalled();
  });

  it("refuses publish on collections without a draft state", async () => {
    await expect(saveItem(mod("brands"), "b1", {}, [], true)).rejects.toThrow(/không có chế độ public/);
  });

  it("deletes by id and collection", async () => {
    data.mockResolvedValue({});
    await deleteItem(mod("brands"), "b 1");
    expect(data).toHaveBeenCalledWith("items/b%201?dataCollectionId=brand", undefined, "DELETE");
  });

  it("explains a permission failure in Vietnamese", async () => {
    data.mockRejectedValue(new WixServerClientError("Wix Data API error 403 for items: PERMISSION_DENIED", 403, "UPSTREAM_ERROR"));
    await expect(deleteItem(mod("projects"), "p1")).rejects.toThrow(/API key Wix chưa có quyền Wix Data/);
  });

  it("loads an item into form values with its site URL", async () => {
    data.mockResolvedValue({
      dataItem: {
        data: { title: "Dự án A", stt: 2, "link-copy-of-project-title": "/du-an/a", image: "wix:image://v1/a~mv2.jpg/a.jpg" },
      },
    });
    const item = await getEditableItem(mod("projects"), "p1", "https://site.vn");
    expect(item).toMatchObject({ id: "p1", title: "Dự án A", url: "https://site.vn/du-an/a", status: null });
    expect(item.values).toMatchObject({ title: "Dự án A", stt: "2", location: "", image: "wix:image://v1/a~mv2.jpg/a.jpg" });
  });
});

describe("Blog (vi/en pairs)", () => {
  type Post = { id: string; language?: string; translationId?: string; status?: string; title?: string; excerpt?: string; memberId?: string; richContent?: unknown; url?: unknown; hasUnpublishedChanges?: boolean; media?: unknown };

  /** In-memory Wix Blog: answers the calls blog code makes. */
  function fakeBlog(posts: Post[]) {
    api.mockImplementation(async (path: string, method?: string) => {
      const get = path.match(/^blog\/v3\/draft-posts\/([^/?]+)\?/);
      if (get && method === "GET") return { draftPost: posts.find((p) => p.id === decodeURIComponent(get[1])) };
      if (path === "blog/v3/draft-posts/query") {
        const body = api.mock.calls[api.mock.calls.length - 1][2] as { query: { filter?: { translationId?: string } } };
        const tr = body.query.filter?.translationId;
        return { draftPosts: tr ? posts.filter((p) => p.translationId === tr) : posts };
      }
      if (path === "blog/v3/draft-posts" && method === "POST") return { draftPost: { id: "new-vi" } };
      if (path.startsWith("blog/v3/multilingual/draft/")) return { draftPost: { id: "new-en" } };
      return {};
    });
  }

  const calls = () => api.mock.calls.map((c) => `${c[1]} ${c[0]}`);
  const bodyOf = (method: string, path: string) =>
    api.mock.calls.find((c) => c[1] === method && c[0] === path)?.[2] as Record<string, unknown> | undefined;

  const pair: Post[] = [
    { id: "vi1", language: "vi", translationId: "t1", status: "PUBLISHED", title: "Tin", excerpt: "Tóm tắt", richContent: { nodes: [{ type: "VIDEO" }] }, url: { base: "https://s", path: "/post/tin" } },
    { id: "en1", language: "en", translationId: "t1", status: "PUBLISHED", title: "News", excerpt: "Summary" },
  ];

  it("creates the Vietnamese post, then its English translation, both as drafts", async () => {
    vi.stubEnv("WIX_BLOG_MEMBER_ID", "member-1");
    fakeBlog([]);
    const res = await saveItem(
      mod("news"),
      null,
      {
        ...newItemValues(mod("news")),
        title: "Tin mới",
        titleEn: "New post",
        coverImage: "wix:image://v1/c~mv2.jpg/c.jpg#originWidth=1200&originHeight=630",
        content: [
          { id: "a", kind: "paragraph", text: "Đoạn 1" },
          { id: "s", kind: "spacer" },
          { id: "i", kind: "image", image: "wix:image://v1/x~mv2.jpg/x.jpg#originWidth=800&originHeight=600", caption: "Ảnh", alt: "" },
        ],
        contentEn: [{ id: "e", kind: "paragraph", text: "Paragraph 1" }],
      },
      [],
      false
    );
    expect(res).toEqual({ id: "new-vi" });
    expect(calls()).toEqual(["POST blog/v3/draft-posts", "POST blog/v3/multilingual/draft/new-vi", "PATCH blog/v3/draft-posts/new-en"]);

    const { draftPost, publish } = bodyOf("POST", "blog/v3/draft-posts") as { draftPost: Record<string, unknown>; publish: boolean };
    expect(publish).toBe(false);
    expect(draftPost).toMatchObject({ title: "Tin mới", language: "vi", memberId: "member-1" });
    const nodes = (draftPost.richContent as { nodes: { type: string }[] }).nodes;
    expect(nodes.map((n) => n.type)).toEqual(["PARAGRAPH", "PARAGRAPH", "IMAGE"]);
    expect(nodes[2]).toMatchObject({ imageData: { image: { src: { id: "x~mv2.jpg" }, width: 800, height: 600 } } });
    expect(draftPost.media).toMatchObject({ wixMedia: { image: { id: "c~mv2.jpg", width: 1200, height: 630 } }, displayed: true });

    expect(bodyOf("POST", "blog/v3/multilingual/draft/new-vi")).toEqual({ language: "en" });
    const en = bodyOf("PATCH", "blog/v3/draft-posts/new-en") as { draftPost: Record<string, unknown>; action: string };
    expect(en.action).toBe("UPDATE");
    expect(en.draftPost).toMatchObject({ title: "New post", excerpt: "" });
    // No English cover given: the copy keeps the Vietnamese cover Wix copied over.
    expect(en.draftPost).not.toHaveProperty("media");
    expect((en.draftPost.richContent as { nodes: unknown[] }).nodes).toHaveLength(1);
  });

  it("gives the English post its own cover when one is set", async () => {
    vi.stubEnv("WIX_BLOG_MEMBER_ID", "member-1");
    fakeBlog([]);
    await saveItem(
      mod("news"),
      null,
      {
        ...newItemValues(mod("news")),
        title: "T",
        titleEn: "E",
        coverImage: "wix:image://v1/vi~mv2.jpg/vi.jpg#originWidth=1200&originHeight=630",
        coverImageEn: "wix:image://v1/en~mv2.jpg/en.jpg#originWidth=1000&originHeight=500",
      },
      [],
      false
    );
    const viPost = bodyOf("POST", "blog/v3/draft-posts") as { draftPost: Record<string, unknown> };
    const en = bodyOf("PATCH", "blog/v3/draft-posts/new-en") as { draftPost: Record<string, unknown> };
    expect(viPost.draftPost.media).toMatchObject({ wixMedia: { image: { id: "vi~mv2.jpg" } } });
    expect(en.draftPost.media).toMatchObject({ wixMedia: { image: { id: "en~mv2.jpg", width: 1000, height: 500 } } });
  });

  it("loads each language's own cover", async () => {
    fakeBlog([
      { ...pair[0], media: { wixMedia: { image: { id: "vi~mv2.jpg" } } } },
      { ...pair[1], media: { wixMedia: { image: { id: "en~mv2.jpg" } } } },
    ]);
    const item = await getEditableItem(mod("news"), "vi1", "https://s");
    expect(item.values.coverImage).toBe("https://static.wixstatic.com/media/vi~mv2.jpg");
    expect(item.values.coverImageEn).toBe("https://static.wixstatic.com/media/en~mv2.jpg");
  });

  it("requires the English title and publishes both posts only after both exist", async () => {
    vi.stubEnv("WIX_BLOG_MEMBER_ID", "member-1");
    fakeBlog([]);
    const err = await saveItem(mod("news"), null, { ...newItemValues(mod("news")), title: "T" }, [], true).catch((e) => e);
    expect(err.fieldErrors).toEqual({ titleEn: "Bắt buộc nhập." });
    expect(api).not.toHaveBeenCalled();

    await saveItem(mod("news"), null, { ...newItemValues(mod("news")), title: "T", titleEn: "T en" }, [], true);
    expect(calls().at(-1)).toBe("POST blog/v3/draft-posts/new-vi/publish");
    expect((bodyOf("PATCH", "blog/v3/draft-posts/new-en") as { action: string }).action).toBe("UPDATE_PUBLISH");
  });

  it("keeps the Vietnamese draft and warns when the English post cannot be created", async () => {
    vi.stubEnv("WIX_BLOG_MEMBER_ID", "member-1");
    fakeBlog([]);
    const base = api.getMockImplementation()!;
    api.mockImplementation(async (path, method, body) => {
      if (String(path).startsWith("blog/v3/multilingual/")) throw new Error("ALREADY_EXISTS");
      return base(path, method, body);
    });
    const res = await saveItem(mod("news"), null, { ...newItemValues(mod("news")), title: "T", titleEn: "E" }, [], true);
    expect(res.id).toBe("new-vi");
    expect(res.warning).toMatch(/chưa tạo được bài tiếng Anh/);
    expect(calls()).not.toContain("POST blog/v3/draft-posts/new-vi/publish");
  });

  it("loads both languages of a pair into one form", async () => {
    fakeBlog(pair);
    const item = await getEditableItem(mod("news"), "vi1", "https://s");
    expect(item).toMatchObject({ id: "vi1", title: "Tin", status: "PUBLISHED", hasUnpublishedChanges: false, url: "https://s/post/tin" });
    expect(item.values).toMatchObject({ title: "Tin", excerpt: "Tóm tắt", titleEn: "News", excerptEn: "Summary" });
    expect(item.values.content).toMatchObject([{ kind: "embed", label: "Video" }]);
  });

  it("flags a post without an English translation", async () => {
    fakeBlog([{ id: "solo", language: "vi", status: "UNPUBLISHED", title: "Một mình" }]);
    const item = await getEditableItem(mod("news"), "solo", "");
    expect(item.hasUnpublishedChanges).toBe(true);
    expect(item.values.titleEn).toBe("");
  });

  it("sends each language only its own changed fields and its own cover", async () => {
    fakeBlog(pair);
    await saveItem(mod("news"), "vi1", { titleEn: "News 2", coverImage: "" }, ["titleEn", "coverImage"], false);
    expect(bodyOf("PATCH", "blog/v3/draft-posts/vi1")).toEqual({ draftPost: { media: { displayed: false, custom: false } }, action: "UPDATE" });
    expect(bodyOf("PATCH", "blog/v3/draft-posts/en1")).toEqual({ draftPost: { title: "News 2" }, action: "UPDATE" });

    api.mockClear();
    await saveItem(mod("news"), "vi1", { coverImageEn: "" }, ["coverImageEn"], false);
    expect(bodyOf("PATCH", "blog/v3/draft-posts/en1")).toEqual({ draftPost: { media: { displayed: false, custom: false } }, action: "UPDATE" });
    expect(bodyOf("PATCH", "blog/v3/draft-posts/vi1")).toBeUndefined();
  });

  it("publishes the untouched language too when saving with publish", async () => {
    fakeBlog(pair);
    await saveItem(mod("news"), "vi1", { title: "Sửa" }, ["title"], true);
    expect(bodyOf("PATCH", "blog/v3/draft-posts/vi1")).toEqual({ draftPost: { title: "Sửa" }, action: "UPDATE_PUBLISH" });
    expect(calls()).toContain("POST blog/v3/draft-posts/en1/publish");
  });

  it("creates a missing English translation on save, with its fields required", async () => {
    fakeBlog([{ id: "solo", language: "vi", status: "UNPUBLISHED", title: "Một mình" }]);
    const err = await saveItem(mod("news"), "solo", { title: "Một mình 2", titleEn: "" }, ["title"], false).catch((e) => e);
    expect(err.fieldErrors).toEqual({ titleEn: "Bắt buộc nhập." });
    expect(calls().filter((c) => !c.startsWith("GET"))).toEqual([]);

    api.mockClear();
    await saveItem(mod("news"), "solo", { ...newItemValues(mod("news")), title: "Một mình 2", titleEn: "Alone" }, ["title"], false);
    expect(calls()).toContain("POST blog/v3/multilingual/draft/solo");
    expect(bodyOf("PATCH", "blog/v3/draft-posts/new-en")).toMatchObject({ draftPost: { title: "Alone" }, action: "UPDATE" });
  });

  it("refuses an image block without an image before any write", async () => {
    fakeBlog(pair);
    const empty = [{ id: "i", kind: "image", image: "" }] as FormValues["content"];
    await expect(saveItem(mod("news"), "vi1", { content: empty }, ["content"], false)).rejects.toMatchObject({
      fieldErrors: { content: expect.stringMatching(/chưa có ảnh/) },
    });
    expect(calls().filter((c) => c.startsWith("PATCH"))).toEqual([]);
  });

  it("reverts and deletes both posts", async () => {
    fakeBlog(pair);
    await deleteItem(mod("news"), "vi1");
    expect(calls().filter((c) => !c.startsWith("GET") && !c.includes("query"))).toEqual([
      "PATCH blog/v3/draft-posts/vi1",
      "DELETE blog/v3/draft-posts/vi1",
      "PATCH blog/v3/draft-posts/en1",
      "DELETE blog/v3/draft-posts/en1",
    ]);
  });

  it("publishes and unpublishes both posts, and refuses to publish half a pair", async () => {
    fakeBlog(pair.map((p) => ({ ...p, status: "UNPUBLISHED" })));
    await changePublishState(mod("news"), "vi1", "publish");
    expect(calls()).toEqual(expect.arrayContaining(["POST blog/v3/draft-posts/vi1/publish", "POST blog/v3/draft-posts/en1/publish"]));

    fakeBlog(pair);
    api.mockClear();
    await changePublishState(mod("news"), "en1", "unpublish");
    expect(calls().filter((c) => c.startsWith("PATCH"))).toEqual(["PATCH blog/v3/draft-posts/vi1", "PATCH blog/v3/draft-posts/en1"]);

    fakeBlog([{ id: "solo", language: "vi", status: "UNPUBLISHED" }]);
    await expect(changePublishState(mod("news"), "solo", "publish")).rejects.toThrow(/Chưa có bài tiếng Anh/);
  });
});

describe("Events", () => {
  const values = {
    title: "Hội thảo",
    shortDescription: "",
    startDate: "2027-03-01T09:00",
    endDate: "2027-03-01T17:00",
    locationName: "Hội trường A",
    address: "1 Lê Lợi, Q1",
    mainImage: "",
  };

  it("creates a draft RSVP event in Vietnam time", async () => {
    api.mockResolvedValue({ event: { id: "ev1" } });
    const { id } = await saveItem(mod("events"), null, values, [], false);
    expect(id).toBe("ev1");
    expect(api).toHaveBeenCalledWith("events/v3/events", "POST", {
      draft: true,
      event: {
        title: "Hội thảo",
        shortDescription: "",
        dateAndTimeSettings: {
          dateAndTimeTbd: false,
          startDate: "2027-03-01T02:00:00.000Z",
          endDate: "2027-03-01T10:00:00.000Z",
          timeZoneId: "Asia/Ho_Chi_Minh",
        },
        location: { type: "VENUE", name: "Hội trường A", address: { formattedAddress: "1 Lê Lợi, Q1" } },
        registration: { initialType: "RSVP" },
      },
    });
  });

  it("rejects an end time before the start time", async () => {
    const err = await saveItem(mod("events"), null, { ...values, endDate: "2027-03-01T08:00" }, [], false).catch((e) => e);
    expect(err.fieldErrors).toEqual({ endDate: "Phải sau thời gian bắt đầu." });
    expect(api).not.toHaveBeenCalled();
  });

  it("patches changed fields, then publishes a draft", async () => {
    api.mockResolvedValueOnce({}).mockResolvedValueOnce({ event: { status: "DRAFT" } }).mockResolvedValueOnce({});
    await saveItem(mod("events"), "ev1", values, ["title"], true);
    expect(api.mock.calls[0]).toEqual(["events/v3/events/ev1", "PATCH", { event: { title: "Hội thảo" } }]);
    expect(api.mock.calls[2].slice(0, 2)).toEqual(["events/v3/events/ev1/publish", "POST"]);
  });

  it("does not publish an event that is already live", async () => {
    api.mockResolvedValueOnce({ event: { status: "UPCOMING" } });
    await changePublishState(mod("events"), "ev1", "publish");
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("cannot unpublish an event", async () => {
    await expect(changePublishState(mod("events"), "ev1", "unpublish")).rejects.toThrow(/huỷ sự kiện/);
  });
});
