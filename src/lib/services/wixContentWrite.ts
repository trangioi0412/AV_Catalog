/**
 * wixContentWrite.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Server-only create / read-for-edit / update / delete / publish for the
 * website content areas (contentModules.ts) with the forms in contentForms.ts.
 *
 *   CMS collections  → Wix Data v2 items (no draft state: saving is live)
 *   Blog (news)      → Blog v3 draft posts (draft → publish, revert to draft)
 *   Events           → Events v3 (created as draft → publish; cancel; delete)
 *
 * Updates send only the fields the editor changed (`dirty`), so fields the
 * form does not show — and fields nobody touched — are never overwritten.
 *
 * Never import this from a Client Component (it uses the Wix API key).
 */

import { wixApiFetch, wixDataFetch, WixServerClientError } from "@/lib/wix/server-client";
import type { ContentModule } from "@/config/contentModules";
import { formFields, getContentForm, type ContentForm, type FormField } from "@/config/contentForms";
import {
  convertFields,
  emptyFormValue,
  parseWixImage,
  toFormValue,
  type FormValues,
} from "@/lib/utils/contentValues";

export interface EditableItem {
  id: string;
  title: string;
  values: FormValues;
  /** Blog: PUBLISHED | UNPUBLISHED | SCHEDULED …; Events: DRAFT | UPCOMING | STARTED | ENDED | CANCELED; CMS: null. */
  status: string | null;
  /** Blog: the draft holds edits the live post does not show yet. */
  hasUnpublishedChanges?: boolean;
  /** Field keys shown but not editable here (e.g. blog content with images). */
  lockedFields: string[];
  /** Absolute URL of the live page, or null. */
  url: string | null;
}

export type PublishAction = "publish" | "unpublish" | "cancel";

/** A user-facing error: the message is shown as-is in the editor. */
export class ContentWriteError extends Error {
  readonly fieldErrors?: Record<string, string>;
  constructor(message: string, fieldErrors?: Record<string, string>) {
    super(message);
    this.name = "ContentWriteError";
    this.fieldErrors = fieldErrors;
  }
}

const TIMEZONE = "Asia/Ho_Chi_Minh";
const DEFAULT_IMAGE_SIZE = { width: 1600, height: 900 };

function formOf(mod: ContentModule): ContentForm {
  const form = getContentForm(mod.key);
  if (!form || mod.status !== "live") throw new ContentWriteError(`Mục ${mod.label} chưa hỗ trợ chỉnh sửa.`);
  return form;
}

function urlOf(u: unknown): string | null {
  if (!u || typeof u !== "object") return null;
  const { base, path } = u as { base?: string; path?: string };
  return base && path ? `${base}${path}` : null;
}

/** Turns Wix permission/validation failures into messages an editor can act on. */
function explain(err: unknown, mod: ContentModule): never {
  if (err instanceof ContentWriteError) throw err;
  if (err instanceof WixServerClientError) {
    const msg = err.message;
    if (err.code === "NOT_CONFIGURED") throw new ContentWriteError("Chưa cấu hình WIX_API_KEY / WIX_SITE_ID trên server.");
    if (err.status === 403 || /PERMISSION_DENIED|Requires \S+ permission/i.test(msg)) {
      const scope =
        mod.source === "blog" ? "Wix Blog (Manage Blog)" : mod.source === "events" ? "Wix Events (Manage Events)" : "Wix Data (CMS)";
      throw new ContentWriteError(
        `API key Wix chưa có quyền ${scope}. Thêm quyền này cho API key trong Wix Dashboard → Settings → API Keys rồi thử lại.`
      );
    }
    if (err.status === 404) throw new ContentWriteError("Không tìm thấy mục này trên Wix (có thể đã bị xoá).");
    if (err.code === "RATE_LIMITED") throw new ContentWriteError("Wix đang giới hạn tốc độ. Đợi một phút rồi thử lại.");
    if (err.code === "TIMEOUT" || err.code === "NETWORK_ERROR") throw new ContentWriteError("Không kết nối được Wix. Thử lại sau.");
    const detail = msg.match(/"message"\s*:\s*"([^"]{1,200})"/)?.[1];
    throw new ContentWriteError(`Wix từ chối yêu cầu${detail ? `: ${detail}` : "."}`);
  }
  throw err;
}

function validate(form: ContentForm, values: FormValues, keys: readonly string[]): Record<string, unknown> {
  const { values: out, errors } = convertFields(formFields(form), values, keys);
  if (Object.keys(errors).length > 0) throw new ContentWriteError("Kiểm tra lại các trường được đánh dấu.", errors);
  return out;
}

function allKeys(form: ContentForm): string[] {
  return formFields(form).map((f) => f.key);
}

function valuesFrom(fields: FormField[], get: (key: string) => unknown): FormValues {
  return Object.fromEntries(fields.map((f) => [f.key, toFormValue(f, get(f.key))]));
}

// ─── CMS collections ───────────────────────────────────────────────────────

interface WixDataItemResponse {
  dataItem?: { id?: string; data?: Record<string, unknown> };
}

async function cmsGet(mod: ContentModule, form: ContentForm, id: string, websiteUrl: string): Promise<EditableItem> {
  const res = (await wixDataFetch(
    `items/${encodeURIComponent(id)}?dataCollectionId=${encodeURIComponent(mod.collectionId)}`,
    undefined,
    "GET"
  )) as WixDataItemResponse;
  const data = res.dataItem?.data ?? {};
  const path = mod.fields.url ? data[mod.fields.url] : null;
  return {
    id,
    title: String(data[mod.fields.title] ?? ""),
    values: valuesFrom(formFields(form), (k) => data[k]),
    status: null,
    lockedFields: [],
    url: typeof path === "string" && path ? `${websiteUrl}${path.startsWith("/") ? "" : "/"}${path}` : null,
  };
}

async function cmsCreate(mod: ContentModule, form: ContentForm, values: FormValues): Promise<string> {
  const data = validate(form, values, allKeys(form));
  // Empty optional fields are left out of a new item rather than stored as null.
  for (const k of Object.keys(data)) if (data[k] === null) delete data[k];
  const res = (await wixDataFetch("items", { dataCollectionId: mod.collectionId, dataItem: { data } })) as WixDataItemResponse;
  const id = res.dataItem?.id ?? (res.dataItem?.data?._id as string | undefined);
  if (!id) throw new ContentWriteError("Wix không trả về ID của mục vừa tạo.");
  return id;
}

async function cmsUpdate(mod: ContentModule, form: ContentForm, id: string, values: FormValues, dirty: string[]): Promise<void> {
  const data = validate(form, values, dirty);
  const fieldModifications = Object.entries(data).map(([fieldPath, value]) =>
    value === null ? { fieldPath, action: "REMOVE_FIELD" } : { fieldPath, action: "SET_FIELD", setFieldOptions: { value } }
  );
  if (fieldModifications.length === 0) return;
  await wixDataFetch(
    `items/${encodeURIComponent(id)}`,
    { dataCollectionId: mod.collectionId, patch: { dataItemId: id, fieldModifications } },
    "PATCH"
  );
}

async function cmsDelete(mod: ContentModule, id: string): Promise<void> {
  await wixDataFetch(
    `items/${encodeURIComponent(id)}?dataCollectionId=${encodeURIComponent(mod.collectionId)}`,
    undefined,
    "DELETE"
  );
}

// ─── Blog (draft posts) ────────────────────────────────────────────────────

interface DraftPost {
  id?: string;
  title?: string;
  excerpt?: string;
  memberId?: string;
  status?: string;
  hasUnpublishedChanges?: boolean;
  richContent?: unknown;
  media?: { wixMedia?: { image?: { id?: string; url?: string } } };
  url?: unknown;
}

function blogCover(post: DraftPost): string {
  const img = post.media?.wixMedia?.image;
  if (img?.url) return img.url;
  if (img?.id) return `https://static.wixstatic.com/media/${img.id}`;
  return "";
}

function blogMedia(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "string" || !value) return null;
  const info = parseWixImage(value);
  if (!info) {
    throw new ContentWriteError("Ảnh bìa phải là ảnh trong Wix Media (tải ảnh lên hoặc dán link static.wixstatic.com).", {
      coverImage: "Chỉ nhận ảnh Wix.",
    });
  }
  return {
    wixMedia: {
      image: { id: info.id, url: info.url, width: info.width ?? DEFAULT_IMAGE_SIZE.width, height: info.height ?? DEFAULT_IMAGE_SIZE.height },
    },
    displayed: true,
    custom: true,
  };
}

async function blogGetDraft(id: string): Promise<DraftPost> {
  const res = (await wixApiFetch(`blog/v3/draft-posts/${encodeURIComponent(id)}?fieldsets=RICH_CONTENT&fieldsets=URL`, "GET")) as {
    draftPost?: DraftPost;
  };
  if (!res.draftPost) throw new ContentWriteError("Không tìm thấy bài viết.");
  return res.draftPost;
}

async function blogGet(form: ContentForm, id: string): Promise<EditableItem> {
  const post = await blogGetDraft(id);
  const raw: Record<string, unknown> = {
    title: post.title ?? "",
    excerpt: post.excerpt ?? "",
    coverImage: blogCover(post),
    content: post.richContent ?? null,
  };
  return {
    id,
    title: post.title ?? "",
    values: valuesFrom(formFields(form), (k) => raw[k]),
    status: post.status ?? null,
    hasUnpublishedChanges: post.hasUnpublishedChanges === true,
    lockedFields: [],
    url: post.status === "PUBLISHED" ? urlOf(post.url) : null,
  };
}

/** Author of new posts: WIX_BLOG_MEMBER_ID, else the author of the most recently edited post. */
async function blogMemberId(): Promise<string> {
  const fromEnv = process.env.WIX_BLOG_MEMBER_ID?.trim();
  if (fromEnv) return fromEnv;
  const res = (await wixApiFetch("blog/v3/draft-posts/query", "POST", {
    query: { sort: [{ fieldName: "editedDate", order: "DESC" }], paging: { limit: 1 } },
  })) as { draftPosts?: DraftPost[] };
  const memberId = res.draftPosts?.[0]?.memberId;
  if (!memberId) throw new ContentWriteError("Chưa xác định được tác giả bài viết. Đặt WIX_BLOG_MEMBER_ID trong biến môi trường.");
  return memberId;
}

/** Converted form data → draftPost fields (only the keys present in `data`). */
function blogDraftFields(data: Record<string, unknown>): Record<string, unknown> {
  const draft: Record<string, unknown> = {};
  if ("title" in data) draft.title = data.title ?? "";
  if ("excerpt" in data) draft.excerpt = data.excerpt ?? "";
  // Already a Ricos document: convertFields turned the editor blocks into one.
  if ("content" in data) draft.richContent = data.content ?? { nodes: [] };
  if ("coverImage" in data) draft.media = blogMedia(data.coverImage) ?? { displayed: false, custom: false };
  return draft;
}

async function blogCreate(form: ContentForm, values: FormValues, publish: boolean): Promise<string> {
  const data = validate(form, values, allKeys(form));
  const draftPost = { ...blogDraftFields(data), memberId: await blogMemberId() };
  const res = (await wixApiFetch("blog/v3/draft-posts", "POST", { draftPost, publish })) as { draftPost?: DraftPost };
  if (!res.draftPost?.id) throw new ContentWriteError("Wix không trả về ID của bài vừa tạo.");
  return res.draftPost.id;
}

async function blogUpdate(form: ContentForm, id: string, values: FormValues, dirty: string[], publish: boolean): Promise<void> {
  const data = validate(form, values, dirty);
  await wixApiFetch(`blog/v3/draft-posts/${encodeURIComponent(id)}`, "PATCH", {
    draftPost: blogDraftFields(data),
    action: publish ? "UPDATE_PUBLISH" : "UPDATE",
  });
}

async function blogDelete(id: string): Promise<void> {
  const current = await blogGetDraft(id);
  // A published post can't be deleted directly: revert it to draft first (Wix Blog docs).
  if (current.status === "PUBLISHED") {
    await wixApiFetch(`blog/v3/draft-posts/${encodeURIComponent(id)}`, "PATCH", { draftPost: {}, action: "UPDATE_REVERT_TO_DRAFT" });
  }
  // Not permanent: the post goes to the Wix Blog trash bin and can be restored there.
  await wixApiFetch(`blog/v3/draft-posts/${encodeURIComponent(id)}`, "DELETE");
}

async function blogPublishState(id: string, action: PublishAction): Promise<void> {
  if (action === "publish") {
    await wixApiFetch(`blog/v3/draft-posts/${encodeURIComponent(id)}/publish`, "POST", {});
  } else if (action === "unpublish") {
    await wixApiFetch(`blog/v3/draft-posts/${encodeURIComponent(id)}`, "PATCH", { draftPost: {}, action: "UPDATE_REVERT_TO_DRAFT" });
  } else {
    throw new ContentWriteError("Bài viết không có thao tác huỷ.");
  }
}

// ─── Events (v3) ───────────────────────────────────────────────────────────

interface WixEvent {
  id?: string;
  title?: string;
  shortDescription?: string;
  status?: string;
  location?: { name?: string; address?: { formattedAddress?: string } };
  dateAndTimeSettings?: { startDate?: string; endDate?: string };
  mainImage?: { url?: string; id?: string };
  eventPageUrl?: unknown;
}

async function eventGetRaw(id: string): Promise<WixEvent> {
  const res = (await wixApiFetch(`events/v3/events/${encodeURIComponent(id)}?fields=DETAILS&fields=URLS`, "GET")) as {
    event?: WixEvent;
  };
  if (!res.event) throw new ContentWriteError("Không tìm thấy sự kiện.");
  return res.event;
}

async function eventGet(form: ContentForm, id: string): Promise<EditableItem> {
  const ev = await eventGetRaw(id);
  const raw: Record<string, unknown> = {
    title: ev.title ?? "",
    shortDescription: ev.shortDescription ?? "",
    startDate: ev.dateAndTimeSettings?.startDate ?? "",
    endDate: ev.dateAndTimeSettings?.endDate ?? "",
    locationName: ev.location?.name ?? "",
    address: ev.location?.address?.formattedAddress ?? "",
    mainImage: ev.mainImage?.url ?? (ev.mainImage?.id ? `https://static.wixstatic.com/media/${ev.mainImage.id}` : ""),
  };
  return {
    id,
    title: ev.title ?? "",
    values: valuesFrom(formFields(form), (k) => raw[k]),
    status: ev.status ?? null,
    lockedFields: [],
    url: ev.status && ev.status !== "DRAFT" ? urlOf(ev.eventPageUrl) : null,
  };
}

function eventImage(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "string" || !value) return null;
  const info = parseWixImage(value);
  if (!info) throw new ContentWriteError("Ảnh sự kiện phải là ảnh trong Wix Media.", { mainImage: "Chỉ nhận ảnh Wix." });
  return { id: info.id, url: info.url, width: info.width ?? DEFAULT_IMAGE_SIZE.width, height: info.height ?? DEFAULT_IMAGE_SIZE.height };
}

/**
 * Event fields for the given changed keys. Dates and location are sent as
 * whole objects, built from `all` (every converted form value).
 */
export function eventFields(all: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const ev: Record<string, unknown> = {};
  if (keys.includes("title")) ev.title = all.title;
  if (keys.includes("shortDescription")) ev.shortDescription = all.shortDescription ?? "";
  if (keys.includes("startDate") || keys.includes("endDate")) {
    const start = all.startDate as string;
    const end = all.endDate as string;
    if (Date.parse(end) <= Date.parse(start)) {
      throw new ContentWriteError("Thời gian kết thúc phải sau thời gian bắt đầu.", { endDate: "Phải sau thời gian bắt đầu." });
    }
    ev.dateAndTimeSettings = { dateAndTimeTbd: false, startDate: start, endDate: end, timeZoneId: TIMEZONE };
  }
  if (keys.includes("locationName") || keys.includes("address")) {
    const address = all.address as string | null;
    ev.location = { type: "VENUE", name: all.locationName, ...(address ? { address: { formattedAddress: address } } : {}) };
  }
  if (keys.includes("mainImage")) {
    const img = eventImage(all.mainImage);
    if (img) ev.mainImage = img;
  }
  return ev;
}

async function eventCreate(form: ContentForm, values: FormValues, publish: boolean): Promise<string> {
  const keys = allKeys(form);
  const all = validate(form, values, keys);
  const event = { ...eventFields(all, keys), registration: { initialType: "RSVP" } };
  const res = (await wixApiFetch("events/v3/events", "POST", { event, draft: !publish })) as { event?: WixEvent };
  if (!res.event?.id) throw new ContentWriteError("Wix không trả về ID của sự kiện vừa tạo.");
  return res.event.id;
}

async function eventUpdate(form: ContentForm, id: string, values: FormValues, dirty: string[], publish: boolean): Promise<void> {
  // Dates and location go as whole objects, so every field is converted and the changed ones picked.
  const all = validate(form, values, allKeys(form));
  const event = eventFields(all, dirty);
  if (Object.keys(event).length > 0) {
    await wixApiFetch(`events/v3/events/${encodeURIComponent(id)}`, "PATCH", { event });
  }
  if (publish) await eventPublishState(id, "publish");
}

async function eventPublishState(id: string, action: PublishAction): Promise<void> {
  if (action === "publish") {
    const ev = await eventGetRaw(id);
    if (ev.status !== "DRAFT") return; // already live
    await wixApiFetch(`events/v3/events/${encodeURIComponent(id)}/publish`, "POST", {});
  } else if (action === "cancel") {
    await wixApiFetch(`events/v3/events/${encodeURIComponent(id)}/cancel`, "POST", {});
  } else {
    throw new ContentWriteError("Sự kiện đã public không thể quay lại nháp; hãy huỷ sự kiện.");
  }
}

// ─── Public API ────────────────────────────────────────────────────────────

export async function getEditableItem(mod: ContentModule, id: string, websiteUrl: string): Promise<EditableItem> {
  const form = formOf(mod);
  try {
    if (mod.source === "blog") return await blogGet(form, id);
    if (mod.source === "events") return await eventGet(form, id);
    return await cmsGet(mod, form, id, websiteUrl);
  } catch (err) {
    explain(err, mod);
  }
}

/** Empty values of a new item. */
export function newItemValues(mod: ContentModule): FormValues {
  return Object.fromEntries(formFields(formOf(mod)).map((f) => [f.key, emptyFormValue(f)]));
}

/**
 * Creates (id null) or updates an item. `dirty` lists the keys the editor
 * changed; on create every field is validated instead.
 * `publish`: Blog / Events only — publish in the same step.
 */
export async function saveItem(
  mod: ContentModule,
  id: string | null,
  values: FormValues,
  dirty: string[],
  publish: boolean
): Promise<{ id: string }> {
  const form = formOf(mod);
  if (id ? !form.capabilities.update : !form.capabilities.create) throw new ContentWriteError("Thao tác này không được hỗ trợ.");
  if (publish && !form.capabilities.publish) throw new ContentWriteError(`${mod.label} không có chế độ public riêng.`);
  const known = new Set(allKeys(form));
  const keys = dirty.filter((k) => known.has(k));

  try {
    if (!id) {
      if (mod.source === "blog") return { id: await blogCreate(form, values, publish) };
      if (mod.source === "events") return { id: await eventCreate(form, values, publish) };
      return { id: await cmsCreate(mod, form, values) };
    }
    if (mod.source === "blog") await blogUpdate(form, id, values, keys, publish);
    else if (mod.source === "events") await eventUpdate(form, id, values, keys, publish);
    else await cmsUpdate(mod, form, id, values, keys);
    return { id };
  } catch (err) {
    explain(err, mod);
  }
}

export async function deleteItem(mod: ContentModule, id: string): Promise<void> {
  const form = formOf(mod);
  if (!form.capabilities.delete) throw new ContentWriteError("Không thể xoá mục này.");
  try {
    if (mod.source === "blog") await blogDelete(id);
    else if (mod.source === "events") await wixApiFetch(`events/v3/events/${encodeURIComponent(id)}`, "DELETE");
    else await cmsDelete(mod, id);
  } catch (err) {
    explain(err, mod);
  }
}

export async function changePublishState(mod: ContentModule, id: string, action: PublishAction): Promise<void> {
  const form = formOf(mod);
  if (!form.capabilities.publish) throw new ContentWriteError(`${mod.label} không có chế độ public riêng.`);
  try {
    if (mod.source === "blog") await blogPublishState(id, action);
    else if (mod.source === "events") await eventPublishState(id, action);
  } catch (err) {
    explain(err, mod);
  }
}

/** Brand options for the product form's brand picker. */
export async function listBrandOptions(): Promise<{ id: string; label: string }[]> {
  const out: { id: string; label: string }[] = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const res = (await wixDataFetch("items/query", {
      dataCollectionId: "brand",
      query: { sort: [{ fieldName: "title", order: "ASC" }], paging: { limit: 100, offset } },
    })) as { dataItems?: { id?: string; data?: Record<string, unknown> }[] };
    const items = res.dataItems ?? [];
    for (const it of items) {
      const id = String(it.data?._id ?? it.id ?? "");
      if (id) out.push({ id, label: String(it.data?.title ?? it.data?.name ?? id) });
    }
    if (items.length < 100) break;
  }
  return out;
}
