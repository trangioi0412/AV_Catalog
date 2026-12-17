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

describe("Blog", () => {
  it("creates a draft post as the configured member, with Ricos content and cover image", async () => {
    vi.stubEnv("WIX_BLOG_MEMBER_ID", "member-1");
    api.mockResolvedValue({ draftPost: { id: "post-1" } });
    await saveItem(
      mod("news"),
      null,
      { title: "Tin mới", excerpt: "", coverImage: "wix:image://v1/c~mv2.jpg/c.jpg#originWidth=1200&originHeight=630", content: [
          { id: "a", kind: "paragraph", text: "Đoạn 1" },
          { id: "s", kind: "spacer" },
          { id: "i", kind: "image", image: "wix:image://v1/x~mv2.jpg/x.jpg#originWidth=800&originHeight=600", caption: "Ảnh", alt: "" },
        ] },
      [],
      false
    );
    const [path, method, body] = api.mock.calls[0];
    expect(path).toBe("blog/v3/draft-posts");
    expect(method).toBe("POST");
    const { draftPost, publish } = body as { draftPost: Record<string, unknown>; publish: boolean };
    expect(publish).toBe(false);
    expect(draftPost).toMatchObject({ title: "Tin mới", excerpt: "", memberId: "member-1" });
    const nodes = (draftPost.richContent as { nodes: { type: string }[] }).nodes;
    expect(nodes.map((n) => n.type)).toEqual(["PARAGRAPH", "PARAGRAPH", "IMAGE"]);
    expect(nodes[2]).toMatchObject({ imageData: { image: { src: { id: "x~mv2.jpg" }, width: 800, height: 600 } } });
    expect(draftPost.media).toMatchObject({ wixMedia: { image: { id: "c~mv2.jpg", width: 1200, height: 630 } }, displayed: true });
  });

  it("falls back to the author of the latest post when no member is configured", async () => {
    api.mockResolvedValueOnce({ draftPosts: [{ memberId: "m-latest" }] }).mockResolvedValueOnce({ draftPost: { id: "p" } });
    await saveItem(mod("news"), null, { ...newItemValues(mod("news")), title: "T" }, [], true);
    expect((api.mock.calls[1][2] as { draftPost: { memberId: string } }).draftPost.memberId).toBe("m-latest");
    expect((api.mock.calls[1][2] as { publish: boolean }).publish).toBe(true);
  });

  it("updates with UPDATE_PUBLISH when saving and publishing", async () => {
    api.mockResolvedValue({});
    await saveItem(mod("news"), "p1", { title: "Sửa" }, ["title"], true);
    expect(api).toHaveBeenCalledWith("blog/v3/draft-posts/p1", "PATCH", { draftPost: { title: "Sửa" }, action: "UPDATE_PUBLISH" });
  });

  it("writes kept nodes back unchanged and refuses an image block without an image", async () => {
    api.mockResolvedValue({});
    const video = { type: "VIDEO", id: "v1", videoData: { video: { src: { id: "video/x" } } } };
    const content = [{ id: "e", kind: "embed", label: "Video", raw: video, orig: "embed" }] as FormValues["content"];
    await saveItem(mod("news"), "p1", { content }, ["content"], false);
    expect(api).toHaveBeenCalledWith("blog/v3/draft-posts/p1", "PATCH", { draftPost: { richContent: { nodes: [video] } }, action: "UPDATE" });

    const empty = [{ id: "i", kind: "image", image: "" }] as FormValues["content"];
    await expect(saveItem(mod("news"), "p1", { content: empty }, ["content"], false)).rejects.toMatchObject({
      fieldErrors: { content: expect.stringMatching(/chưa có ảnh/) },
    });
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("reverts a published post to draft before deleting it", async () => {
    api.mockResolvedValueOnce({ draftPost: { status: "PUBLISHED" } }).mockResolvedValue({});
    await deleteItem(mod("news"), "p1");
    expect(api.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ["blog/v3/draft-posts/p1?fieldsets=RICH_CONTENT&fieldsets=URL", "GET"],
      ["blog/v3/draft-posts/p1", "PATCH"],
      ["blog/v3/draft-posts/p1", "DELETE"],
    ]);
    expect(api.mock.calls[1][2]).toMatchObject({ action: "UPDATE_REVERT_TO_DRAFT" });
  });

  it("publishes and unpublishes", async () => {
    api.mockResolvedValue({});
    await changePublishState(mod("news"), "p1", "publish");
    await changePublishState(mod("news"), "p1", "unpublish");
    expect(api.mock.calls[0].slice(0, 2)).toEqual(["blog/v3/draft-posts/p1/publish", "POST"]);
    expect(api.mock.calls[1][2]).toMatchObject({ action: "UPDATE_REVERT_TO_DRAFT" });
  });

  it("loads rich posts as editable blocks", async () => {
    api.mockResolvedValue({
      draftPost: { title: "T", status: "PUBLISHED", richContent: { nodes: [{ type: "VIDEO" }] }, url: { base: "https://s", path: "/post/t" } },
    });
    const item = await getEditableItem(mod("news"), "p1", "https://s");
    expect(item.lockedFields).toEqual([]);
    expect(item.values.content).toMatchObject([{ kind: "embed", label: "Video" }]);
    expect(item.url).toBe("https://s/post/t");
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
