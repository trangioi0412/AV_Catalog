/**
 * The website's product catalog (Wix CMS collection Import1, brands from
 * collection brand) as search-ready documents for the chat advisor
 * (src/lib/services/chatAdvisor.ts). Server-only.
 *
 * The whole catalog (about 1,700 products, 4–5 MB) is read in two or three
 * requests and kept in memory for CATALOG_TTL_MS, so the advisor answers
 * from the data as it is on the website, at most that old.
 */

import { WEBSITE_URL } from "@/config/contentModules";
import { wixDataFetch } from "@/lib/wix/server-client";
import { buildProductIndex, type ProductDoc, type ProductIndex, type ProductSpec } from "@/lib/utils/productSearch";

const PRODUCTS = "Import1";
const BRANDS = "brand";
const PAGE = 1000;
const CATALOG_TTL_MS = 30 * 60 * 1000;
const SUMMARY_CHARS = 400;

const PRODUCT_FIELDS = [
  "title",
  "product",
  "productItem",
  "category",
  "series",
  "shortDescription",
  "productOverview",
  "mainFeature",
  "technicalSpecifications",
  "brand",
  "link-products-1-title",
];

interface DataItem {
  id?: string;
  data?: Record<string, unknown>;
}

async function queryAll(collection: string, fields: string[]): Promise<DataItem[]> {
  const items: DataItem[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const res = (await wixDataFetch("items/query", {
      dataCollectionId: collection,
      query: { paging: { limit: PAGE, offset }, fields },
    })) as { dataItems?: DataItem[] };
    const page = res.dataItems ?? [];
    items.push(...page);
    if (page.length < PAGE) return items;
  }
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function specsOf(v: unknown): ProductSpec[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((s) => (s && typeof s === "object" ? { label: text((s as ProductSpec).label), value: text((s as ProductSpec).value) } : null))
    .filter((s): s is ProductSpec => !!s && !!s.value);
}

function absoluteUrl(path: string): string {
  if (!path) return "";
  if (/^https?:\/\//.test(path)) return path;
  return `${WEBSITE_URL.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

export function toProductDoc(item: DataItem, brandNames: Map<string, string>): ProductDoc | null {
  const d = item.data ?? {};
  const id = item.id ?? text(d._id);
  const title = text(d.title);
  if (!id || !title) return null;
  const summary = text(d.shortDescription) || text(d.productOverview).slice(0, SUMMARY_CHARS);
  return {
    id,
    code: text(d.product) || text(d.productItem),
    title,
    brand: brandNames.get(text(d.brand)) ?? "",
    category: text(d.category),
    series: text(d.series),
    summary,
    features: text(d.mainFeature),
    specs: specsOf(d.technicalSpecifications),
    url: absoluteUrl(text(d["link-products-1-title"])),
  };
}

export interface ProductCatalog {
  index: ProductIndex;
  size: number;
  loadedAt: number;
}

let cached: { at: number; catalog: Promise<ProductCatalog> } | null = null;

async function load(): Promise<ProductCatalog> {
  const [products, brands] = await Promise.all([queryAll(PRODUCTS, PRODUCT_FIELDS), queryAll(BRANDS, ["title", "name"])]);
  const brandNames = new Map(brands.map((b) => [b.id ?? text(b.data?._id), text(b.data?.title) || text(b.data?.name)]));
  const docs = products.map((p) => toProductDoc(p, brandNames)).filter((d): d is ProductDoc => d !== null);
  return { index: buildProductIndex(docs), size: docs.length, loadedAt: Date.now() };
}

/** The catalog, read from Wix at most every CATALOG_TTL_MS per server instance. */
export function getProductCatalog(now = Date.now()): Promise<ProductCatalog> {
  if (cached && now - cached.at < CATALOG_TTL_MS) return cached.catalog;
  const catalog = load();
  const entry = { at: now, catalog };
  cached = entry;
  catalog.catch(() => {
    if (cached === entry) cached = null; // retry on the next call
  });
  return catalog;
}
