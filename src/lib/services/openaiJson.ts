/**
 * openaiJson.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * One JSON-mode call to the OpenAI Chat Completions API (plain fetch, no SDK),
 * optionally with images (base64 JPEG, no data: prefix). Shared by the chat
 * advisor (key CHATBOX_GPT_SECRET) and the content writer (key AV_WRITE_SECRET):
 * each caller passes its own key and model, so the two are billed and limited
 * separately.
 *
 * OpenAI requires the word "JSON" in the messages when response_format is
 * json_object, so a system message asking for one JSON object is always sent;
 * the prompt itself should still describe the JSON shape it wants.
 *
 * Some models accept only the default temperature: when OpenAI rejects the
 * `temperature` parameter, the call is retried once without it, and later
 * calls to that model leave it out.
 *
 * Server-only: never import this from a Client Component.
 */

const OPENAI_API_URL = "https://api.openai.com/v1/chat/completions";

export type OpenAiErrorCode = "TIMEOUT" | "NETWORK" | "HTTP" | "EMPTY";

export class OpenAiError extends Error {
  readonly code: OpenAiErrorCode;
  readonly status?: number;
  constructor(message: string, code: OpenAiErrorCode, status?: number) {
    super(message);
    this.name = "OpenAiError";
    this.code = code;
    this.status = status;
  }
}

export interface OpenAiJsonRequest {
  apiKey: string;
  model: string;
  prompt: string;
  /** Base64 JPEG images without the data: prefix (the model must support vision). */
  images?: string[];
  temperature: number;
  timeoutMs: number;
}

export interface OpenAiJsonResult {
  text: string;
  /** "stop", or "length" when the answer was cut off by the token limit. */
  finishReason?: string;
}

/** Short, user-facing reason for an OpenAI HTTP error (quota, key, rate limit…). */
export function describeOpenAiHttpError(status: number, body: string): string {
  if (/insufficient_quota/i.test(body)) return "tài khoản OpenAI đã hết hạn mức / hết tiền";
  if (status === 401) return "API key không hợp lệ";
  if (status === 429) return "vượt giới hạn tần suất, thử lại sau";
  let message = "";
  try {
    message = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? "";
  } catch {
    message = body;
  }
  return message.slice(0, 300) || `HTTP ${status}`;
}

/** Models that rejected `temperature` (e.g. gpt-6-luna, gpt-6.2-sol): later calls leave it out. */
const noTemperatureModels = new Set<string>();

function isTemperatureRejected(status: number, body: string): boolean {
  return status === 400 && /temperature/i.test(body) && /unsupported|not support|only the default/i.test(body);
}

export async function openAiJson(req: OpenAiJsonRequest): Promise<OpenAiJsonResult> {
  const content =
    req.images && req.images.length > 0
      ? [
          { type: "text", text: req.prompt },
          ...req.images.map((b64) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${b64}` } })),
        ]
      : req.prompt;

  const deadline = Date.now() + req.timeoutMs;

  async function post(withTemperature: boolean): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, deadline - Date.now()));
    try {
      return await fetch(OPENAI_API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${req.apiKey}` },
        body: JSON.stringify({
          model: req.model,
          ...(withTemperature ? { temperature: req.temperature } : {}),
          response_format: { type: "json_object" },
          // json_object mode needs the word "JSON" in the messages; not every prompt says it.
          messages: [
            { role: "system", content: "Respond with a single valid JSON object only." },
            { role: "user", content },
          ],
        }),
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted) throw new OpenAiError("AI xử lý quá thời gian chờ.", "TIMEOUT");
      throw new OpenAiError(`Không kết nối được OpenAI: ${err instanceof Error ? err.message : String(err)}`, "NETWORK");
    } finally {
      clearTimeout(timer);
    }
  }

  const sendTemperature = !noTemperatureModels.has(req.model);
  let response = await post(sendTemperature);
  if (!response.ok) {
    let body = await response.text().catch(() => "");
    if (sendTemperature && isTemperatureRejected(response.status, body)) {
      noTemperatureModels.add(req.model);
      response = await post(false);
      body = response.ok ? "" : await response.text().catch(() => "");
    }
    if (!response.ok) {
      throw new OpenAiError(
        `OpenAI lỗi ${response.status}: ${describeOpenAiHttpError(response.status, body)}`,
        "HTTP",
        response.status
      );
    }
  }

  const json = (await response.json()) as { choices?: Array<{ message?: { content?: string }; finish_reason?: string }> };
  const choice = json.choices?.[0];
  if (!choice?.message?.content) throw new OpenAiError("AI trả về rỗng.", "EMPTY");
  return { text: choice.message.content, finishReason: choice.finish_reason };
}
