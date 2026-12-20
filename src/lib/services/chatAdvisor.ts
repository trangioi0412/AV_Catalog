/**
 * The chat advisor: answers a website chat customer from the product catalog.
 * Server-only. Prompts and checks live in src/lib/utils/chatAdvisor.ts; the
 * catalog comes from src/lib/services/productCatalog.ts.
 *
 * Provider (CHAT_AI_PROVIDER, "gemini" or "ollama"): Gemini when
 * GEMINI_API_KEY is set, else Ollama. Production uses Gemini because Vercel
 * cannot reach the self-hosted Ollama server; Ollama serves local testing.
 * Models: CHAT_AI_MODEL (Gemini, default gemini-3.5-flash) and
 * CHAT_AI_OLLAMA_MODEL (default CATALOG_AI_REVIEW_MODEL, then qwen3.5:9b).
 */

import { GoogleGenAI } from "@google/genai";
import {
  ANSWER_SCHEMA,
  buildAnswerPrompt,
  buildQueryPrompt,
  composeAdvisorReply,
  greetingMessage,
  handoffMessage,
  parseAdvisorAnswer,
  parseAdvisorQuery,
  QUERY_SCHEMA,
  type AdvisorQuery,
  type ChatTurn,
} from "@/lib/utils/chatAdvisor";
import { searchProducts, type ProductDoc } from "@/lib/utils/productSearch";
import { getProductCatalog } from "@/lib/services/productCatalog";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash";
const DEFAULT_OLLAMA_MODEL = "qwen3.5:9b";
const GEMINI_TIMEOUT_MS = 25_000;
const OLLAMA_TIMEOUT_MS = 90_000;
const OLLAMA_NUM_CTX = 16384;
/** Products handed to the model to choose from. */
const CANDIDATES = 12;

export class AdvisorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdvisorError";
  }
}

export type AdvisorProvider = "gemini" | "ollama";

export function getChatAdvisorProvider(): AdvisorProvider | null {
  const forced = process.env.CHAT_AI_PROVIDER?.trim().toLowerCase();
  if (forced === "gemini" || forced === "ollama") return forced;
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.OLLAMA_BASE_URL) return "ollama";
  return null;
}

export function isChatAdvisorConfigured(): boolean {
  return getChatAdvisorProvider() !== null;
}

export function getChatAdvisorModel(): string {
  return getChatAdvisorProvider() === "ollama"
    ? process.env.CHAT_AI_OLLAMA_MODEL?.trim() || process.env.CATALOG_AI_REVIEW_MODEL?.trim() || DEFAULT_OLLAMA_MODEL
    : process.env.CHAT_AI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new AdvisorError("AI trả lời quá lâu.")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

let gemini: GoogleGenAI | null = null;

async function geminiJson(prompt: string, schema: object): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new AdvisorError("Chưa cấu hình GEMINI_API_KEY.");
  gemini ??= new GoogleGenAI({ apiKey });
  const response = await withTimeout(
    gemini.models.generateContent({
      model: getChatAdvisorModel(),
      contents: prompt,
      config: { responseMimeType: "application/json", responseSchema: schema, temperature: 0.2 },
    }),
    GEMINI_TIMEOUT_MS
  );
  if (!response.text) throw new AdvisorError("AI không trả về nội dung.");
  return response.text;
}

async function ollamaJson(prompt: string, schema: object): Promise<string> {
  const base = process.env.OLLAMA_BASE_URL?.trim();
  if (!base) throw new AdvisorError("Chưa cấu hình OLLAMA_BASE_URL.");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (process.env.OLLAMA_API_KEY) headers.Authorization = `Bearer ${process.env.OLLAMA_API_KEY}`;
  const res = await withTimeout(
    fetch(`${base.replace(/\/+$/, "")}/api/generate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: getChatAdvisorModel(),
        prompt,
        stream: false,
        think: false,
        format: schema,
        options: { temperature: 0.2, num_ctx: OLLAMA_NUM_CTX },
      }),
    }),
    OLLAMA_TIMEOUT_MS
  );
  if (!res.ok) throw new AdvisorError(`Ollama lỗi ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
  const json = (await res.json()) as { response?: string };
  if (!json.response) throw new AdvisorError("AI không trả về nội dung.");
  return json.response;
}

async function generateJson(prompt: string, schema: object): Promise<string> {
  const provider = getChatAdvisorProvider();
  if (!provider) throw new AdvisorError("Chưa cấu hình AI: cần GEMINI_API_KEY hoặc OLLAMA_BASE_URL.");
  try {
    return provider === "gemini" ? await geminiJson(prompt, schema) : await ollamaJson(prompt, schema);
  } catch (err) {
    if (err instanceof AdvisorError) throw err;
    const message = (err as Error).message ?? String(err);
    const credits = /prepayment credits are depleted|"code":\s*402/i.test(message) ? " (tài khoản Gemini đã hết tiền trả trước)" : "";
    throw new AdvisorError(`Lỗi khi gọi ${provider === "gemini" ? "Gemini" : "Ollama"}${credits}: ${message}`.slice(0, 400));
  }
}

export interface AdvisorResult {
  /** "answer": product advice; "greeting": a welcome; "handoff": staff must answer. */
  action: "answer" | "greeting" | "handoff";
  /** The text to send to the customer. */
  message: string;
  /** Products recommended in the message, from the database. */
  products: ProductDoc[];
  /** For staff: why the advisor answered or handed off. */
  reason: string;
  query: AdvisorQuery;
  /** The products found in the catalog and given to the model. */
  candidates: Array<Pick<ProductDoc, "id" | "code" | "title">>;
}

/** Answers the customer's latest message in `turns`. Throws AdvisorError when the AI cannot be reached. */
export async function adviseOnChat(turns: ChatTurn[]): Promise<AdvisorResult> {
  if (!turns.some((t) => t.from === "customer")) throw new AdvisorError("Chưa có tin nhắn nào của khách.");

  const query = parseAdvisorQuery(await generateJson(buildQueryPrompt(turns), QUERY_SCHEMA));
  const lang = query.language;
  const base = { query, candidates: [] as AdvisorResult["candidates"], products: [] as ProductDoc[] };

  if (query.intent === "greeting") {
    return { ...base, action: "greeting", message: greetingMessage(lang), reason: "Khách chào hỏi." };
  }
  if (query.intent !== "product") {
    return { ...base, action: "handoff", message: handoffMessage(lang), reason: "Yêu cầu không phải tư vấn sản phẩm." };
  }

  const { index } = await getProductCatalog();
  const candidates = searchProducts(index, query, CANDIDATES).map((h) => h.doc);
  const listed = candidates.map(({ id, code, title }) => ({ id, code, title }));
  if (candidates.length === 0) {
    return { ...base, action: "handoff", message: handoffMessage(lang), reason: "Không tìm thấy sản phẩm khớp trong database." };
  }

  const answer = parseAdvisorAnswer(await generateJson(buildAnswerPrompt(turns, candidates, lang), ANSWER_SCHEMA), candidates);
  if (answer.action === "handoff") {
    return { ...base, candidates: listed, action: "handoff", message: handoffMessage(lang), reason: answer.reason };
  }
  const products = answer.productIds.map((id) => index.byId.get(id)).filter((p): p is ProductDoc => !!p);
  return {
    ...base,
    candidates: listed,
    action: "answer",
    products,
    message: composeAdvisorReply(answer.reply, products, lang),
    reason: answer.reason,
  };
}
