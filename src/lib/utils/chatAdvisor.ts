/**
 * Prompts and safety checks of the chat advisor, the AI that answers website
 * chat customers (src/lib/services/chatAdvisor.ts runs it). Pure.
 *
 * The advisor works in two model calls: the first reads the chat and says
 * what to look for in the catalog (parseAdvisorQuery); the app searches the
 * catalog (src/lib/utils/productSearch.ts); the second writes the answer from
 * the products found and nothing else (parseAdvisorAnswer). The answer is then
 * checked here: a price, or a model code that is not in the products given,
 * turns it into a hand-off to staff, so the customer never receives a figure
 * the database does not back.
 */

import type { ChatMessage } from "@/lib/utils/chatMessages";
import { compactCode, type ProductDoc } from "@/lib/utils/productSearch";

export type AdvisorLanguage = "vi" | "en";

export interface ChatTurn {
  from: "customer" | "business";
  text: string;
}

const MAX_TURNS = 12;
const MAX_TURN_CHARS = 1000;

/** The visible text of the latest messages, oldest first. */
export function toTurns(messages: ChatMessage[], max = MAX_TURNS): ChatTurn[] {
  return messages
    .filter((m) => !m.internal)
    .map((m) => {
      const text = m.parts
        .map((p) => (p.kind === "text" ? p.text : p.kind === "form" ? `${p.title}: ${p.fields.map((f) => `${f.name}: ${f.value}`).join("; ")}` : ""))
        .filter(Boolean)
        .join("\n")
        .trim();
      return { from: m.direction === "in" ? ("customer" as const) : ("business" as const), text: (text || m.preview).slice(0, MAX_TURN_CHARS) };
    })
    .filter((t) => t.text)
    .slice(-max);
}

function transcript(turns: ChatTurn[]): string {
  return turns.map((t) => `${t.from === "customer" ? "Customer" : "AVS-TEK"}: ${t.text}`).join("\n");
}

// ─── Step 1: what to look for ─────────────────────────────────────────────────

export type AdvisorIntent = "product" | "greeting" | "other";

export interface AdvisorQuery {
  intent: AdvisorIntent;
  codes: string[];
  terms: string[];
  language: AdvisorLanguage;
}

export const QUERY_SCHEMA = {
  type: "object",
  properties: {
    intent: { type: "string", enum: ["product", "greeting", "other"] },
    codes: { type: "array", items: { type: "string" } },
    terms: { type: "array", items: { type: "string" } },
    language: { type: "string", enum: ["vi", "en"] },
  },
  required: ["intent", "codes", "terms", "language"],
};

export function buildQueryPrompt(turns: ChatTurn[]): string {
  return `You read a website chat between a customer and AVS-TEK, a Vietnamese distributor of audio-visual, networking and industrial equipment.
Look at the customer's latest message, using the earlier messages only as context.

Return JSON:
- intent: "product" when the customer asks about products, specifications, suitability, compatibility or which product to choose (also when they ask for a price of a product);
  "greeting" when the message is only a greeting or thanks;
  "other" for anything else (order status, delivery, warranty claim, complaint, job, partnership, unrelated topics).
- codes: model codes the customer names, exactly as written (for example "IWS1608F2-8P-M12"). Empty when none.
- terms: 3 to 12 short search words or phrases describing the product type, features and specifications the customer needs.
  Give each in Vietnamese and in English when they differ (for example "switch", "bộ chuyển mạch", "poe", "8 port", "8 cổng", "outdoor", "ngoài trời").
  Use the words a product catalog would use. Empty when intent is not "product".
- language: "vi" when the customer writes Vietnamese, else "en".

Chat:
${transcript(turns)}`;
}

function stringList(v: unknown, max: number): string[] {
  return Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === "string")
        .map((x) => x.trim().slice(0, 80))
        .filter(Boolean)
        .slice(0, max)
    : [];
}

/** Lenient: anything unreadable becomes intent "other", which hands the chat to staff. */
export function parseAdvisorQuery(raw: string): AdvisorQuery {
  let o: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") o = parsed as Record<string, unknown>;
  } catch {
    // fall through to the defaults
  }
  const intent: AdvisorIntent = o.intent === "product" || o.intent === "greeting" ? o.intent : "other";
  return {
    intent,
    codes: stringList(o.codes, 10),
    terms: stringList(o.terms, 16),
    language: o.language === "en" ? "en" : "vi",
  };
}

// ─── Step 2: the answer ───────────────────────────────────────────────────────

const MAX_FEATURES_CHARS = 600;
const MAX_SPECS_CHARS = 1500;
/** At most this many products are recommended in one answer. */
export const MAX_RECOMMENDED = 3;

/** One product as the model sees it: every value comes from the database. */
export function formatProductForPrompt(p: ProductDoc): string {
  const specs = p.specs
    .map((s) => `${s.label}: ${s.value}`)
    .join("; ")
    .slice(0, MAX_SPECS_CHARS);
  return [
    `[id=${p.id}] ${p.code || "(no code)"} — ${p.title}`,
    `Brand: ${p.brand || "-"}; Category: ${p.category || "-"}${p.series ? `; Series: ${p.series}` : ""}`,
    p.summary && `Summary: ${p.summary}`,
    p.features && `Features: ${p.features.slice(0, MAX_FEATURES_CHARS)}`,
    specs && `Specifications: ${specs}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export const ANSWER_SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["answer", "handoff"] },
    reply: { type: "string" },
    productIds: { type: "array", items: { type: "string" } },
    reason: { type: "string" },
  },
  required: ["action", "reply", "productIds", "reason"],
};

export function buildAnswerPrompt(turns: ChatTurn[], products: ProductDoc[], language: AdvisorLanguage): string {
  const lang = language === "vi" ? "Vietnamese (address the customer as \"anh/chị\")" : "English";
  return `You are the sales assistant of AVS-TEK on its website chat. Answer the customer's latest message.

Rules, all mandatory:
1. Use ONLY the facts in PRODUCTS below. Do not use any other knowledge about these or other products. Never guess or round a specification.
2. When you state a specification, copy its value exactly as written in PRODUCTS.
3. Recommend at most ${MAX_RECOMMENDED} products from PRODUCTS that match the need, and say briefly why each fits, citing its specifications.
   Recommend a product only when its data shows it meets EVERY requirement the customer stated (for example outdoor use, waterproofing, number of ports).
   One product that fits is better than three that partly fit. Never add a product "although" its data lacks a requirement.
   When a requirement cannot be checked in the data of an otherwise fitting product, say that this point needs confirmation from staff.
4. Never state a price, discount, stock level, delivery time or warranty term. When the customer asks for one, say that a sales staff member will send it; do not offer it unasked.
5. Never mention a model code or product that is not in PRODUCTS.
6. When the request is too vague to choose, ask one or two short questions about the missing requirements (action "answer", productIds empty).
7. Use action "handoff" when no product in PRODUCTS fits, or the request is not about choosing or understanding products. Then "reply" may be empty.
8. Write in ${lang}, politely and briefly (at most 120 words), plain text without markdown or links (product links are added after your reply).
9. productIds: the ids of the products you recommend, best first; empty when you recommend none.
   Never put in productIds a product you describe as not meeting a requirement.
10. reason: one short sentence for the staff explaining your choice or the hand-off.

PRODUCTS:
${products.length ? products.map(formatProductForPrompt).join("\n\n") : "(none found)"}

Chat:
${transcript(turns)}`;
}

export interface AdvisorAnswer {
  action: "answer" | "handoff";
  reply: string;
  productIds: string[];
  reason: string;
}

/**
 * A sum of money: a figure next to a currency. Only currency words count, so
 * "4K", "16,7 triệu màu" or "giá treo 2 màn hình" are not taken for prices.
 */
const PRICE_RE = /\d[\d.,]*\s?(?:(?:nghìn|ngàn|triệu|tỷ)\s?)?(?:₫|vnđ|vnd|usd|eur|đồng|đ(?!\p{L}))|(?:\$|€|usd|vnd|vnđ)\s?\d/iu;

/** Tokens that look like model codes: letters and digits joined by "-" or "/", or long letter+digit runs. */
const CODE_RE = /\b(?=[A-Za-z0-9/-]*\d)(?=[A-Za-z0-9/-]*[A-Za-z])[A-Za-z0-9]+(?:[-/][A-Za-z0-9]+)+\b|\b[A-Z]{2,}\d[A-Z0-9]{2,}\b/g;

/** Model-code-like tokens of the reply that appear nowhere in the given products (as the model saw them). */
export function unknownCodes(reply: string, products: ProductDoc[]): string[] {
  const known = compactCode(products.map(formatProductForPrompt).join(" | "));
  return [...new Set(reply.match(CODE_RE) ?? [])].filter((t) => !known.includes(compactCode(t)));
}

export function mentionsPrice(reply: string): boolean {
  return PRICE_RE.test(reply);
}

/**
 * Reads and checks the model's answer. Product ids are kept only when they
 * are among the products given; a price or an unknown model code in the text
 * turns the answer into a hand-off.
 */
export function parseAdvisorAnswer(raw: string, products: ProductDoc[]): AdvisorAnswer {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(raw) as Record<string, unknown>;
    if (!o || typeof o !== "object") throw new Error("not an object");
  } catch {
    return { action: "handoff", reply: "", productIds: [], reason: "AI trả về dữ liệu không đọc được." };
  }
  const given = new Set(products.map((p) => p.id));
  const productIds = stringList(o.productIds, 20)
    .filter((id) => given.has(id))
    .slice(0, MAX_RECOMMENDED);
  const reply = typeof o.reply === "string" ? o.reply.trim() : "";
  const reason = typeof o.reason === "string" ? o.reason.trim().slice(0, 300) : "";

  if (o.action !== "answer") return { action: "handoff", reply, productIds, reason: reason || "AI chuyển cho nhân viên." };
  if (!reply) return { action: "handoff", reply, productIds, reason: "AI không viết được câu trả lời." };
  if (mentionsPrice(reply)) return { action: "handoff", reply, productIds, reason: "Câu trả lời có nêu giá, cần nhân viên kiểm tra." };
  const unknown = unknownCodes(reply, products);
  if (unknown.length) return { action: "handoff", reply, productIds, reason: `Câu trả lời nhắc mã không có trong dữ liệu: ${unknown.join(", ")}.` };
  return { action: "answer", reply, productIds, reason };
}

// ─── Messages sent to the customer ────────────────────────────────────────────

const SIGNATURE: Record<AdvisorLanguage, string> = {
  vi: "(Trợ lý AI của AVS-TEK – nhân viên tư vấn sẽ kiểm tra và liên hệ thêm nếu cần.)",
  en: "(AVS-TEK AI assistant – our sales staff will follow up if needed.)",
};

const GREETING: Record<AdvisorLanguage, string> = {
  vi: "Xin chào anh/chị, AVS-TEK có thể hỗ trợ gì ạ? Anh/chị cho biết nhu cầu (loại thiết bị, số cổng, môi trường lắp đặt…) hoặc mã sản phẩm để được tư vấn nhé.",
  en: "Hello, how can AVS-TEK help? Tell us what you need (device type, ports, installation environment…) or a model code and we will advise.",
};

const HANDOFF: Record<AdvisorLanguage, string> = {
  vi: "Cảm ơn anh/chị đã liên hệ AVS-TEK. Yêu cầu này cần nhân viên tư vấn kiểm tra, chúng tôi sẽ phản hồi anh/chị sớm nhất trong giờ làm việc.",
  en: "Thank you for contacting AVS-TEK. A member of our sales team will review your request and reply as soon as possible during business hours.",
};

export function greetingMessage(language: AdvisorLanguage): string {
  return `${GREETING[language]}\n\n${SIGNATURE[language]}`;
}

export function handoffMessage(language: AdvisorLanguage): string {
  return `${HANDOFF[language]}\n\n${SIGNATURE[language]}`;
}

/** The answer with the recommended products' names and links, taken from the database. */
export function composeAdvisorReply(reply: string, products: ProductDoc[], language: AdvisorLanguage): string {
  const lines = products.map((p) => `• ${p.code ? `${p.code} – ` : ""}${p.title}${p.url ? `\n  ${p.url}` : ""}`);
  const heading = language === "vi" ? "Sản phẩm gợi ý:" : "Suggested products:";
  return [reply.trim(), lines.length ? `${heading}\n${lines.join("\n")}` : "", SIGNATURE[language]].filter(Boolean).join("\n\n");
}
