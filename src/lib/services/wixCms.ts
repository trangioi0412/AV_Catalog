import { cache } from "react";
import { normalizeName } from "../utils/productName";

/**
 * Must match `export const revalidate` in `app/products/[slug]/page.tsx` —
 * that route-segment export has to be a static literal (Next.js can't
 * statically analyze an imported reference there), so this constant only
 * covers the `fetch()`-level `next.revalidate` calls below; keep both in sync
 * by hand if this number ever changes.
 */
const PUBLIC_PAGE_REVALIDATE_SECONDS = 3600;

export interface WixBrand {
  _id: string;
  name: string;
  websiteUrl: string;
  sitemapUrl: string;
  apiUrl: string;
  isActive: boolean;
}

export interface WixProduct {
  _id?: string;
  Category: string;
  Product: string;
  Title: string;
  productItem?: string;
  Series?: string;
  MainFeature?: string;
  ProductOverview?: string;
  TechnicalSpecifications?: string | any[] | Record<string, any>; // Stored as array, object, or stringified JSON/text
  image?: string;
  Brand: string; // Wix Brand CMS ID
  Datasheet?: string;
  document?: string;
  Document?: string;
  slug?: string;
  galleryImages?: string[];
  Manual?: string;
  Brochure?: string;
  Firmware?: string;
  Videos?: string;
  CompatibleProducts?: string;
  CompatibleRooms?: string;
  CompatibleSolutions?: string;
}

/** Lightweight product record used for image-sync (only fields we need). */
export interface ProductImageItem {
  _id: string;
  productName: string;
  image?: string;
  galleryImages?: string[];
}

/** Result from uploading a single file to Wix Media Manager. */
export interface WixMediaUploadResult {
  wixUrl: string;      // e.g. wix:image://v1/xxxxxxxx/filename.jpg
  fileName: string;
}

/** Result of patching image fields on a single CMS item. */
export interface WixPatchResult {
  _id: string;
  success: boolean;
  error?: string;
}

export function getWixHeaders(): Record<string, string> | null {
  const apiKey = process.env.WIX_API_KEY;
  const siteId = process.env.WIX_SITE_ID;

  if (!apiKey || !siteId) {
    return null;
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: apiKey,
    "wix-site-id": siteId,
  };

  return headers;
}

/**
 * Defensive parser to extract item data regardless of flat or nested structure.
 */
function normalizeCmsItem<T>(item: any): T {
  if (!item) return {} as T;

  // Extract ID
  const id = item._id || item.id || item.dataItem?._id || item.dataItem?.id;

  // Extract data fields
  const rawData = item.data || item.dataItem?.data || item;

  // Defensively align field casing for crucial properties
  const Title = rawData.Title || rawData.title || "";
  const Product = rawData.Product || rawData.product || "";
  const Brand = rawData.Brand || rawData.brand || "";
  const image = rawData.image || rawData.Image || "";
  const document = rawData.document || rawData.Document || "";
  const Datasheet = rawData.Datasheet || rawData.datasheet || "";

  return {
    _id: id,
    ...rawData,
    Title,
    Product,
    Brand,
    image,
    document,
    Datasheet,
  } as T;
}

/**
 * Fetch all active brands from the Wix "Brand" collection.
 */
export function getFallbackBrandsList(): WixBrand[] {
  return [
    {
      _id: "crestron",
      name: "Crestron",
      websiteUrl: "https://www.crestron.com",
      sitemapUrl: "https://www.crestron.com/sitemap.xml",
      apiUrl: "",
      isActive: true,
    },
    {
      _id: "extron",
      name: "Extron",
      websiteUrl: "https://www.extron.com",
      sitemapUrl: "https://www.extron.com/sitemap.xml",
      apiUrl: "",
      isActive: true,
    },
    {
      _id: "neat",
      name: "Neat",
      websiteUrl: "https://neat.no",
      sitemapUrl: "https://neat.no/sitemap.xml",
      apiUrl: "",
      isActive: true,
    },
    {
      _id: "shure",
      name: "Shure",
      websiteUrl: "https://www.shure.com",
      sitemapUrl: "https://www.shure.com/sitemap.xml",
      apiUrl: "",
      isActive: true,
    },
    {
      _id: "logitech",
      name: "Logitech",
      websiteUrl: "https://www.logitech.com",
      sitemapUrl: "https://www.logitech.com/sitemap.xml",
      apiUrl: "",
      isActive: true,
    },
    {
      _id: "qsc",
      name: "QSC",
      websiteUrl: "https://www.qsys.com",
      sitemapUrl: "https://www.qsys.com/sitemap.xml",
      apiUrl: "",
      isActive: true,
    },
    {
      _id: "biamp",
      name: "Biamp",
      websiteUrl: "https://www.biamp.com",
      sitemapUrl: "https://www.biamp.com/sitemap.xml",
      apiUrl: "",
      isActive: true,
    },
    {
      _id: "cisco",
      name: "Cisco",
      websiteUrl: "https://www.cisco.com",
      sitemapUrl: "https://www.cisco.com/sitemap.xml",
      apiUrl: "",
      isActive: true,
    },
    {
      _id: "poly",
      name: "Poly",
      websiteUrl: "https://www.hp.com",
      sitemapUrl: "https://www.hp.com/sitemap.xml",
      apiUrl: "",
      isActive: true,
    },
    {
      _id: "yamaha",
      name: "Yamaha",
      websiteUrl: "https://www.yamaha.com",
      sitemapUrl: "https://www.yamaha.com/sitemap.xml",
      apiUrl: "",
      isActive: true,
    },
    {
      _id: "sony",
      name: "Sony",
      websiteUrl: "https://www.sony.com",
      sitemapUrl: "https://www.sony.com/sitemap.xml",
      apiUrl: "",
      isActive: true,
    },
    {
      _id: "jabra",
      name: "Jabra",
      websiteUrl: "https://www.jabra.com",
      sitemapUrl: "https://www.jabra.com/sitemap.xml",
      apiUrl: "",
      isActive: true,
    },
  ];
}

/**
 * Fetch all active brands from the Wix "Brand" collection.
 *
 * `fetchCacheInit` controls Next.js's fetch caching for this request only —
 * it does not change anything else about the query/response handling. Admin
 * tools (`getActiveBrands`) always want live data (`cache: "no-store"`); the
 * public product page uses the ISR-cached variant below instead, because an
 * uncached fetch anywhere in a page's render tree forces the *whole route*
 * to render dynamically on every request under Next's default caching mode
 * — silently defeating that page's `export const revalidate`.
 */
async function queryActiveBrands(fetchCacheInit: Pick<RequestInit, "cache" | "next">): Promise<WixBrand[]> {
  const headers = getWixHeaders();
  if (!headers) {
    console.warn("Wix credentials not configured — skipping getActiveBrands");
    return getFallbackBrandsList();
  }
  const url = "https://www.wixapis.com/wix-data/v2/items/query";

  let items: any[] = [];
  try {
    // Fetch all brands from brand. We query without filters so it won't fail if fields are missing in CMS schema
    const response = await fetch(url, {
      method: "POST",
      headers,
      ...fetchCacheInit,
      body: JSON.stringify({
        dataCollectionId: "brand",
        query: {
          paging: {
            limit: 100,
          },
        },
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      
      // If collection does not exist, use fallback brands gracefully without triggering error logs
      if (response.status === 404 || text.includes("WDE0025")) {
        console.warn("[Wix CMS] 'brand' collection does not exist in Wix. Using fallback brand records.");
        return getFallbackBrandsList();
      }

      console.error(`[Wix CMS] getActiveBrands failed. Status: ${response.status}, text: ${text}`);
      throw new Error(`Failed to query Wix Brands: ${response.statusText} (${text})`);
    }

    const json = await response.json();
    items = json.items || json.dataItems || [];
    console.log(`[Wix CMS] getActiveBrands succeeded, returned ${items.length} items`);
  } catch (err: any) {
    console.warn(`[Wix CMS] Falling back to default brand records: ${err.message || err}`);
    return getFallbackBrandsList();
  }

  // Default URLs fallback for known brands if the user hasn't added these fields to Wix CMS yet
  const fallbackBrandUrls: Record<string, { websiteUrl?: string; sitemapUrl?: string; apiUrl?: string }> = {
    "crestron": {
      websiteUrl: "https://www.crestron.com",
      sitemapUrl: "https://www.crestron.com/sitemap.xml",
    },
    "extron": {
      websiteUrl: "https://www.extron.com",
      sitemapUrl: "https://www.extron.com/sitemap.xml",
    },
    "neat": {
      websiteUrl: "https://neat.no",
      sitemapUrl: "https://neat.no/sitemap.xml",
    },
    "shure": {
      websiteUrl: "https://www.shure.com",
      sitemapUrl: "https://www.shure.com/sitemap.xml",
    },
  };

  const brands = items.map((item: any) => {
    const brand = normalizeCmsItem<WixBrand>(item);

    // Fallback display title to name if missing
    if (!brand.name && (item.title || item.data?.title)) {
      brand.name = item.title || item.data?.title;
    }

    const key = (brand.name || "").toLowerCase().trim();
    const fallback = fallbackBrandUrls[key];
    if (fallback) {
      if (!brand.websiteUrl) brand.websiteUrl = fallback.websiteUrl || "";
      if (!brand.sitemapUrl) brand.sitemapUrl = fallback.sitemapUrl || "";
      if (!brand.apiUrl) brand.apiUrl = fallback.apiUrl || "";
    }

    return brand;
  });

  // Filter in-memory: default to true unless explicitly marked as inactive
  return brands.filter((b: WixBrand) => b.isActive !== false);
}

/** Admin/tooling use — always live data, never cached. */
export async function getActiveBrands(): Promise<WixBrand[]> {
  return queryActiveBrands({ cache: "no-store" });
}

/**
 * Public product page use — ISR-cached (see `queryActiveBrands` doc above).
 * Memoized per request with React `cache` on top of Next's fetch cache, so a
 * page that calls this more than once in the same render doesn't repeat the
 * query.
 */
export const getActiveBrandsForPublicPage = cache(async (): Promise<WixBrand[]> => {
  return queryActiveBrands({ next: { revalidate: PUBLIC_PAGE_REVALIDATE_SECONDS } });
});

/**
 * Fetch all products from the Wix "Products" collection, handles automatic
 * pagination. See `queryActiveBrands` doc above for why `fetchCacheInit`
 * exists — admin tools want `getAllProducts()` (always live); the public
 * product page wants `getAllProductsForPublicPage()` (ISR-cached) instead.
 */
async function queryAllProducts(
  fetchCacheInit: Pick<RequestInit, "cache" | "next">,
  // Wix accepts up to 1000 per page. Cached (fetch-cache) callers must keep
  // pages small: Next's data cache rejects entries over 2MB.
  pageSize = 100
): Promise<WixProduct[]> {
  const headers = getWixHeaders();
  if (!headers) {
    console.warn("Wix credentials not configured — skipping getAllProducts");
    return [];
  }
  const url = "https://www.wixapis.com/wix-data/v2/items/query";

  let allProducts: WixProduct[] = [];
  let offset = 0;
  let hasMore = true;
  const limit = pageSize;

  while (hasMore) {
    const response = await fetch(url, {
      method: "POST",
      headers,
      ...fetchCacheInit,
      body: JSON.stringify({
        dataCollectionId: "Import1",
        query: {
          paging: {
            limit,
            offset,
          },
        },
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(`[Wix CMS] getAllProducts query failed. Status: ${response.status}, text: ${text}`);
      throw new Error(`Failed to query Wix Products: ${response.statusText} (${text})`);
    }

    const json = await response.json();
    const items = json.items || json.dataItems || [];
    console.log(`[Wix CMS] getAllProducts batch succeeded, offset: ${offset}, items: ${items.length}`);
    const normalized = items.map((item: any) => normalizeCmsItem<WixProduct>(item));
    allProducts = allProducts.concat(normalized);

    // Pagination check
    const count = json.pagingMetadata?.count ?? items.length;
    if (count < limit) {
      hasMore = false;
    } else {
      offset += limit;
    }
  }

  return allProducts;
}

/** Admin/tooling use — always live data, never cached. */
export async function getAllProducts(): Promise<WixProduct[]> {
  // no-store is not subject to the fetch-cache 2MB limit, so use max-size
  // pages: ~1,300 products is 2 requests instead of 13 sequential ones.
  return queryAllProducts({ cache: "no-store" }, 1000);
}

// ─── Short-lived admin read cache ─────────────────────────────────────────
// The admin dashboard reads the whole product + brand collections on every
// visit. Next's data cache (unstable_cache / fetch cache) rejects entries over
// 2MB and the full product list is several MB, so this is a plain in-process
// TTL cache. Concurrent callers share one in-flight request; failures are not
// cached. CMS writes in this module call invalidateAdminCmsCache().
const ADMIN_CACHE_TTL_MS = 60_000;

type AdminCacheEntry = { value?: unknown; expiresAt: number; inflight?: Promise<unknown> };
const adminCache = new Map<string, AdminCacheEntry>();
// Bumped on every invalidation: a read that started before a write must not
// store its (pre-write) result after the cache was cleared.
let adminCacheGeneration = 0;

function readThroughAdminCache<T>(key: string, load: () => Promise<T>): Promise<T> {
  const entry = adminCache.get(key);
  if (entry?.inflight) return entry.inflight as Promise<T>;
  if (entry && "value" in entry && entry.expiresAt > Date.now()) {
    return Promise.resolve(entry.value as T);
  }
  const generation = adminCacheGeneration;
  const inflight = load().then(
    (value) => {
      if (generation === adminCacheGeneration) {
        adminCache.set(key, { value, expiresAt: Date.now() + ADMIN_CACHE_TTL_MS });
      }
      return value;
    },
    (err) => {
      if (generation === adminCacheGeneration) adminCache.delete(key);
      throw err;
    }
  );
  adminCache.set(key, { expiresAt: 0, inflight });
  return inflight;
}

/** Drops cached admin reads so the next dashboard load fetches live data. */
export function invalidateAdminCmsCache(): void {
  adminCacheGeneration++;
  adminCache.clear();
}

/** getAllProducts() behind the 60s admin read cache (dashboard use). */
export function getAllProductsCached(): Promise<WixProduct[]> {
  return readThroughAdminCache("products", getAllProducts);
}

/** getActiveBrands() behind the 60s admin read cache (dashboard use). */
export function getActiveBrandsCached(): Promise<WixBrand[]> {
  return readThroughAdminCache("brands", getActiveBrands);
}

/**
 * Public product page use — ISR-cached. Memoized per request with React
 * `cache` on top of Next's fetch cache, so a page that calls this more than
 * once in the same render (e.g. `RelatedProducts` plus `getProductBySlug`'s
 * fallback scan) only pays for the paginated fetch once.
 */
export const getAllProductsForPublicPage = cache(async (): Promise<WixProduct[]> => {
  return queryAllProducts({ next: { revalidate: PUBLIC_PAGE_REVALIDATE_SECONDS } });
});

let knownCollectionKeys: Set<string> | null = null;

async function getCollectionKeys(): Promise<Set<string>> {
  if (knownCollectionKeys) return knownCollectionKeys;
  
  try {
    const headers = getWixHeaders();
    if (!headers) return new Set();
    const url = "https://www.wixapis.com/wix-data/v2/items/query";
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        dataCollectionId: "Import1",
        query: { paging: { limit: 1 } }
      })
    });
    
    if (response.ok) {
      const json = await response.json();
      const items = json.items || json.dataItems || [];
      if (items.length > 0) {
        const item = items[0];
        const rawData = item.data || item.dataItem?.data || item;
        knownCollectionKeys = new Set(Object.keys(rawData));
        console.log("[Wix CMS] Detected existing collection keys:", Array.from(knownCollectionKeys));
        return knownCollectionKeys;
      }
    }
  } catch (err) {
    console.warn("[Wix CMS] Failed to query collection keys for normalization:", err);
  }
  return new Set();
}

/**
 * Query Wix CMS for a product with a matching model name.
 */
export async function findExistingProductByModel(modelName: string): Promise<any | null> {
  const headers = getWixHeaders();
  if (!headers) return null;
  const url = "https://www.wixapis.com/wix-data/v2/items/query";

  try {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        dataCollectionId: "Import1",
        query: {
          filter: {
            $or: [
              { Product: { $eq: modelName } },
              { product: { $eq: modelName } },
            ],
          },
          paging: { limit: 1 },
        },
      }),
    });

    if (!response.ok) {
      return null;
    }

    const json = await response.json();
    const items = json.items || json.dataItems || [];
    return items[0] || null;
  } catch (err) {
    console.error("[Wix CMS] findExistingProductByModel error:", err);
    return null;
  }
}

/**
 * Find the CMS row an import row should upsert into.
 *
 * `productItem` (the Excel "product (item)" column, e.g. "EV2740S",
 * "VIS-CATC-C") is the unique model code and is tried first. `Product` is NOT
 * unique for every brand: for EIZO/Vissonic it holds the product line
 * ("New Standard", "Premium", ...) shared by 10-20 models, so upserting by
 * `Product` alone made every model of a line overwrite the same CMS row --
 * a 200-row EIZO sheet ended up as 18 CMS products (one per line).
 *
 * When `productItem` is given but not found, the only fallback is a row whose
 * `Product` equals that model code (brands that keep the model in `Product`);
 * it never falls back to matching by the row's own `Product` value.
 */
export async function findExistingProductForUpsert(product: {
  Product?: string;
  productItem?: string;
}): Promise<any | null> {
  const item = typeof product.productItem === "string" ? product.productItem.trim() : "";
  if (!item) {
    return product.Product ? findExistingProductByModel(product.Product) : null;
  }

  const headers = getWixHeaders();
  if (!headers) return null;
  const url = "https://www.wixapis.com/wix-data/v2/items/query";

  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      dataCollectionId: "Import1",
      query: {
        filter: { $or: [{ productItem: { $eq: item } }, { ProductItem: { $eq: item } }] },
        paging: { limit: 1 },
      },
    }),
  });
  // Unlike findExistingProductByModel, don't swallow a failed lookup: treating
  // it as "not found" would insert a duplicate of an existing product.
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`[Wix CMS] Lookup by productItem "${item}" failed: ${response.status} (${text})`);
  }
  const json = await response.json();
  const items = json.items || json.dataItems || [];
  if (items[0]) return items[0];

  return findExistingProductByModel(item);
}

export interface CmsFieldDiff {
  field: string;
  localValue: string;
  cmsValue: string;
  status: "same" | "different" | "missing_in_cms" | "missing_locally";
}

export interface CmsCompareResult {
  found: boolean;
  cmsItemId?: string;
  diffs: CmsFieldDiff[];
}

/**
 * Compares a Catalog Upload row's fields against its matching Wix CMS record
 * (looked up by Product/model name, same match used by insertProduct's
 * upsert). Read-only — never writes anything. Used by the "So sánh với CMS"
 * action so a reviewer can see what's missing/different before deciding
 * whether to push a fix.
 */
export async function compareProductWithCms(local: {
  Category?: string;
  Product?: string;
  Title?: string;
  Series?: string;
  MainFeature?: string;
  ProductOverview?: string;
  TechnicalSpecifications?: string;
  Brand?: string;
  productItem?: string;
}): Promise<CmsCompareResult> {
  if (!local.Product && !local.productItem) return { found: false, diffs: [] };

  const existingItem = await findExistingProductForUpsert(local);
  if (!existingItem) return { found: false, diffs: [] };

  const cmsItemId = existingItem._id || existingItem.id || existingItem.dataItem?._id || existingItem.dataItem?.id;
  const cmsData: Record<string, any> = existingItem.data || existingItem.dataItem?.data || existingItem;

  const getCms = (upperKey: string, lowerKey: string): any => cmsData[upperKey] ?? cmsData[lowerKey];

  // Brand is stored in CMS as a Brand collection reference ID, not a name —
  // resolve it back to a name so it's comparable to the local Brand string.
  let cmsBrandName = "";
  const cmsBrandId = getCms("Brand", "brand");
  if (cmsBrandId && typeof cmsBrandId === "string") {
    try {
      const brands = await getActiveBrands();
      cmsBrandName = brands.find((b) => b._id === cmsBrandId)?.name || cmsBrandId;
    } catch {
      cmsBrandName = cmsBrandId;
    }
  }

  const stringifyMaybeJson = (val: unknown): string => {
    if (val == null) return "";
    if (typeof val === "string") return val;
    try {
      return JSON.stringify(val);
    } catch {
      return String(val);
    }
  };

  const fieldsToCompare: { field: string; local: string; cms: string }[] = [
    { field: "Category", local: local.Category || "", cms: String(getCms("Category", "category") || "") },
    { field: "Title", local: local.Title || "", cms: String(getCms("Title", "title") || "") },
    { field: "Series", local: local.Series || "", cms: String(getCms("Series", "series") || "") },
    { field: "Main Feature", local: local.MainFeature || "", cms: String(getCms("MainFeature", "mainFeature") || "") },
    { field: "Product Overview", local: local.ProductOverview || "", cms: String(getCms("ProductOverview", "productOverview") || "") },
    {
      field: "Technical Specifications",
      local: local.TechnicalSpecifications || "",
      cms: stringifyMaybeJson(getCms("TechnicalSpecifications", "technicalSpecifications")),
    },
    { field: "Brand", local: local.Brand || "", cms: cmsBrandName },
  ];

  const diffs: CmsFieldDiff[] = fieldsToCompare.map(({ field, local: localValue, cms: cmsValue }) => {
    let status: CmsFieldDiff["status"];
    if (!cmsValue && localValue) status = "missing_in_cms";
    else if (!localValue && cmsValue) status = "missing_locally";
    else if (localValue.trim() === cmsValue.trim()) status = "same";
    else status = "different";
    return { field, localValue, cmsValue, status };
  });

  return { found: true, cmsItemId, diffs };
}

/**
 * Writes a small, specific set of fields directly onto an EXISTING Wix CMS
 * product record (matched by model name) — a true partial update that
 * leaves every other field untouched. Never creates a new record (returns
 * `found: false` if there's no match). Used to push a human-approved value
 * (e.g. a corrected translation, or a field flagged different by CMS Sync)
 * back to CMS after a comparison — this is the write counterpart to that
 * read-only comparison, so it must NEVER touch fields outside `fields`.
 *
 * Uses Wix Data's "Patch Data Item" endpoint (PATCH, `fieldModifications`),
 * NOT "Update Data Item" (PUT, a full `dataItem.data` replace) — Wix's own
 * docs for Update Data Item are explicit: "After an item is updated, it
 * only contains the fields included in the `dataItem.data` payload... If
 * the existing item has fields with values and those fields aren't
 * included in the updated item, their values are lost." An earlier version
 * of this function used PUT with only the changed fields in `data`, which
 * silently wiped every OTHER field (Category, Series, TechnicalSpecifications,
 * Brand, images, etc.) on the product every single time it ran.
 *
 * `options.itemId`: pass the CMS item's real `_id` when the caller already
 * has it (e.g. a row pulled via pullCmsCatalogAsSheets(), which carries it
 * as ProductRow.cmsItemId) to PATCH that exact record directly, skipping
 * findExistingProductByModel(modelName) entirely. That name-based lookup
 * filters on `Product: {$eq: modelName}` with `paging.limit: 1` and NO
 * uniqueness guarantee — if `modelName` is blank (a real, observed case:
 * some CMS rows simply have no Product/model code filled in) or happens to
 * collide with another row, Wix returns an arbitrary matching item and this
 * function then patches THAT one instead of the product the caller meant,
 * silently corrupting an unrelated product's Category/etc. Always prefer
 * passing `options.itemId` when it's available.
 */
export async function updateCmsProductFields(
  modelName: string,
  fields: Partial<Pick<WixProduct, "Category" | "Title" | "Series" | "MainFeature" | "ProductOverview" | "TechnicalSpecifications">> & {
    /** English Technical Specifications (CMS key `specEN`), same shapes as TechnicalSpecifications. */
    specEN?: WixProduct["TechnicalSpecifications"];
  },
  options?: { itemId?: string }
): Promise<{ found: boolean; success: boolean; itemId?: string; error?: string }> {
  invalidateAdminCmsCache();
  const headers = getWixHeaders();
  if (!headers) return { found: false, success: false, error: "Wix credentials not configured." };

  let itemId: string | undefined = options?.itemId;
  let existingData: Record<string, any> = {};

  if (itemId) {
    // Caller already resolved the exact record — no name-based lookup, no ambiguity.
  } else {
    if (!modelName.trim()) {
      return { found: false, success: false, error: "Không có model name để tìm sản phẩm trên CMS (modelName trống)." };
    }
    const existingItem = await findExistingProductByModel(modelName);
    if (!existingItem) return { found: false, success: false, error: `Không tìm thấy "${modelName}" trên CMS.` };
    itemId = existingItem._id || existingItem.id || existingItem.dataItem?._id || existingItem.dataItem?.id;
    existingData = existingItem.data || existingItem.dataItem?.data || existingItem;
  }

  const cmsKeysMap: Record<string, string> = {
    Category: "category",
    Title: "title",
    Series: "series",
    MainFeature: "mainFeature",
    ProductOverview: "productOverview",
    TechnicalSpecifications: "technicalSpecifications",
  };

  const fieldModifications: { fieldPath: string; action: "SET_FIELD"; setFieldOptions: { value: unknown } }[] = [];
  Object.entries(fields).forEach(([prop, val]) => {
    if (val === undefined) return;
    const standardKey = cmsKeysMap[prop] || prop;
    // Match the collection's existing casing for this field, same approach as buildCmsData.
    const targetKey = Object.prototype.hasOwnProperty.call(existingData, prop) ? prop : standardKey;

    // Same JSON-string-to-real-array/object normalization buildCmsData() applies
    // for a fresh insertProduct() write — without it, a caller passing AI Fix's
    // stringified specs (e.g. from the CMS AI Review tool) would store the
    // literal JSON text as the field value instead of a real array, unlike
    // every other product record in the collection.
    let value: unknown = val;
    if ((prop === "TechnicalSpecifications" || prop === "specEN") && typeof value === "string") {
      const trimmed = value.trim();
      if ((trimmed.startsWith("[") && trimmed.endsWith("]")) || (trimmed.startsWith("{") && trimmed.endsWith("}"))) {
        try {
          value = JSON.parse(trimmed);
        } catch (err) {
          console.warn("[Wix CMS] Failed to parse TechnicalSpecifications JSON string in updateCmsProductFields:", err);
        }
      }
    }

    fieldModifications.push({ fieldPath: targetKey, action: "SET_FIELD", setFieldOptions: { value } });
  });

  if (fieldModifications.length === 0) {
    return { found: true, success: false, itemId, error: "No fields to update." };
  }

  try {
    const url = `https://www.wixapis.com/wix-data/v2/items/${itemId}`;
    const response = await fetch(url, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        dataCollectionId: "Import1",
        patch: { dataItemId: itemId, fieldModifications },
      }),
    });
    if (!response.ok) {
      const text = await response.text();
      return { found: true, success: false, itemId, error: `${response.statusText} (${text})` };
    }
    console.log(`[Wix CMS] Patched field(s) [${fieldModifications.map((f) => f.fieldPath).join(", ")}] on product: ${modelName}`);
    return { found: true, success: true, itemId };
  } catch (err) {
    return { found: true, success: false, itemId, error: err instanceof Error ? err.message : String(err) };
  }
}

async function buildCmsData(product: WixProduct, existingItemData?: any): Promise<Record<string, any>> {
  const data: Record<string, any> = {};
  
  // Use keys from existing item if provided, otherwise detect from collection
  const dbKeys = existingItemData 
    ? new Set(Object.keys(existingItemData)) 
    : await getCollectionKeys();

  const cmsKeysMap: Record<string, string> = {
    Category: "category",
    Product: "product",
    Title: "title",
    productItem: "productItem",
    Series: "series",
    MainFeature: "mainFeature",
    ProductOverview: "productOverview",
    TechnicalSpecifications: "technicalSpecifications",
    image: "image",
    Brand: "brand",
    Datasheet: "datasheet",
    document: "document",
    Document: "document",
    slug: "slug",
    galleryImages: "galleryImages",
    Manual: "manual",
    Brochure: "brochure",
    Firmware: "firmware",
    Videos: "videos",
    CompatibleProducts: "compatibleProducts",
    CompatibleRooms: "compatibleRooms",
    CompatibleSolutions: "compatibleSolutions"
  };

  Object.entries(cmsKeysMap).forEach(([prop, standardKey]) => {
    let val = product[prop as keyof WixProduct];
    if (val !== undefined && val !== null) {
      // Find which key is in dbKeys
      let targetKey = standardKey;
      if (dbKeys.has(prop)) {
        targetKey = prop; // existing item uses the uppercase version
      } else if (dbKeys.has(standardKey)) {
        targetKey = standardKey; // existing item uses the lowercase version
      } else {
        // Fallback: If neither exists in the database yet, use the standard key (lowercase/camelCase)
        targetKey = standardKey;
      }

      // If it is the TechnicalSpecifications field and it is a JSON string, parse it to store it as a real Array/Object in Wix CMS.
      if (prop === "TechnicalSpecifications" && typeof val === "string") {
        const trimmed = val.trim();
        if (
          (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
          (trimmed.startsWith("{") && trimmed.endsWith("}"))
        ) {
          try {
            val = JSON.parse(trimmed);
          } catch (err) {
            console.warn("[Wix CMS] Failed to parse TechnicalSpecifications JSON string:", err);
          }
        }
      }

      data[targetKey] = val;
    }
  });

  return data;
}

/**
 * Inserts or updates (upserts) a product into the Wix "Products" collection (Import1).
 */
export async function insertProduct(product: WixProduct): Promise<WixProduct> {
  invalidateAdminCmsCache();
  const headers = getWixHeaders();
  if (!headers) {
    throw new Error("Wix credentials not configured. Cannot insert product.");
  }

  // 1. Search for existing product by its unique model code (productItem),
  //    falling back to Product only when the row has no productItem.
  const existingItem = await findExistingProductForUpsert(product);
  const itemId = existingItem 
    ? (existingItem._id || existingItem.id || existingItem.dataItem?._id || existingItem.dataItem?.id) 
    : null;
  const existingData = existingItem 
    ? (existingItem.data || existingItem.dataItem?.data || existingItem) 
    : null;

  // 2. Build the data payload matching the casing of existing columns
  const data = await buildCmsData(product, existingData);

  if (itemId) {
    // 3a. Update existing item (PUT)
    const url = `https://www.wixapis.com/wix-data/v2/items/${itemId}`;
    const body = {
      dataCollectionId: "Import1",
      dataItem: {
        id: itemId,
        data,
      },
    };

    const response = await fetch(url, {
      method: "PUT",
      headers,
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Failed to update Wix Product (${product.Product}): ${response.statusText} (${text})`);
    }

    const json = await response.json();
    const updatedItem = json.dataItem || json;
    console.log(`[Wix CMS] Successfully updated product: ${product.Product}`);
    return normalizeCmsItem<WixProduct>(updatedItem);
  } else {
    // 3b. Insert new item (POST)
    const url = "https://www.wixapis.com/wix-data/v2/items";
    const body = {
      dataCollectionId: "Import1",
      dataItem: {
        data,
      },
    };

    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Failed to insert Wix Product: ${response.statusText} (${text})`);
    }

    const json = await response.json();
    const insertedItem = json.dataItem || json;
    console.log(`[Wix CMS] Successfully inserted product: ${product.Product}`);
    return normalizeCmsItem<WixProduct>(insertedItem);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// IMAGE SYNC FUNCTIONS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch ALL products from the Wix CMS collection used for image sync.
 * Supports collections named "Products" or "product" (existing alias).
 * Returns a Map<normalizedProductName, ProductImageItem> for O(1) lookup.
 */
export async function getAllProductsForImageSync(
  collectionId = "Import1",
  matchField = "Product",
  imageField = "image",
  galleryField = "galleryImages"
): Promise<Map<string, ProductImageItem>> {
  const headers = getWixHeaders();
  if (!headers) {
    throw new Error("Wix credentials not configured.");
  }

  const url = "https://www.wixapis.com/wix-data/v2/items/query";
  const map = new Map<string, ProductImageItem>();
  let offset = 0;
  let hasMore = true;
  const limit = 100;

  while (hasMore) {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        dataCollectionId: collectionId,
        query: {
          paging: { limit, offset },
        },
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`[Wix CMS] getAllProductsForImageSync failed: ${response.status} — ${text}`);
    }

    const json = await response.json();
    const items: any[] = json.items || json.dataItems || [];

    for (const item of items) {
      const normalized = normalizeCmsItem<any>(item);
      const id: string = normalized._id || "";
      
      // Get the value of the configured match field
      const productName: string =
        normalized[matchField] ||
        normalized[matchField.toLowerCase()] ||
        normalized[matchField.charAt(0).toUpperCase() + matchField.slice(1)] ||
        normalized.Product ||
        normalized.product ||
        normalized.Title ||
        normalized.title ||
        "";

      if (!id || !productName) continue;

      const key = normalizeName(productName);
      
      // Extract custom image and gallery images fields
      const imageVal =
        normalized[imageField] ||
        normalized[imageField.toLowerCase()] ||
        normalized[imageField.charAt(0).toUpperCase() + imageField.slice(1)];
      const galleryVal =
        normalized[galleryField] ||
        normalized[galleryField.toLowerCase()] ||
        normalized[galleryField.charAt(0).toUpperCase() + galleryField.slice(1)];

      map.set(key, {
        _id: id,
        productName,
        image: imageVal,
        galleryImages: galleryVal,
      });
    }

    const count = json.pagingMetadata?.count ?? items.length;
    if (count < limit) {
      hasMore = false;
    } else {
      offset += limit;
    }
  }

  console.log(`[ImageSync] Loaded ${map.size} products into lookup Map.`);
  return map;
}

export { normalizeName, matchKey } from "../utils/productName";

// ─────────────────────────────────────────────────────────────────────────────
// IMAGE DIMENSION & FOLDER HELPERS
// ─────────────────────────────────────────────────────────────────────────────

function getPngDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 24) return null;
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    return { width, height };
  }
  return null;
}

function getJpgDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 4) return null;
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;

  let offset = 2;
  while (offset < buffer.length - 8) {
    if (buffer[offset] !== 0xff) {
      break;
    }
    const marker = buffer[offset + 1];
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;

    if (isSof) {
      const height = buffer.readUInt16BE(offset + 5);
      const width = buffer.readUInt16BE(offset + 7);
      return { width, height };
    }

    if (marker === 0xda || marker === 0xd9) {
      break;
    }

    const length = buffer.readUInt16BE(offset + 2);
    offset += length + 2;
  }
  return null;
}

function getWebpDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 30) return null;
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    const type = buffer.toString("ascii", 12, 16);
    if (type === "VP8 ") {
      const width = buffer.readUInt16LE(26) & 0x3fff;
      const height = buffer.readUInt16LE(28) & 0x3fff;
      return { width, height };
    } else if (type === "VP8L") {
      const b0 = buffer[21];
      const b1 = buffer[22];
      const b2 = buffer[23];
      const b3 = buffer[24];
      const width = 1 + (((b1 & 0x3f) << 8) | b0);
      const height = 1 + (((b3 & 0xf) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
      return { width, height };
    } else if (type === "VP8X") {
      const width = (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16)) + 1;
      const height = (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16)) + 1;
      return { width, height };
    }
  }
  return null;
}

function getAvifDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 16) return null;
  // Check if it is HEIF/AVIF container by signature box 'ftyp'
  if (buffer[4] !== 0x66 || buffer[5] !== 0x74 || buffer[6] !== 0x79 || buffer[7] !== 0x70) {
    return null;
  }
  
  // Find the 'ispe' box type [0x69, 0x73, 0x70, 0x65]
  const ispe = Buffer.from([0x69, 0x73, 0x70, 0x65]);
  const pos = buffer.indexOf(ispe);
  if (pos === -1 || pos + 16 > buffer.length) return null;

  try {
    const width = buffer.readUInt32BE(pos + 8);
    const height = buffer.readUInt32BE(pos + 12);
    if (width > 0 && width < 65536 && height > 0 && height < 65536) {
      return { width, height };
    }
  } catch {
    // ignore
  }
  return null;
}

export function getImageDimensions(buffer: Buffer): { width: number; height: number } | null {
  try {
    return (
      getPngDimensions(buffer) ||
      getJpgDimensions(buffer) ||
      getWebpDimensions(buffer) ||
      getAvifDimensions(buffer)
    );
  } catch (err) {
    console.warn("[Image Dimension Parser] Failed to parse:", err);
    return null;
  }
}

let folderPromise: Promise<string | null> | null = null;

/**
 * Root-level Media Manager folder `folderName`, created when missing. Same
 * lookup as getOrCreateFolderPath (direct children of media-root only), but
 * returns null instead of throwing so callers can fall back to the root.
 */
export async function getOrCreateFolder(folderName = "product_image"): Promise<string | null> {
  if (!getWixHeaders()) {
    console.warn("Wix credentials not configured — skipping getOrCreateFolder");
    return null;
  }
  try {
    return await resolveFolderSegments([folderName.trim()]);
  } catch (err) {
    console.error("[Wix Media] getOrCreateFolder error:", err);
    return null;
  }
}

type WixFolder = { id: string; displayName?: string; name?: string; parentFolderId?: string };

/** All direct child folders of `parentId`, following every page. */
async function listChildFolders(headers: Record<string, string>, parentId: string): Promise<WixFolder[]> {
  const all: WixFolder[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 100; page++) {
    const qs = new URLSearchParams({ parentFolderId: parentId, "paging.limit": "100" });
    if (cursor) qs.set("paging.cursor", cursor);
    const listRes = await fetch(`https://www.wixapis.com/site-media/v1/folders?${qs}`, { headers, cache: "no-store" });
    if (!listRes.ok) throw new Error(`[Wix Media] List folders failed: ${listRes.status} ${await listRes.text()}`);
    const json = await listRes.json();
    all.push(...((json.folders as WixFolder[]) || []));
    cursor = json.nextCursor?.cursors?.next || undefined;
    if (!cursor || json.nextCursor?.hasNext === false) break;
  }
  return all;
}

/** Walks/creates `segments` under media-root; returns the last folder id. Throws on API failure. */
async function resolveFolderSegments(segments: string[]): Promise<string> {
  const headers = getWixHeaders();
  if (!headers) throw new Error("Wix credentials (WIX_API_KEY, WIX_SITE_ID) are not configured");
  if (segments.length === 0 || segments.some((s) => !s)) throw new Error("Đường dẫn folder rỗng");

  let parentId = "media-root";
  for (const segment of segments) {
    const wanted = segment.toLowerCase();
    const found = (await listChildFolders(headers, parentId)).find(
      (f) =>
        (f.parentFolderId ?? parentId) === parentId &&
        (f.displayName || f.name || "").trim().toLowerCase() === wanted
    );
    if (found) {
      parentId = found.id;
      continue;
    }
    const createRes = await fetch("https://www.wixapis.com/site-media/v1/folders", {
      method: "POST",
      headers,
      body: JSON.stringify({ displayName: segment, parentFolderId: parentId }),
    });
    if (!createRes.ok) throw new Error(`[Wix Media] Create folder "${segment}" failed: ${createRes.status} ${await createRes.text()}`);
    const created = await createRes.json();
    parentId = (created.folder || created).id;
  }
  return parentId;
}

const folderIdCache = new Map<string, string | null>();

export async function getProductImageFolderId(folderName = "product_image"): Promise<string | null> {
  const normalized = folderName.trim().toLowerCase();
  if (folderIdCache.has(normalized)) {
    return folderIdCache.get(normalized)!;
  }
  // "Brand/Logo" = sub-folder "Logo" inside root folder "Brand".
  const folderId = folderName.includes("/")
    ? await getOrCreateFolderPath(folderName)
    : await getOrCreateFolder(folderName);
  if (folderId) folderIdCache.set(normalized, folderId);
  return folderId;
}

/**
 * Resolves a nested Media Manager path ("Brand/Logo"), creating missing
 * segments. Unlike getOrCreateFolder, a failed list/create THROWS: uploading
 * into the media root instead of the requested folder would be a silent
 * misplacement the admin only notices later.
 */
export async function getOrCreateFolderPath(path: string): Promise<string> {
  return resolveFolderSegments(path.split("/").map((s) => s.trim()).filter(Boolean));
}

/**
 * Upload a single image file to Wix Media Manager.
 * Uses the 2-step process:
 *   1. Generate upload URL via Wix Media API
 *   2. PUT raw bytes to that URL
 *   3. Return the wix:image://v1/... URL
 */
export async function uploadToWixMedia(
  fileBuffer: Buffer,
  originalFileName: string,
  mimeType: string,
  mediaFolder = "product_image"
): Promise<WixMediaUploadResult> {
  const apiKey = process.env.WIX_API_KEY;
  const siteId = process.env.WIX_SITE_ID;

  if (!apiKey || !siteId) {
    throw new Error("Wix credentials (API key, site ID) not fully configured.");
  }

  // Sanitize filename for Wix
  const safeFileName = originalFileName
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9.\-_]/g, "");

  // ── Step 1: Generate upload URL ──────────────────────────────────────────
  const requestBody: Record<string, any> = {
    mimeType,
    fileName: safeFileName,
  };

  const parentFolderId = await getProductImageFolderId(mediaFolder);
  if (parentFolderId) {
    requestBody.parentFolderId = parentFolderId;
  }

  const generateRes = await fetch(
    `https://www.wixapis.com/site-media/v1/files/generate-upload-url`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: apiKey,
        "wix-site-id": siteId,
      },
      body: JSON.stringify(requestBody),
    }
  );

  if (!generateRes.ok) {
    const text = await generateRes.text();
    throw new Error(`[Wix Media] Generate upload URL failed: ${generateRes.status} — ${text}`);
  }

  const generateJson = await generateRes.json();
  const uploadUrl: string = generateJson.uploadUrl;
  if (!uploadUrl) {
    throw new Error(`[Wix Media] No uploadUrl returned: ${JSON.stringify(generateJson)}`);
  }

  // ── Step 2: PUT raw bytes to the pre-signed URL ───────────────────────────
  const putRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": mimeType },
    body: new Uint8Array(fileBuffer),
  });

  if (!putRes.ok) {
    const text = await putRes.text();
    throw new Error(`[Wix Media] File PUT failed: ${putRes.status} — ${text}`);
  }

  // ── Step 3: Parse the Wix media URL from the response ────────────────────
  let fileId = "";
  try {
    const putJson = await putRes.json();
    fileId = putJson?.file?.id || putJson?.fileId || putJson?.id || "";
  } catch {
    // Fallback if JSON parsing fails
  }

  // Fallback: get fileId from generateJson if available
  if (!fileId && generateJson.fileId) {
    fileId = generateJson.fileId;
  }

  if (!fileId) {
    throw new Error(`[Wix Media] Could not determine file ID after upload.`);
  }

  // Retrieve dimensions and build correct Wix media URL query hash parameters
  const dims = getImageDimensions(fileBuffer);
  const suffix = dims ? `#originWidth=${dims.width}&originHeight=${dims.height}` : "";
  const wixUrl = `wix:image://v1/${fileId}/${safeFileName}${suffix}`;

  console.log(`[Wix Media] Uploaded "${safeFileName}" → ${wixUrl}`);
  return { wixUrl, fileName: safeFileName };
}

/**
 * Patch the image and galleryImages fields of a single CMS item.
 * Uses PATCH (partial update) — other fields are untouched.
 */
export async function updateProductImages(
  itemId: string,
  collectionId: string,
  image: string,
  galleryImages: string[],
  imageField = "image",
  galleryField = "galleryImages"
): Promise<WixPatchResult> {
  invalidateAdminCmsCache();
  const headers = getWixHeaders();
  if (!headers) {
    return { _id: itemId, success: false, error: "Wix credentials not configured." };
  }

  const url = `https://www.wixapis.com/wix-data/v2/items/${itemId}`;

  // Build field modifications for partial update (PATCH) using Wix Data API v2 format
  const fieldModifications: Array<{ fieldPath: string; action: "SET_FIELD"; setFieldOptions: { value: any } }> = [];
  if (image) {
    fieldModifications.push({
      fieldPath: imageField,
      action: "SET_FIELD",
      setFieldOptions: { value: image }
    });
  }
  if (galleryImages && galleryImages.length > 0) {
    const formattedGallery = galleryImages.map((img) => ({
      src: img,
      type: "image"
    }));
    fieldModifications.push({
      fieldPath: galleryField,
      action: "SET_FIELD",
      setFieldOptions: { value: formattedGallery }
    });
  }

  if (fieldModifications.length === 0) {
    return { _id: itemId, success: true }; // Nothing to update
  }

  try {
    const response = await fetch(url, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        dataCollectionId: collectionId,
        patch: {
          fieldModifications
        }
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      return { _id: itemId, success: false, error: `HTTP ${response.status}: ${text}` };
    }

    console.log(`[Wix CMS] Patched item ${itemId} with image fields.`);
    return { _id: itemId, success: true };
  } catch (err: any) {
    return { _id: itemId, success: false, error: err?.message ?? String(err) };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// DATA FETCHING HELPERS (MEMOIZED WITH REACT CACHE)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch a single brand by its ID from Wix CMS.
 * Memoized per request using React cache.
 */
export const getBrandById = cache(async (brandId: string): Promise<WixBrand | null> => {
  const headers = getWixHeaders();
  if (!headers) return null;

  const url = `https://www.wixapis.com/wix-data/v2/items/${brandId}?dataCollectionId=brand`;

  try {
    const response = await fetch(url, {
      method: "GET",
      headers,
    });

    if (!response.ok) {
      if (response.status === 404) return null;
      console.error(`[Wix CMS] getBrandById failed for ${brandId}: ${response.status} ${response.statusText}`);
      return null;
    }

    const json = await response.json();
    const item = json.dataItem || json;
    return normalizeCmsItem<WixBrand>(item);
  } catch (err) {
    console.error(`[Wix CMS] getBrandById error for ${brandId}:`, err);
    return null;
  }
});

/**
 * Fetch a product by its slug from the Products collection (Import1).
 * Searches by both the 'slug' field and falls back to normalized 'Product' field match.
 * Memoized per request using React cache.
 */
export const getProductBySlug = cache(async (slug: string): Promise<WixProduct | null> => {
  const headers = getWixHeaders();
  if (!headers) return null;

  const url = "https://www.wixapis.com/wix-data/v2/items/query";
  const normalizedSlug = slug.toLowerCase().trim();

  try {
    // 1. Direct query using filter on slug or model name (Product)
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        dataCollectionId: "Import1",
        query: {
          filter: {
            $or: [
              { slug: { $eq: slug } },
              { slug: { $eq: normalizedSlug } },
              { Product: { $eq: slug } },
              { Product: { $eq: normalizedSlug } },
            ],
          },
          paging: { limit: 1 },
        },
      }),
    });

    if (response.ok) {
      const json = await response.json();
      const items = json.items || json.dataItems || [];
      if (items.length > 0) {
        return normalizeCmsItem<WixProduct>(items[0]);
      }
    } else {
      console.warn(`[Wix CMS] getProductBySlug query failed: ${response.status} — falling back to full scan.`);
    }

    // 2. Fallback in-memory scan (robust against missing slug index / database mismatches).
    // Only ever called from the public product page, so use the ISR-cached
    // variant — getAllProducts() would force this whole route dynamic.
    const allProducts = await getAllProductsForPublicPage();
    const normalizedTarget = normalizeName(slug);

    const found = allProducts.find((p) => {
      if (p.slug && normalizeName(p.slug) === normalizedTarget) return true;
      if (p.Product && normalizeName(p.Product) === normalizedTarget) return true;
      if (p.Title && normalizeName(p.Title) === normalizedTarget) return true;
      return false;
    });

    return found || null;
  } catch (err) {
    console.error(`[Wix CMS] getProductBySlug error for ${slug}:`, err);
    return null;
  }
});

/**
 * Synchronous check to see if an image field has a valid format and is not empty/placeholder.
 */
export function isValidProductImageFormat(imageVal: any): boolean {
  if (!imageVal || typeof imageVal !== "string") return false;
  const trimmed = imageVal.trim();
  if (trimmed === "" || trimmed === "undefined" || trimmed === "null") {
    return false;
  }
  // Check if it is a valid Wix image pattern, or a standard HTTP/S link, or a local path
  return (
    trimmed.startsWith("wix:image://v1/") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("/")
  );
}

/**
 * Converts a Wix internal image URI (wix:image://v1/...) to a public web static URL.
 */
export function getWixStaticUrl(wixUrl: string): string | null {
  if (!wixUrl || typeof wixUrl !== "string") return null;
  if (!wixUrl.startsWith("wix:image://v1/")) return wixUrl; // already standard

  try {
    const cleanUrl = wixUrl.replace("wix:image://v1/", "");
    const parts = cleanUrl.split("/");
    if (parts.length > 0) {
      const mediaId = parts[0];
      return `https://static.wixstatic.com/media/${mediaId}`;
    }
  } catch (err) {
    console.error("[Wix CMS] Failed to parse Wix media URL:", err);
  }
  return null;
}

/**
 * Asynchronously verifies if a product image is reachable and returns an HTTP OK status.
 * Converts wix:image URIs to web static URLs automatically before checks.
 */
export async function isProductImageAccessible(imageVal: string | undefined | null): Promise<boolean> {
  if (!isValidProductImageFormat(imageVal)) return false;

  let targetUrl = imageVal!.trim();
  if (targetUrl.startsWith("wix:image://v1/")) {
    const staticUrl = getWixStaticUrl(targetUrl);
    if (!staticUrl) return false;
    targetUrl = staticUrl;
  }

  // Local assets: verify format (on browser) or check disk (on server)
  if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
    if (typeof window !== "undefined") {
      return targetUrl.length > 1;
    }
    try {
      const fs = require("fs");
      const path = require("path");
      const cleanPath = targetUrl.startsWith("/") ? targetUrl.substring(1) : targetUrl;
      const localPath = path.join(process.cwd(), "public", cleanPath);
      return fs.existsSync(localPath);
    } catch {
      return false;
    }
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    let res;
    
    try {
      res = await fetch(targetUrl, { 
        method: "HEAD", 
        signal: controller.signal,
        next: { revalidate: 60 } 
      });
    } catch (headErr) {
      res = null;
    } finally {
      clearTimeout(timeoutId);
    }

    // Fall back to GET with range header if HEAD is blocked or fails
    if (!res || !res.ok || res.status === 403 || res.status === 405) {
      const getController = new AbortController();
      const getTimeoutId = setTimeout(() => getController.abort(), 5000);
      try {
        res = await fetch(targetUrl, {
          method: "GET",
          signal: getController.signal,
          headers: {
            Range: "bytes=0-1023",
          },
          next: { revalidate: 60 }
        });
      } catch (getErr) {
        return false;
      } finally {
        clearTimeout(getTimeoutId);
      }
    }

    if (res && (res.ok || res.status === 206)) {
      const contentType = res.headers.get("content-type");
      return !!contentType && contentType.startsWith("image/");
    }
    return false;
  } catch (err) {
    console.warn(`[Wix CMS] Failed to check accessibility for ${targetUrl}:`, err);
    return false;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// DELETE / CLEAR FUNCTIONS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The document-type fields that can be individually cleared on a CMS product.
 * Both the product-object key and the likely CMS column name variants are listed.
 */
export const DOCUMENT_FIELD_KEYS = [
  "Datasheet",
  "datasheet",
  "document",
  "Document",
  "Manual",
  "manual",
  "Brochure",
  "brochure",
  "Firmware",
  "firmware",
] as const;

export type DocumentFieldKey = (typeof DOCUMENT_FIELD_KEYS)[number];

/**
 * Clear (null-out) one or more document fields on an existing CMS item using a PATCH.
 * Does NOT delete the entire product — only the selected field values are cleared.
 *
 * @param itemId       Wix CMS item ID
 * @param collectionId Wix Data Collection ID (default: "Import1")
 * @param fieldsToClear Array of field names to set to null (e.g. ["Datasheet", "Manual"])
 */
export async function clearProductDocumentFields(
  itemId: string,
  collectionId = "Import1",
  fieldsToClear: string[]
): Promise<{ success: boolean; error?: string }> {
  invalidateAdminCmsCache();
  const headers = getWixHeaders();
  if (!headers) {
    return { success: false, error: "Wix credentials not configured." };
  }
  if (!fieldsToClear || fieldsToClear.length === 0) {
    return { success: true }; // nothing to do
  }

  const url = `https://www.wixapis.com/wix-data/v2/items/${itemId}`;

  // Filter out any datasheet fields to guarantee Datasheet column is NEVER touched
  const safeFields = fieldsToClear.filter(
    (f) => f.toLowerCase() !== "datasheet"
  );

  if (safeFields.length === 0) {
    return { success: true };
  }

  const fieldModifications = safeFields.map((fieldPath) => ({
    fieldPath,
    action: "SET_FIELD" as const,
    setFieldOptions: { value: "" },
  }));

  try {
    const response = await fetch(url, {
      method: "PATCH",
      headers,
      cache: "no-store",
      body: JSON.stringify({
        dataCollectionId: collectionId,
        patch: { fieldModifications },
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(
        `[Wix CMS] clearProductDocumentFields failed for ${itemId}: ${response.status} — ${text}`
      );
      return { success: false, error: `HTTP ${response.status}: ${text}` };
    }

    console.log(
      `[Wix CMS] Cleared document fields [${safeFields.join(", ")}] on item ${itemId}`
    );
    return { success: true };
  } catch (err: any) {
    console.error(`[Wix CMS] clearProductDocumentFields error for ${itemId}:`, err);
    return { success: false, error: err?.message ?? String(err) };
  }
}

/**
 * Delete a single item from a Wix CMS Data Collection.
 * Uses DELETE /wix-data/v2/items/{itemId}?dataCollectionId={collectionId}
 */
export async function deleteProductFromCms(
  itemId: string,
  collectionId = "Import1"
): Promise<{ success: boolean; error?: string }> {
  invalidateAdminCmsCache();
  const headers = getWixHeaders();
  if (!headers) {
    return { success: false, error: "Wix credentials not configured." };
  }

  const url = `https://www.wixapis.com/wix-data/v2/items/${itemId}?dataCollectionId=${collectionId}`;

  try {
    const response = await fetch(url, {
      method: "DELETE",
      headers,
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(`[Wix CMS] deleteProductFromCms failed for ${itemId}: ${response.status} — ${text}`);
      return { success: false, error: `HTTP ${response.status}: ${text}` };
    }

    console.log(`[Wix CMS] Deleted CMS item: ${itemId}`);
    return { success: true };
  } catch (err: any) {
    console.error(`[Wix CMS] deleteProductFromCms error for ${itemId}:`, err);
    return { success: false, error: err?.message ?? String(err) };
  }
}

/**
 * Extract the raw file ID from a Wix media/document URL.
 * Handles:
 *   wix:image://v1/{fileId}/filename.jpg
 *   wix:document://v1/ugd/{fileId}/filename.pdf
 *   wix:document://v1/{fileId}/filename.pdf
 *   https://static.wixstatic.com/media/{fileId}
 *   https://static.wixstatic.com/ugd/{fileId}
 */
export function extractWixFileId(wixUrl: string): string | null {
  if (!wixUrl || typeof wixUrl !== "string") return null;
  const trimmed = wixUrl.trim();

  // 1. wix:document://v1/ugd/123456_abcdef.pdf/filename.pdf
  const ugdMatch = trimmed.match(/^wix:(?:image|document|video):\/\/v\d+\/ugd\/([^/]+)/);
  if (ugdMatch) {
    return `ugd/${ugdMatch[1]}`;
  }

  // 2. wix:image://v1/{fileId}/... or wix:document://v1/{fileId}/...
  const wixProtocolMatch = trimmed.match(/^wix:(?:image|document|video):\/\/v\d+\/([^/]+)/);
  if (wixProtocolMatch) {
    return wixProtocolMatch[1];
  }

  // 3. https://static.wixstatic.com/ugd/{fileId}
  const staticUgdMatch = trimmed.match(/static\.wixstatic\.com\/ugd\/([^/?#]+)/);
  if (staticUgdMatch) {
    return `ugd/${staticUgdMatch[1]}`;
  }

  // 4. https://static.wixstatic.com/media/{fileId}
  const staticMatch = trimmed.match(/static\.wixstatic\.com\/media\/([^/?#]+)/);
  if (staticMatch) {
    return staticMatch[1];
  }

  return null;
}

/**
 * Delete a single file from Wix Media Manager (Site Media) by its wix:// URL or static URL.
 * Uses DELETE https://www.wixapis.com/site-media/v1/files/{fileId}
 */
export async function deleteMediaFile(
  wixUrl: string
): Promise<{ success: boolean; fileId?: string; error?: string }> {
  const headers = getWixHeaders();
  if (!headers) {
    return { success: false, error: "Wix credentials not configured." };
  }

  const rawFileId = extractWixFileId(wixUrl);
  if (!rawFileId) {
    return { success: false, error: `Could not extract file ID from URL: ${wixUrl}` };
  }

  // Build candidate IDs to guarantee deletion whether file is stored with or without ugd/ prefix
  const candidateIds: string[] = [rawFileId];
  if (rawFileId.startsWith("ugd/")) {
    candidateIds.push(rawFileId.replace("ugd/", ""));
  } else if (!rawFileId.includes("/")) {
    candidateIds.push(`ugd/${rawFileId}`);
  }

  let lastError = "";
  for (const fileId of candidateIds) {
    const encodedId = encodeURIComponent(fileId);
    const url = `https://www.wixapis.com/site-media/v1/files/${encodedId}`;

    try {
      const response = await fetch(url, {
        method: "DELETE",
        headers,
        cache: "no-store",
      });

      if (response.status === 404) {
        console.warn(`[Wix Media] File not found (already deleted?): ${fileId}`);
        continue;
      }

      if (!response.ok) {
        const text = await response.text();
        console.error(`[Wix Media] deleteMediaFile failed for ${fileId}: ${response.status} — ${text}`);
        lastError = `HTTP ${response.status}: ${text}`;
        continue;
      }

      console.log(`[Wix Media] Deleted file from Wix Site Media: ${fileId}`);
      return { success: true, fileId };
    } catch (err: any) {
      console.error(`[Wix Media] deleteMediaFile error for ${fileId}:`, err);
      lastError = err?.message ?? String(err);
    }
  }

  return { success: true, fileId: rawFileId, error: lastError || undefined };
}
