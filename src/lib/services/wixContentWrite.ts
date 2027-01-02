/**
 * wixContentWrite.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Server-only create / read-for-edit / update / delete / publish for the
 * website content areas (contentModules.ts) with the forms in contentForms.ts.
 *
 *   CMS collections  → Wix Data v2 items (no draft state: saving is live);
 *                      form `translations` keys → Wix Multilingual Translation
 *                      Content (published at once, e.g. the "en" site)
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
import {
  BLOG_COVER_KEYS,
  BLOG_EN_KEYS,
  BLOG_VI_KEYS,
  formFields,
  getContentForm,
  translationKeys,
  type ContentForm,
  type FormField,
} from "@/config/contentForms";
import {
  deleteEntityTranslations,
  findCollectionSchema,
  queryContentForEntity,
  upsertEntityTranslation,
  WixMultilingualError,
} from "@/lib/services/wixMultilingual";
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
  if (err instanceof WixMultilingualError) {
    if (err.code === "NOT_CONFIGURED") throw new ContentWriteError("Chưa cấu hình WIX_API_KEY / WIX_SITE_ID trên server.");
    if (err.status === 403) {
      throw new ContentWriteError(
        "API key Wix chưa có quyền Wix Multilingual (Translation Content). Thêm quyền này trong Wix Dashboard → Settings → API Keys rồi thử lại."
      );
    }
    if (err.code === "RATE_LIMITED") throw new ContentWriteError("Wix đang giới hạn tốc độ. Đợi một phút rồi thử lại.");
    if (err.code === "TIMEOUT" || err.code === "NETWORK_ERROR") throw new ContentWriteError("Không kết nối được Wix. Thử lại sau.");
    throw new ContentWriteError(`Wix Multilingual từ chối yêu cầu: ${err.message.slice(0, 200)}`);
  }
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

// Collections with `form.translations` keep their secondary-language text in
// Wix Multilingual: the item holds the primary (Vietnamese) fields and the
// translation keys are read from / written to the Translation Content API.

async function translationSchemaId(mod: ContentModule): Promise<string> {
  const schema = await findCollectionSchema(mod.collectionId);
  if (!schema) {
    throw new ContentWriteError(
      `Collection ${mod.collectionId} chưa bật dịch trong Wix Multilingual (Wix Dashboard → CMS → collection → Multilingual).`
    );
  }
  return schema.id;
}

/** Translation form values of one item ("" for each missing field). */
async function cmsReadTranslation(mod: ContentModule, form: ContentForm, id: string): Promise<Record<string, unknown>> {
  const tr = form.translations;
  if (!tr) return {};
  const content = await queryContentForEntity(await translationSchemaId(mod), id, tr.locale);
  return Object.fromEntries(Object.entries(tr.keys).map(([key, field]) => [key, content?.fields[field]?.textValue ?? ""]));
}

/** Writes the given translation keys (converted values; null removes the translation of that field). */
async function cmsWriteTranslation(mod: ContentModule, form: ContentForm, id: string, data: Record<string, unknown>): Promise<void> {
  const tr = form.translations;
  if (!tr) return;
  const fields: Record<string, string | null> = {};
  for (const [key, field] of Object.entries(tr.keys)) {
    if (key in data) fields[field] = typeof data[key] === "string" ? (data[key] as string) : null;
  }
  if (Object.keys(fields).length === 0) return;
  await upsertEntityTranslation(await translationSchemaId(mod), id, tr.locale, fields);
}

function translationWarning(err: unknown, created: boolean): string {
  const why =
    err instanceof WixMultilingualError && err.status === 403
      ? "API key Wix chưa có quyền Wix Multilingual (Translation Content)."
      : err instanceof ContentWriteError
        ? err.message
        : errorText(err);
  console.error("[content] translation write failed:", err);
  return created
    ? `Đã tạo bản tiếng Việt nhưng chưa ghi được bản tiếng Anh: ${why} Nhập lại phần English rồi bấm Lưu.`
    : `Đã lưu bản tiếng Việt nhưng chưa ghi được bản tiếng Anh: ${why} Bấm Lưu để thử lại.`;
}

async function cmsGet(mod: ContentModule, form: ContentForm, id: string, websiteUrl: string): Promise<EditableItem> {
  const res = (await wixDataFetch(
    `items/${encodeURIComponent(id)}?dataCollectionId=${encodeURIComponent(mod.collectionId)}`,
    undefined,
    "GET"
  )) as WixDataItemResponse;
  const data = res.dataItem?.data ?? {};
  const translated = await cmsReadTranslation(mod, form, id);
  const path = mod.fields.url ? data[mod.fields.url] : null;
  return {
    id,
    title: String(data[mod.fields.title] ?? "").trim(),
    values: valuesFrom(formFields(form), (k) => (k in translated ? translated[k] : data[k])),
    status: null,
    lockedFields: [],
    url: typeof path === "string" && path ? `${websiteUrl}${path.startsWith("/") ? "" : "/"}${path}` : null,
  };
}

/** CMS DATETIME fields take { $date: ISO }; a plain ISO string would be stored as text. */
function cmsDates(form: ContentForm, data: Record<string, unknown>): Record<string, unknown> {
  for (const f of formFields(form)) {
    if (f.type === "datetime" && typeof data[f.key] === "string") data[f.key] = { $date: data[f.key] };
  }
  return data;
}

/** `form.dateRange`: the end must not be before the start (both as edited, Vietnam time). */
function checkDateRange(form: ContentForm, values: FormValues): void {
  const range = form.dateRange;
  if (!range) return;
  const start = values[range.start];
  const end = values[range.end];
  if (typeof start === "string" && typeof end === "string" && start && end && end < start) {
    throw new ContentWriteError("Kiểm tra lại các trường được đánh dấu.", { [range.end]: "Phải sau thời điểm bắt đầu." });
  }
}

/** Form keys stored on the item itself (every key but the translation keys). */
function itemKeys(form: ContentForm, keys: readonly string[]): string[] {
  const tr = translationKeys(form);
  return keys.filter((k) => !tr.has(k));
}

async function cmsCreate(mod: ContentModule, form: ContentForm, values: FormValues): Promise<{ id: string; warning?: string }> {
  // Validate both parts before the first write.
  const data = validate(form, values, itemKeys(form, allKeys(form)));
  const translated = validate(form, values, [...translationKeys(form)]);
  checkDateRange(form, values);
  // Empty optional fields are left out of a new item rather than stored as null.
  for (const k of Object.keys(data)) if (data[k] === null) delete data[k];
  cmsDates(form, data);
  const res = (await wixDataFetch("items", { dataCollectionId: mod.collectionId, dataItem: { data } })) as WixDataItemResponse;
  const id = res.dataItem?.id ?? (res.dataItem?.data?._id as string | undefined);
  if (!id) throw new ContentWriteError("Wix không trả về ID của mục vừa tạo.");
  try {
    await cmsWriteTranslation(mod, form, id, translated);
  } catch (err) {
    return { id, warning: translationWarning(err, true) };
  }
  return { id };
}

async function cmsUpdate(
  mod: ContentModule,
  form: ContentForm,
  id: string,
  values: FormValues,
  dirty: string[]
): Promise<string | undefined> {
  const tr = translationKeys(form);
  const data = cmsDates(form, validate(form, values, itemKeys(form, dirty)));
  const translated = validate(form, values, dirty.filter((k) => tr.has(k)));
  checkDateRange(form, values);
  const fieldModifications = Object.entries(data).map(([fieldPath, value]) =>
    value === null ? { fieldPath, action: "REMOVE_FIELD" } : { fieldPath, action: "SET_FIELD", setFieldOptions: { value } }
  );
  if (fieldModifications.length > 0) {
    await wixDataFetch(
      `items/${encodeURIComponent(id)}`,
      { dataCollectionId: mod.collectionId, patch: { dataItemId: id, fieldModifications } },
      "PATCH"
    );
  }
  try {
    await cmsWriteTranslation(mod, form, id, translated);
  } catch (err) {
    // Nothing else was saved: report it as a plain error, not a partial save.
    if (fieldModifications.length === 0) throw err;
    return translationWarning(err, false);
  }
  return undefined;
}

async function cmsDelete(mod: ContentModule, form: ContentForm, id: string): Promise<void> {
  await wixDataFetch(
    `items/${encodeURIComponent(id)}?dataCollectionId=${encodeURIComponent(mod.collectionId)}`,
    undefined,
    "DELETE"
  );
  if (!form.translations) return;
  // The item is gone either way; a leftover translation is only clutter in the Translation Manager.
  try {
    await deleteEntityTranslations(await translationSchemaId(mod), id);
  } catch (err) {
    console.error(`[content] translations of ${mod.collectionId}/${id} not deleted:`, err);
  }
}

// ─── Blog (draft posts) ────────────────────────────────────────────────────

interface DraftPost {
  id?: string;
  title?: string;
  excerpt?: string;
  memberId?: string;
  /** "vi" | "en" on this site; the two posts of one article share `translationId`. */
  language?: string;
  translationId?: string;
  status?: string;
  hasUnpublishedChanges?: boolean;
  richContent?: unknown;
  media?: { wixMedia?: { image?: { id?: string; url?: string }; videoV2?: unknown } };
  url?: unknown;
}

function blogCover(post: DraftPost): string {
  const img = post.media?.wixMedia?.image;
  if (img?.url) return img.url;
  if (img?.id) return `https://static.wixstatic.com/media/${img.id}`;
  return "";
}

function blogMedia(value: unknown, formKey: string): Record<string, unknown> | null {
  if (typeof value !== "string" || !value) return null;
  const info = parseWixImage(value);
  if (!info) {
    throw new ContentWriteError("Ảnh bìa phải là ảnh trong Wix Media (tải ảnh lên hoặc dán link static.wixstatic.com).", {
      [formKey]: "Chỉ nhận ảnh Wix.",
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

// Every article is a Vietnamese post plus its English translation, linked by
// `translationId` (Wix Multilingual). The editor shows both side by side and
// every save / publish / delete covers both posts. Each post has its own cover
// image (coverImage / coverImageEn).

type BlogLang = "vi" | "en";
const BLOG_LANGS: readonly BlogLang[] = ["vi", "en"];
const BLOG_LANG_KEYS: Record<BlogLang, Record<string, string>> = { vi: BLOG_VI_KEYS, en: BLOG_EN_KEYS };
const OTHER_LANG: Record<BlogLang, BlogLang> = { vi: "en", en: "vi" };
const LANG_NAME: Record<BlogLang, string> = { vi: "tiếng Việt", en: "tiếng Anh" };

interface BlogPair {
  vi: DraftPost | null;
  en: DraftPost | null;
}

function blogLang(post: DraftPost): BlogLang {
  return post.language === "en" ? "en" : "vi";
}

/** Form keys one language's post is written from (its text fields plus its own cover). */
function blogKeysOf(lang: BlogLang): string[] {
  return [...Object.keys(BLOG_LANG_KEYS[lang]), BLOG_COVER_KEYS[lang]];
}

/** The post `id` and its translation in the other language, if any. */
async function blogPair(id: string): Promise<BlogPair> {
  const post = await blogGetDraft(id);
  const lang = blogLang(post);
  const pair: BlogPair = { vi: null, en: null };
  pair[lang] = post;
  if (post.translationId) {
    const res = (await wixApiFetch("blog/v3/draft-posts/query", "POST", {
      query: { filter: { translationId: post.translationId }, paging: { limit: 10 } },
    })) as { draftPosts?: DraftPost[] };
    const other = OTHER_LANG[lang];
    const sibling = (res.draftPosts ?? []).find((p) => p.id && p.id !== post.id && blogLang(p) === other);
    if (sibling?.id) pair[other] = await blogGetDraft(sibling.id);
  }
  return pair;
}

async function blogGet(form: ContentForm, id: string): Promise<EditableItem> {
  const pair = await blogPair(id);
  const main = (pair.vi ?? pair.en)!;
  const raw: Record<string, unknown> = {};
  // A video cover can't be shown or edited here; locking it keeps a save from replacing it.
  const lockedFields: string[] = [];
  for (const lang of BLOG_LANGS) {
    const post = pair[lang];
    raw[BLOG_COVER_KEYS[lang]] = post ? blogCover(post) : "";
    if (post?.media?.wixMedia?.videoV2) lockedFields.push(BLOG_COVER_KEYS[lang]);
    for (const [key, field] of Object.entries(BLOG_LANG_KEYS[lang])) {
      raw[key] = field === "content" ? (post?.richContent ?? null) : ((post?.[field as "title" | "excerpt"] as string) ?? "");
    }
  }
  const { vi, en } = pair;
  const pending =
    !vi || !en || vi.hasUnpublishedChanges === true || en.hasUnpublishedChanges === true || vi.status !== en.status;
  return {
    id,
    title: main.title ?? "",
    values: valuesFrom(formFields(form), (k) => raw[k]),
    status: main.status ?? null,
    hasUnpublishedChanges: pending,
    lockedFields,
    url: main.status === "PUBLISHED" ? urlOf(main.url) : null,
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

/** Converted form data → draftPost fields of one language (only the keys present in `data`). */
function blogDraftFields(data: Record<string, unknown>, lang: BlogLang): Record<string, unknown> {
  const draft: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(BLOG_LANG_KEYS[lang])) {
    if (!(key in data)) continue;
    // Already a Ricos document: convertFields turned the editor blocks into one.
    if (field === "content") draft.richContent = data[key] ?? { nodes: [] };
    else draft[field] = data[key] ?? "";
  }
  const coverKey = BLOG_COVER_KEYS[lang];
  if (coverKey in data) draft.media = blogMedia(data[coverKey], coverKey) ?? { displayed: false, custom: false };
  return draft;
}

function blogPostPath(id: string): string {
  return `blog/v3/draft-posts/${encodeURIComponent(id)}`;
}

/** Copies a post into `lang` (Wix Translate Draft); the copy shares the source's translationId. */
async function blogTranslateCopy(sourceId: string, lang: BlogLang): Promise<string> {
  const res = (await wixApiFetch(`blog/v3/multilingual/draft/${encodeURIComponent(sourceId)}`, "POST", { language: lang })) as {
    draftPost?: DraftPost;
  };
  if (!res.draftPost?.id) throw new ContentWriteError(`Wix không trả về ID của bài ${LANG_NAME[lang]} vừa tạo.`);
  return res.draftPost.id;
}

async function blogRevertIfPublished(post: DraftPost): Promise<void> {
  if (post.status === "PUBLISHED") {
    await wixApiFetch(blogPostPath(post.id!), "PATCH", { draftPost: {}, action: "UPDATE_REVERT_TO_DRAFT" });
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message.slice(0, 200) : String(err);
}

/**
 * Creates the Vietnamese post, then its English translation. Both stay drafts
 * until both exist, so a failure never leaves one language published alone.
 */
async function blogCreate(
  form: ContentForm,
  values: FormValues,
  publish: boolean
): Promise<{ id: string; warning?: string }> {
  const data = validate(form, values, allKeys(form));
  const draftPost = { ...blogDraftFields(data, "vi"), language: "vi", memberId: await blogMemberId() };
  const res = (await wixApiFetch("blog/v3/draft-posts", "POST", { draftPost, publish: false })) as { draftPost?: DraftPost };
  const viId = res.draftPost?.id;
  if (!viId) throw new ContentWriteError("Wix không trả về ID của bài vừa tạo.");

  // The English copy starts with the Vietnamese cover; an empty English cover keeps it.
  const enData = { ...data };
  if (!enData[BLOG_COVER_KEYS.en]) delete enData[BLOG_COVER_KEYS.en];
  try {
    const enId = await blogTranslateCopy(viId, "en");
    await wixApiFetch(blogPostPath(enId), "PATCH", {
      draftPost: blogDraftFields(enData, "en"),
      action: publish ? "UPDATE_PUBLISH" : "UPDATE",
    });
  } catch (err) {
    return {
      id: viId,
      warning: `Đã tạo bài tiếng Việt (nháp) nhưng chưa tạo được bài tiếng Anh: ${errorText(err)}. Bấm Lưu để thử lại.`,
    };
  }
  if (publish) await wixApiFetch(`${blogPostPath(viId)}/publish`, "POST", {});
  return { id: viId };
}

/**
 * Saves both languages. Each existing post gets only its changed fields; a
 * missing translation is created from the other post and written in full, so
 * its fields must be filled in. Everything is validated before the first write.
 */
async function blogUpdate(form: ContentForm, id: string, values: FormValues, dirty: string[], publish: boolean): Promise<void> {
  const pair = await blogPair(id);
  const plans = BLOG_LANGS.map((lang) => {
    const post = pair[lang];
    // A new translation is copied with the source's cover (image or video), so
    // its cover is only written when the editor changed it.
    const own = Object.keys(BLOG_LANG_KEYS[lang]);
    const cover = BLOG_COVER_KEYS[lang];
    const keys = post
      ? dirty.filter((k) => blogKeysOf(lang).includes(k))
      : [...own, ...(dirty.includes(cover) ? [cover] : [])];
    return { lang, post, data: keys.length > 0 ? validate(form, values, keys) : null };
  });

  for (const { lang, post, data } of plans) {
    const action = publish ? "UPDATE_PUBLISH" : "UPDATE";
    if (!post) {
      const source = pair[OTHER_LANG[lang]]!;
      const newId = await blogTranslateCopy(source.id!, lang);
      await wixApiFetch(blogPostPath(newId), "PATCH", { draftPost: blogDraftFields(data!, lang), action });
    } else if (data) {
      await wixApiFetch(blogPostPath(post.id!), "PATCH", { draftPost: blogDraftFields(data, lang), action });
    } else if (publish) {
      await wixApiFetch(`${blogPostPath(post.id!)}/publish`, "POST", {});
    }
  }
}

async function blogDelete(id: string): Promise<void> {
  const pair = await blogPair(id);
  for (const post of [pair.vi, pair.en]) {
    if (!post?.id) continue;
    // A published post can't be deleted directly: revert it to draft first (Wix Blog docs).
    await blogRevertIfPublished(post);
    // Not permanent: the post goes to the Wix Blog trash bin and can be restored there.
    await wixApiFetch(blogPostPath(post.id), "DELETE");
  }
}

async function blogPublishState(id: string, action: PublishAction): Promise<void> {
  if (action === "cancel") throw new ContentWriteError("Bài viết không có thao tác huỷ.");
  const pair = await blogPair(id);
  if (action === "publish") {
    const missing = BLOG_LANGS.find((lang) => !pair[lang]);
    if (missing) {
      throw new ContentWriteError(`Chưa có bài ${LANG_NAME[missing]}: mở bài, điền đủ 2 ngôn ngữ rồi bấm Lưu & Public.`);
    }
    for (const post of [pair.vi!, pair.en!]) await wixApiFetch(`${blogPostPath(post.id!)}/publish`, "POST", {});
    return;
  }
  for (const post of [pair.vi, pair.en]) if (post) await blogRevertIfPublished(post);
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
): Promise<{ id: string; warning?: string }> {
  const form = formOf(mod);
  if (id ? !form.capabilities.update : !form.capabilities.create) throw new ContentWriteError("Thao tác này không được hỗ trợ.");
  if (publish && !form.capabilities.publish) throw new ContentWriteError(`${mod.label} không có chế độ public riêng.`);
  const known = new Set(allKeys(form));
  const keys = dirty.filter((k) => known.has(k));

  try {
    if (!id) {
      if (mod.source === "blog") return await blogCreate(form, values, publish);
      if (mod.source === "events") return { id: await eventCreate(form, values, publish) };
      return await cmsCreate(mod, form, values);
    }
    if (mod.source === "blog") await blogUpdate(form, id, values, keys, publish);
    else if (mod.source === "events") await eventUpdate(form, id, values, keys, publish);
    else return { id, warning: await cmsUpdate(mod, form, id, values, keys) };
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
    else await cmsDelete(mod, form, id);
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
