/**
 * Product search over the website catalog (Wix CMS collection Import1), used
 * by the chat advisor (src/lib/services/chatAdvisor.ts) to find the products a
 * customer's request matches. Pure: the catalog is loaded elsewhere
 * (src/lib/services/productCatalog.ts).
 *
 * Matching is lexical over accent-folded text, so "bộ chuyển mạch" and
 * "bo chuyen mach" are the same words, and model codes match with or without
 * their dashes and spaces ("IWS1608F2 8P", "iws1608f2-8p").
 */

export interface ProductSpec {
  label: string;
  value: string;
}

export interface ProductDoc {
  /** CMS item id. */
  id: string;
  /** Model code (the `product` field), e.g. "IWS1608F2-8P-M12". */
  code: string;
  title: string;
  brand: string;
  category: string;
  series: string;
  /** Short description or the start of the overview. */
  summary: string;
  /** Main features, one per line. */
  features: string;
  specs: ProductSpec[];
  /** Absolute URL of the product page on the website, "" when unknown. */
  url: string;
}

/** Lower case, no Vietnamese accents, only letters, digits and single spaces. */
export function foldText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** A model code reduced to letters and digits, for comparing codes however they are typed. */
export function compactCode(s: string): string {
  return foldText(s).replace(/ /g, "");
}

interface IndexedProduct {
  doc: ProductDoc;
  code: string;
  title: string;
  category: string;
  /** Brand and series: short, so a hit there counts like a title hit. */
  label: string;
  body: string;
}

export interface ProductIndex {
  products: IndexedProduct[];
  byId: Map<string, ProductDoc>;
}

export function buildProductIndex(docs: ProductDoc[]): ProductIndex {
  const products = docs.map((doc) => ({
    doc,
    code: compactCode(doc.code),
    title: ` ${foldText(doc.title)} `,
    category: ` ${foldText(doc.category)} `,
    label: ` ${foldText(`${doc.brand} ${doc.series}`)} `,
    body: ` ${foldText(`${doc.summary} ${doc.features} ${doc.specs.map((s) => `${s.label} ${s.value}`).join(" ")}`)} `,
  }));
  return { products, byId: new Map(docs.map((d) => [d.id, d])) };
}

export interface ProductQuery {
  /** Model codes the customer named. */
  codes: string[];
  /** Words and short phrases of the need, in Vietnamese and English (product type, features, specs). */
  terms: string[];
}

export interface ProductHit {
  doc: ProductDoc;
  score: number;
}

const MIN_CODE_LENGTH = 3;

/**
 * The products that best match the query, best first. A named model code
 * outweighs any description; among descriptions, rare words weigh more than
 * common ones and products matching more of the words rank higher.
 */
export function searchProducts(index: ProductIndex, query: ProductQuery, limit = 12): ProductHit[] {
  const codes = [...new Set(query.codes.map(compactCode).filter((c) => c.length >= MIN_CODE_LENGTH))];
  const terms = [...new Set(query.terms.map(foldText).filter((t) => t.length >= 2))];
  if (codes.length === 0 && terms.length === 0) return [];

  const n = index.products.length;
  const has = (field: string, term: string) => field.includes(` ${term} `);
  const weights = terms.map((t) => {
    let df = 0;
    for (const p of index.products) if (has(p.title, t) || has(p.category, t) || has(p.label, t) || has(p.body, t)) df++;
    return df === 0 ? 0 : Math.log(1 + n / df);
  });

  const hits: ProductHit[] = [];
  for (const p of index.products) {
    let score = 0;
    for (const c of codes) {
      if (!p.code) continue;
      if (p.code === c) score += 100;
      else if (p.code.startsWith(c) || c.startsWith(p.code)) score += 50;
      else if (p.code.includes(c)) score += 25;
    }
    let matched = 0;
    terms.forEach((t, i) => {
      const w = weights[i];
      if (!w) return;
      let s = 0;
      if (has(p.title, t)) s += 3;
      if (has(p.category, t)) s += 3;
      if (has(p.label, t)) s += 2;
      if (has(p.body, t)) s += 1;
      if (s > 0) {
        matched++;
        score += s * w;
      }
    });
    if (terms.length > 0) score *= 1 + matched / terms.length;
    if (score > 0) hits.push({ doc: p.doc, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
