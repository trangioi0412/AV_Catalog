import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { upsertEntityTranslation, WixMultilingualError } from "./wixMultilingual";

const ok = (json: unknown) => new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
const success = { results: [{ itemMetadata: { originalIndex: 0, success: true } }] };

function bodyOf(call: unknown[]): Record<string, unknown> {
  return JSON.parse((call[1] as RequestInit).body as string);
}

describe("upsertEntityTranslation", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubEnv("WIX_API_KEY", "test-key");
    vi.stubEnv("WIX_SITE_ID", "test-site");
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("creates the translation, published, with only the non-empty fields when none exists", async () => {
    fetchMock.mockResolvedValueOnce(ok({ contents: [] })).mockResolvedValueOnce(ok(success));

    await upsertEntityTranslation("s1", "item-1", "en", { title: "Education", decription: "" });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain("/bulk/contents/create");
    const body = bodyOf(fetchMock.mock.calls[1]) as { contents: { fields: Record<string, unknown>; locale: string }[] };
    expect(body.contents[0].locale).toBe("en");
    expect(body.contents[0].fields).toEqual({
      title: { id: "title", textValue: "Education", published: true, updatedBy: "USER" },
    });
  });

  it("does not create an empty translation", async () => {
    fetchMock.mockResolvedValueOnce(ok({ contents: [] }));
    await upsertEntityTranslation("s1", "item-1", "en", { title: "  ", decription: null });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("updates by key: sets filled fields and removes cleared ones that exist", async () => {
    fetchMock
      .mockResolvedValueOnce(
        ok({ contents: [{ id: "c1", schemaId: "s1", entityId: "item-1", locale: "en", fields: { title: { textValue: "Old" }, decription: { textValue: "Old d" } } }] })
      )
      .mockResolvedValueOnce(ok(success));

    await upsertEntityTranslation("s1", "item-1", "en", { title: "New", decription: null });

    expect(fetchMock.mock.calls[1][0]).toContain("/bulk/contents/update-by-key");
    const body = bodyOf(fetchMock.mock.calls[1]) as { contents: { content: { fields: Record<string, unknown> } }[] };
    expect(body.contents[0].content.fields).toEqual({
      title: { id: "title", textValue: "New", published: true, updatedBy: "USER" },
      decription: {},
    });
  });

  it("throws when Wix reports a failed item", async () => {
    fetchMock
      .mockResolvedValueOnce(ok({ contents: [] }))
      .mockResolvedValueOnce(ok({ results: [{ itemMetadata: { originalIndex: 0, success: false, error: { description: "bad field" } } }] }));

    await expect(upsertEntityTranslation("s1", "item-1", "en", { title: "X" })).rejects.toBeInstanceOf(WixMultilingualError);
  });
});
