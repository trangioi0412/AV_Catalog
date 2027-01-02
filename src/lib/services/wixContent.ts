/**
 * wixContent.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Server-only, read-only access to the website content areas listed in
 * src/config/contentModules.ts. CMS collections are queried through
 * wix-data/v2; Blog posts through Blog v3 draft posts and Events through
 * Events v3, so drafts are listed too. Each item is reduced to a ContentRow
 * the list view can render without knowing where it came from.
 *
 * Never import this from a Client Component (it uses the Wix API key).
 */

import { wixApiFetch, wixDataFetch, WixServerClientError } from "@/lib/wix/server-client";
import { transformWixImageUrl, wixImageThumbUrl } from "@/lib/utils";
import { isoToVnLocal } from "@/lib/utils/contentValues";
import {
  CONTENT_MODULES,
  FILTER_NONE,
  type ContentModule,
  type ContentModuleKey,
  type ContentReference,
} from "@/config/contentModules";
import { getContentForm } from "@/config/contentForms";
import { findCollectionSchema, queryContentsForEntities } from "@/lib/services/wixMultilingual";

export interface ContentRow {
  id: string;
  title: string;
  subtitle: string;
  /** Thumbnail URL, or null when the item has no image. */
  image: string | null;
  /** ISO date string, or null. */
  date: string | null;
  /** Absolute URL of the item on the public website, or null. */
  url: string | null;
  /** Status text (Blog "PUBLISHED" / "UNPUBLISHED", Events "DRAFT" / "ENDED" …), or null. */
  status: string | null;
  /** Blog: the draft holds edits the live post does not show yet. */
  pendingChanges?: boolean;
  /** false when the item's active flag is off; null when the area has no flag. */
  active: boolean | null;
  /** Extra column values, keyed by field. */
  columns: Record<string, string>;
}

export interface ContentPage {
  rows: ContentRow[];
  total: number;
  /** Shown above the list, e.g. when drafts could not be listed. */
  notice?: string;
}

interface WixDataItem {
  id?: string;
  data?: Record<string, unknown>;
}

interface WixQueryResponse {
  dataItems?: WixDataItem[];
  pagingMetadata?: { total?: number };
}

/** Plain text of a field value: strings as-is (HTML stripped), numbers, arrays joined. */
function toText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") {
    return value.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(toText).filter(Boolean).join(", ");
  const date = toDate(value);
  if (date) {
    // DATETIME column: "dd/mm/yyyy HH:mm", Vietnam time.
    const local = isoToVnLocal(date);
    return local ? `${local.slice(8, 10)}/${local.slice(5, 7)}/${local.slice(0, 4)} ${local.slice(11, 16)}` : "";
  }
  return "";
}

/** Wix dates come back as `{ $date: "..." }` or ISO strings. */
function toDate(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null && "$date" in value) {
    const d = (value as { $date?: unknown }).$date;
    return typeof d === "string" ? d : null;
  }
  return null;
}

/** Image field to a small thumbnail URL. Events store `image://v1/...` without the `wix:` prefix. */
function toImage(value: unknown): string | null {
  if (!value) return null;
  let src: unknown = value;
  if (typeof src === "string" && src.startsWith("image://v1/")) src = `wix:${src}`;
  const url = transformWixImageUrl(src);
  if (!url || url === "/placeholder-image.png") return null;
  return wixImageThumbUrl(url, 160, 160);
}

function toSiteUrl(value: unknown, base: string): string | null {
  const path = toText(value);
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  return `${base}${path.startsWith("/") ? "" : "/"}${path}`;
}

function toRow(mod: ContentModule, item: WixDataItem, base: string): ContentRow {
  const d = item.data ?? {};
  const f = mod.fields;
  const subtitle = (f.subtitle ?? []).map((k) => toText(d[k])).find(Boolean) ?? "";
  const columns: Record<string, string> = {};
  for (const c of mod.columns ?? []) columns[c.field] = toText(d[c.field]);
  return {
    id: String(d._id ?? item.id ?? ""),
    title: toText(d[f.title]) || "(Chưa có tiêu đề)",
    subtitle,
    image: f.image ? toImage(d[f.image]) : null,
    date: (f.date ? toDate(d[f.date]) : null) ?? toDate(d._updatedDate),
    url: f.url ? toSiteUrl(d[f.url], base) : null,
    status: f.status ? toText(d[f.status]) || null : null,
    active: f.active ? d[f.active] !== false : null,
    columns,
  };
}

function buildFilter(mod: ContentModule, search: string, filters: Record<string, string> = {}): Record<string, unknown> {
  const parts: Record<string, unknown>[] = [];
  const q = search.trim();
  if (q) {
    const any = mod.searchFields.map((field) => ({ [field]: { $contains: q } }));
    parts.push(any.length === 1 ? any[0] : { $or: any });
  }
  // Only the module's own filters, so a URL can't filter on arbitrary fields.
  for (const f of mod.filters ?? []) {
    const value = filters[f.field];
    if (!value) continue;
    parts.push(value === FILTER_NONE ? { [f.field]: { $exists: false } } : { [f.field]: { $eq: value } });
  }
  if (parts.length === 0) return {};
  return parts.length === 1 ? parts[0] : { $and: parts };
}

type ListOptions = {
  search?: string;
  /** Module filter field → value (FILTER_NONE: field empty). */
  filters?: Record<string, string>;
  page?: number;
  pageSize?: number;
  websiteUrl: string;
};

export interface ReferenceOption {
  id: string;
  label: string;
}

/** Items of a referenced collection as picker options (at most 1000). */
export async function listReferenceOptions(ref: ContentReference): Promise<ReferenceOption[]> {
  const out: ReferenceOption[] = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const res = (await wixDataFetch("items/query", {
      dataCollectionId: ref.collectionId,
      query: { sort: [{ fieldName: ref.sortField ?? ref.labelField, order: "ASC" }], paging: { limit: 100, offset } },
    })) as WixQueryResponse;
    const items = res.dataItems ?? [];
    for (const it of items) {
      const id = String(it.data?._id ?? it.id ?? "");
      if (id) out.push({ id, label: toText(it.data?.[ref.labelField]) || id });
    }
    if (items.length < 100) break;
  }
  return out;
}

/** Replaces REFERENCE column IDs with the referenced items' names. */
async function resolveRefColumns(mod: ContentModule, rows: ContentRow[]): Promise<void> {
  for (const col of mod.columns ?? []) {
    if (!col.ref) continue;
    const ref = col.ref;
    const ids = [...new Set(rows.map((r) => r.columns[col.field]).filter(Boolean))];
    if (ids.length === 0) continue;
    try {
      const res = (await wixDataFetch("items/query", {
        dataCollectionId: ref.collectionId,
        query: { filter: { _id: { $hasSome: ids } }, paging: { limit: 100 } },
      })) as WixQueryResponse;
      const names = new Map((res.dataItems ?? []).map((it) => [String(it.data?._id ?? it.id), toText(it.data?.[ref.labelField])]));
      for (const row of rows) {
        const id = row.columns[col.field];
        if (id) row.columns[col.field] = names.get(id) || id;
      }
    } catch (err) {
      // IDs stay visible; the list still works.
      console.error(`[wixContent] ${ref.collectionId} names not read:`, (err as Error).message);
    }
  }
}

function absoluteUrl(u: unknown): string | null {
  if (!u || typeof u !== "object") return null;
  const { base, path } = u as { base?: string; path?: string };
  return base && path ? `${base}${path}` : null;
}

function titleFilter(search: string | undefined): Record<string, unknown> {
  const q = (search ?? "").trim();
  return q ? { title: { $contains: q } } : {};
}

// ─── Blog: draft posts (published and unpublished) ─────────────────────────

interface DraftPostSummary {
  id?: string;
  title?: string;
  excerpt?: string;
  status?: string;
  hasUnpublishedChanges?: boolean;
  editedDate?: string;
  firstPublishedDate?: string;
  media?: { wixMedia?: { image?: { id?: string; url?: string }; videoV2?: { posters?: { url?: string }[] } } };
  url?: unknown;
  language?: string;
  translationId?: string;
}

/**
 * The list shows one row per article: the Vietnamese post. Its English
 * translation (same translationId) fills the "en" column and counts toward
 * "unpublished changes".
 */
async function englishTranslations(posts: DraftPostSummary[]): Promise<Map<string, DraftPostSummary>> {
  const ids = posts.map((p) => p.translationId).filter((t): t is string => !!t);
  const out = new Map<string, DraftPostSummary>();
  if (ids.length === 0) return out;
  const res = (await wixApiFetch("blog/v3/draft-posts/query", "POST", {
    query: { filter: { language: "en", translationId: { $in: ids } }, paging: { limit: 100 } },
  })) as { draftPosts?: DraftPostSummary[] };
  for (const p of res.draftPosts ?? []) if (p.translationId) out.set(p.translationId, p);
  return out;
}

function blogCoverThumb(post: DraftPostSummary): string | null {
  const img = post.media?.wixMedia?.image;
  const url =
    img?.url ||
    (img?.id ? `https://static.wixstatic.com/media/${img.id}` : "") ||
    post.media?.wixMedia?.videoV2?.posters?.[0]?.url ||
    "";
  return url ? toImage(url) : null;
}

async function listBlogPosts(opts: ListOptions, page: number, pageSize: number): Promise<ContentPage> {
  const res = (await wixApiFetch("blog/v3/draft-posts/query", "POST", {
    query: {
      filter: { language: "vi", ...titleFilter(opts.search) },
      sort: [{ fieldName: "editedDate", order: "DESC" }],
      paging: { limit: pageSize, offset: (page - 1) * pageSize },
    },
    fieldsets: ["URL"],
  })) as { draftPosts?: DraftPostSummary[]; pagingMetadata?: { total?: number } };

  const posts = res.draftPosts ?? [];
  const english = await englishTranslations(posts);
  const rows = posts.map((p): ContentRow => {
    const en = p.translationId ? english.get(p.translationId) : undefined;
    return {
      id: p.id ?? "",
      title: p.title?.trim() || "(Chưa có tiêu đề)",
      subtitle: toText(p.excerpt),
      image: blogCoverThumb(p),
      date: p.editedDate ?? p.firstPublishedDate ?? null,
      url: p.status === "PUBLISHED" ? absoluteUrl(p.url) : null,
      status: p.status ?? null,
      pendingChanges: p.hasUnpublishedChanges === true || !en || en.hasUnpublishedChanges === true || en.status !== p.status,
      active: null,
      columns: { en: en ? en.title?.trim() || "(Chưa có tiêu đề)" : "Chưa có bản tiếng Anh" },
    };
  });
  return { rows, total: res.pagingMetadata?.total ?? rows.length };
}

// ─── Events v3 (drafts included when the API key may read them) ────────────

interface EventSummary {
  id?: string;
  title?: string;
  status?: string;
  location?: { name?: string; address?: { formattedAddress?: string } };
  dateAndTimeSettings?: { startDate?: string };
  mainImage?: { id?: string; url?: string };
  eventPageUrl?: unknown;
}

function isPermissionError(err: unknown): boolean {
  return (
    err instanceof WixServerClientError &&
    (err.status === 403 || /PERMISSION_DENIED|Requires \S+ permission/i.test(err.message))
  );
}

async function listEvents(opts: ListOptions, page: number, pageSize: number): Promise<ContentPage> {
  const body = {
    query: {
      filter: titleFilter(opts.search),
      sort: [{ fieldName: "dateAndTimeSettings.startDate", order: "DESC" }],
      paging: { limit: pageSize, offset: (page - 1) * pageSize },
    },
    fields: ["DETAILS", "URLS"],
  };
  let notice: string | undefined;
  let res: { events?: EventSummary[]; pagingMetadata?: { total?: number } };
  try {
    res = (await wixApiFetch("events/v3/events/query", "POST", { ...body, includeDrafts: true })) as typeof res;
  } catch (err) {
    if (!isPermissionError(err)) throw err;
    res = (await wixApiFetch("events/v3/events/query", "POST", body)) as typeof res;
    notice =
      "Chưa hiện sự kiện nháp: API key Wix thiếu quyền đọc sự kiện nháp (Wix Events). Thêm quyền trong Wix Dashboard → Settings → API Keys.";
  }

  const rows = (res.events ?? []).map(
    (e): ContentRow => ({
      id: e.id ?? "",
      title: e.title?.trim() || "(Chưa có tiêu đề)",
      subtitle: e.location?.name || e.location?.address?.formattedAddress || "",
      image: e.mainImage?.url
        ? toImage(e.mainImage.url)
        : e.mainImage?.id
          ? toImage(`https://static.wixstatic.com/media/${e.mainImage.id}`)
          : null,
      date: e.dateAndTimeSettings?.startDate ?? null,
      url: e.status && e.status !== "DRAFT" ? absoluteUrl(e.eventPageUrl) : null,
      status: e.status ?? null,
      active: null,
      columns: {},
    })
  );
  return { rows, total: res.pagingMetadata?.total ?? rows.length, notice };
}

/** One page of items of a content area, ordered per the module's sort. */
export async function listContentItems(mod: ContentModule, opts: ListOptions): Promise<ContentPage> {
  const pageSize = opts.pageSize ?? 20;
  const page = Math.max(1, opts.page ?? 1);
  if (mod.source === "blog") return listBlogPosts(opts, page, pageSize);
  if (mod.source === "events") return listEvents(opts, page, pageSize);

  const res = (await wixDataFetch("items/query", {
    dataCollectionId: mod.collectionId,
    query: {
      filter: buildFilter(mod, opts.search ?? "", opts.filters),
      sort: [mod.sort, ...(mod.thenSort ?? [])].map((s) => ({ fieldName: s.field, order: s.order })),
      paging: { limit: pageSize, offset: (page - 1) * pageSize },
    },
    returnTotalCount: true,
  })) as WixQueryResponse;

  const rows = (res.dataItems ?? []).map((item) => toRow(mod, item, opts.websiteUrl));
  const [notice] = await Promise.all([fillTranslationColumn(mod, rows), resolveRefColumns(mod, rows)]);
  return { rows, total: res.pagingMetadata?.total ?? 0, notice };
}

/**
 * Areas whose form saves an English translation (contentForms `translations`)
 * show the translated title in the "en" column. Returns a notice when the
 * translations could not be read; the list itself still shows.
 */
async function fillTranslationColumn(mod: ContentModule, rows: ContentRow[]): Promise<string | undefined> {
  const tr = getContentForm(mod.key)?.translations;
  if (!tr || !(mod.columns ?? []).some((c) => c.field === "en") || rows.length === 0) return undefined;
  try {
    const schema = await findCollectionSchema(mod.collectionId);
    if (!schema) return "Collection này chưa bật dịch trong Wix Multilingual.";
    const contents = await queryContentsForEntities(schema.id, rows.map((r) => r.id), tr.locale);
    for (const row of rows) {
      const text = contents.get(row.id)?.fields[mod.fields.title]?.textValue?.trim();
      row.columns.en = text || "Chưa có bản tiếng Anh";
    }
    return undefined;
  } catch (err) {
    console.error(`[wixContent] translations of ${mod.collectionId} not read:`, (err as Error).message);
    for (const row of rows) row.columns.en = "";
    return "Không đọc được bản tiếng Anh từ Wix Multilingual.";
  }
}

/** Item count of one area. */
async function countItems(mod: ContentModule): Promise<number> {
  if (mod.source === "blog") {
    const blog = (await wixApiFetch("blog/v3/draft-posts/query", "POST", {
      query: { filter: { language: "vi" }, paging: { limit: 1 } },
    })) as {
      pagingMetadata?: { total?: number };
    };
    return blog.pagingMetadata?.total ?? 0;
  }
  const res = (await wixDataFetch("items/query", {
    dataCollectionId: mod.collectionId,
    query: { paging: { limit: 1 } },
    returnTotalCount: true,
  })) as WixQueryResponse;
  return res.pagingMetadata?.total ?? 0;
}

/** Item count per area; null for an area whose query failed. */
export async function getContentCounts(): Promise<Record<ContentModuleKey, number | null>> {
  const entries = await Promise.all(
    CONTENT_MODULES.map(async (mod) => {
      try {
        return [mod.key, await countItems(mod)] as const;
      } catch (err) {
        console.error(`[wixContent] count failed for ${mod.collectionId}:`, (err as Error).message);
        return [mod.key, null] as const;
      }
    })
  );
  return Object.fromEntries(entries) as Record<ContentModuleKey, number | null>;
}

/** Wix dashboard page where the area's items are edited. */
export function wixDashboardUrl(mod: ContentModule): string | null {
  const siteId = process.env.WIX_SITE_ID;
  if (!siteId) return null;
  const base = `https://manage.wix.com/dashboard/${siteId}`;
  if (mod.source === "blog") return `${base}/blog/posts`;
  if (mod.source === "events") return `${base}/events`;
  return `${base}/database/data/${encodeURIComponent(mod.collectionId)}`;
}
