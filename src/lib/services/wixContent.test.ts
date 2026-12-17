import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/wix/server-client", () => {
  class WixServerClientError extends Error {
    constructor(message: string, readonly status: number, readonly code: string) {
      super(message);
    }
  }
  return { wixDataFetch: vi.fn(), wixApiFetch: vi.fn(), WixServerClientError };
});

import { wixApiFetch, wixDataFetch, WixServerClientError } from "@/lib/wix/server-client";
import { listContentItems, getContentCounts, wixDashboardUrl } from "./wixContent";
import { getContentModule, CONTENT_MODULES } from "@/config/contentModules";

const fetchMock = vi.mocked(wixDataFetch);
const apiMock = vi.mocked(wixApiFetch);
const BASE = "https://www.example.vn";

beforeEach(() => {
  fetchMock.mockReset();
  apiMock.mockReset();
});

describe("listContentItems", () => {
  it("lists events from Events v3 with drafts, mapping image, start date, status and page URL", async () => {
    apiMock.mockResolvedValue({
      events: [
        {
          id: "e1",
          title: "Expo",
          status: "ENDED",
          location: { name: "Hall A" },
          dateAndTimeSettings: { startDate: "2026-09-30T02:00:00.000Z" },
          mainImage: { id: "abc~mv2.png", url: "https://static.wixstatic.com/media/abc~mv2.png" },
          eventPageUrl: { base: BASE, path: "/event-details/expo" },
        },
        { id: "e2", title: "Draft", status: "DRAFT", eventPageUrl: { base: BASE, path: "/event-details/draft" } },
      ],
      pagingMetadata: { total: 7 },
    });
    const page = await listContentItems(getContentModule("events")!, { search: "Ex", page: 2, pageSize: 5, websiteUrl: BASE });
    expect(apiMock).toHaveBeenCalledWith("events/v3/events/query", "POST", expect.objectContaining({
      includeDrafts: true,
      query: expect.objectContaining({ filter: { title: { $contains: "Ex" } }, paging: { limit: 5, offset: 5 } }),
    }));
    expect(page.total).toBe(7);
    expect(page.notice).toBeUndefined();
    expect(page.rows[0]).toMatchObject({
      id: "e1",
      title: "Expo",
      subtitle: "Hall A",
      date: "2026-09-30T02:00:00.000Z",
      status: "ENDED",
      url: `${BASE}/event-details/expo`,
    });
    expect(page.rows[0].image).toContain("https://static.wixstatic.com/media/abc~mv2.png");
    expect(page.rows[1].url).toBeNull();
  });

  it("falls back to published events with a notice when drafts are not permitted", async () => {
    apiMock
      .mockRejectedValueOnce(new WixServerClientError("Requires WIX_EVENTS.READ_DRAFT_EVENTS permission", 403, "UPSTREAM_ERROR"))
      .mockResolvedValueOnce({ events: [], pagingMetadata: { total: 0 } });
    const page = await listContentItems(getContentModule("events")!, { websiteUrl: BASE });
    expect(apiMock).toHaveBeenCalledTimes(2);
    expect(apiMock.mock.calls[1][2]).not.toHaveProperty("includeDrafts");
    expect(page.notice).toMatch(/nháp/);
  });

  it("lists blog draft posts with status, pending changes and live URL only when published", async () => {
    apiMock.mockResolvedValue({
      draftPosts: [
        {
          id: "p1",
          title: "Tin 1",
          excerpt: "Tóm tắt",
          status: "PUBLISHED",
          hasUnpublishedChanges: true,
          editedDate: "2026-12-01T00:00:00Z",
          media: { wixMedia: { image: { id: "img~mv2.jpg" } } },
          url: { base: BASE, path: "/post/tin-1" },
        },
        { id: "p2", title: "", status: "UNPUBLISHED", url: { base: BASE, path: "/post/p2" } },
      ],
      pagingMetadata: { total: 2 },
    });
    const page = await listContentItems(getContentModule("news")!, { websiteUrl: BASE });
    expect(apiMock.mock.calls[0][0]).toBe("blog/v3/draft-posts/query");
    expect(page.rows[0]).toMatchObject({ id: "p1", status: "PUBLISHED", pendingChanges: true, url: `${BASE}/post/tin-1` });
    expect(page.rows[0].image).toContain("img~mv2.jpg");
    expect(page.rows[1]).toMatchObject({ title: "(Chưa có tiêu đề)", url: null, image: null });
  });

  it("searches every search field with $or, sorts and pages", async () => {
    fetchMock.mockResolvedValue({ dataItems: [], pagingMetadata: { total: 0 } });
    await listContentItems(getContentModule("projects")!, { search: " Siemens ", page: 3, pageSize: 20, websiteUrl: BASE });
    expect(fetchMock).toHaveBeenCalledWith("items/query", {
      dataCollectionId: "project",
      query: {
        filter: { $or: [{ title: { $contains: "Siemens" } }, { location: { $contains: "Siemens" } }] },
        sort: [{ fieldName: "stt", order: "ASC" }],
        paging: { limit: 20, offset: 40 },
      },
      returnTotalCount: true,
    });
  });

  it("strips HTML, falls back to _updatedDate, flags inactive items", async () => {
    fetchMock.mockResolvedValue({
      dataItems: [
        {
          data: {
            _id: "s1",
            stackName: "Hội trường",
            shortDescription: "<p>Âm&nbsp;thanh</p>",
            isActive: false,
            _updatedDate: { $date: "2026-01-02T00:00:00Z" },
          },
        },
      ],
    });
    const { rows, total } = await listContentItems(getContentModule("solutions")!, { websiteUrl: BASE });
    expect(total).toBe(0);
    expect(rows[0]).toMatchObject({ subtitle: "Âm thanh", active: false, date: "2026-01-02T00:00:00Z", image: null, url: null });
  });
});

describe("getContentCounts", () => {
  it("returns null for an area whose query fails, counts for the rest", async () => {
    fetchMock.mockImplementation(async (...args: unknown[]) => {
      const body = args[1] as { dataCollectionId?: string } | undefined;
      if (body?.dataCollectionId === "brand") throw new Error("boom");
      return { pagingMetadata: { total: 5 } };
    });
    apiMock.mockResolvedValue({ pagingMetadata: { total: 9 } });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const counts = await getContentCounts();
    errSpy.mockRestore();
    expect(counts.brands).toBeNull();
    expect(counts.news).toBe(9);
    expect(counts.products).toBe(5);
    expect(Object.keys(counts)).toHaveLength(CONTENT_MODULES.length);
  });
});

describe("wixDashboardUrl", () => {
  it("links CMS collections, blog and events to their Wix dashboard pages", () => {
    vi.stubEnv("WIX_SITE_ID", "site-1");
    expect(wixDashboardUrl(getContentModule("events")!)).toBe("https://manage.wix.com/dashboard/site-1/events");
    expect(wixDashboardUrl(getContentModule("news")!)).toBe("https://manage.wix.com/dashboard/site-1/blog/posts");
    expect(wixDashboardUrl(getContentModule("products")!)).toBe("https://manage.wix.com/dashboard/site-1/database/data/Import1");
    vi.unstubAllEnvs();
  });
});
