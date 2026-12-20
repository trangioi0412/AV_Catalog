/**
 * Pure helpers for the website chat inbox (src/lib/services/wixChat.ts):
 * Wix Inbox message → display parts, the webhook body sent by the Wix
 * automation, and the automation object itself. No I/O here, so it is unit
 * tested on its own (chatMessages.test.ts).
 */

/** One renderable piece of a message. Wix sends several kinds; unknown ones fall back to their preview text. */
export type ChatPart =
  | { kind: "text"; text: string }
  | { kind: "image"; url: string; filename?: string }
  | { kind: "file"; url: string; filename?: string }
  | { kind: "form"; title: string; fields: { name: string; value: string }[] };

export interface ChatMessage {
  id: string;
  /** "in" = visitor → business, "out" = business → visitor. */
  direction: "in" | "out";
  createdDate: string | null;
  /** Wix's ordering key (int64 as string); more exact than createdDate. */
  sequence: string;
  parts: ChatPart[];
  /** One line, for lists and notifications. */
  preview: string;
  /** Visible to collaborators only (a note, a form record), not shown to the visitor. */
  internal: boolean;
}

/** The subset of a Wix Inbox v2 message this app reads. */
export interface WixInboxMessage {
  id?: string;
  direction?: string;
  visibility?: string;
  sequence?: string;
  createdDate?: string;
  content?: {
    previewText?: string;
    title?: string;
    basic?: { items?: Array<{ text?: string; image?: { url?: string; filename?: string }; file?: { url?: string; filename?: string } }> };
    template?: { title?: string; textLines?: string[]; buttons?: Array<{ label?: string; launchUrl?: string }> };
    minimal?: { text?: string; url?: string };
    form?: { title?: string; description?: string; fields?: Array<{ name?: string; value?: string }>; media?: Array<{ image?: { url?: string; filename?: string }; file?: { url?: string; filename?: string } }> };
    system?: { text?: string };
  };
}

const PREVIEW_MAX = 200;

function oneLine(text: string, max = PREVIEW_MAX): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function mediaPart(m: { image?: { url?: string; filename?: string }; file?: { url?: string; filename?: string } }): ChatPart | null {
  if (m.image?.url) return { kind: "image", url: m.image.url, filename: m.image.filename };
  if (m.file?.url) return { kind: "file", url: m.file.url, filename: m.file.filename };
  return null;
}

/** Wix Inbox message → what the chat page renders. Never throws on an unknown shape. */
export function normalizeMessage(m: WixInboxMessage): ChatMessage {
  const c = m.content ?? {};
  const parts: ChatPart[] = [];

  if (c.basic?.items) {
    for (const item of c.basic.items) {
      if (item.text) parts.push({ kind: "text", text: item.text });
      else {
        const media = mediaPart(item);
        if (media) parts.push(media);
      }
    }
  } else if (c.template) {
    const lines = [c.template.title, ...(c.template.textLines ?? [])].filter(Boolean) as string[];
    const buttons = (c.template.buttons ?? []).map((b) => (b.launchUrl ? `${b.label} (${b.launchUrl})` : b.label)).filter(Boolean);
    if (buttons.length) lines.push(`[${buttons.join("] [")}]`);
    if (lines.length) parts.push({ kind: "text", text: lines.join("\n") });
  } else if (c.minimal?.text) {
    parts.push({ kind: "text", text: c.minimal.url ? `${c.minimal.text} (${c.minimal.url})` : c.minimal.text });
  } else if (c.form) {
    parts.push({
      kind: "form",
      title: c.form.title || c.form.description || "Form",
      fields: (c.form.fields ?? []).map((f) => ({ name: f.name ?? "", value: f.value ?? "" })),
    });
    for (const media of c.form.media ?? []) {
      const part = mediaPart(media);
      if (part) parts.push(part);
    }
  } else if (c.system?.text) {
    parts.push({ kind: "text", text: c.system.text });
  }

  if (parts.length === 0 && c.previewText) parts.push({ kind: "text", text: c.previewText });

  const first = parts[0];
  const firstText = parts.find((p): p is Extract<ChatPart, { kind: "text" }> => p.kind === "text");
  const preview = c.previewText
    ? oneLine(c.previewText)
    : firstText
      ? oneLine(firstText.text)
      : first?.kind === "image"
        ? "[Ảnh]"
        : first?.kind === "file"
          ? "[Tệp đính kèm]"
          : first?.kind === "form"
            ? `[${first.title}]`
            : "";

  return {
    id: m.id ?? "",
    direction: m.direction === "BUSINESS_TO_PARTICIPANT" ? "out" : "in",
    createdDate: m.createdDate ?? null,
    sequence: m.sequence ?? "0",
    parts,
    preview,
    internal: m.visibility === "BUSINESS",
  };
}

/** Oldest first, by Wix's sequence (int64 strings: compare by length, then lexically). */
export function sortMessages(messages: ChatMessage[]): ChatMessage[] {
  return [...messages].sort((a, b) =>
    a.sequence.length !== b.sequence.length ? a.sequence.length - b.sequence.length : a.sequence < b.sequence ? -1 : a.sequence > b.sequence ? 1 : 0
  );
}

/** What the conversation list shows of a conversation's last message. */
export interface LastMessage {
  lastMessage: string;
  lastMessageAt: string;
  lastDirection: "in" | "out";
}

/**
 * The newest message the visitor can see, when it is newer than what the list
 * holds; null when the list is already up to date. Internal notes are skipped:
 * they are not part of the chat.
 *
 * The list stores the webhook's arrival time for visitor messages and Wix's own
 * time for replies sent from this app, both at or after the message's
 * `createdDate`, so only messages the list never heard of (a reply typed in
 * Wix Inbox, a message that arrived while the webhook was off) count as newer.
 */
export function newerLastMessage(storedAt: string | null, messages: ChatMessage[]): LastMessage | null {
  const latest = sortMessages(messages)
    .reverse()
    .find((m) => !m.internal && m.createdDate);
  if (!latest?.createdDate) return null;
  const at = Date.parse(latest.createdDate);
  if (!Number.isFinite(at)) return null;
  if (storedAt && Date.parse(storedAt) >= at) return null;
  return {
    lastMessage: (latest.preview || "(tin nhắn)").slice(0, 500),
    lastMessageAt: new Date(at).toISOString(),
    lastDirection: latest.direction,
  };
}

/** Body of a reply: plain text, as the Wix chat widget shows it. */
export function buildReplyBody(conversationId: string, text: string) {
  return {
    conversationId,
    sendAs: "CALLER",
    sendNotifications: true,
    message: {
      content: { previewText: oneLine(text, 256), basic: { items: [{ text }] } },
      targetChannels: ["CHAT"],
      visibility: "BUSINESS_AND_PARTICIPANT",
      direction: "BUSINESS_TO_PARTICIPANT",
    },
  };
}

// ─── Webhook from the Wix automation ──────────────────────────────────────────

export interface ChatWebhookEvent {
  token: string;
  summary: string;
  contactId: string | null;
  visitorId: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidOrNull(v: unknown): string | null {
  return typeof v === "string" && UUID.test(v.trim()) ? v.trim().toLowerCase() : null;
}

/**
 * The "Send HTTP request" action posts `{ data: { token, summary, contactId, visitorId } }`
 * ("Nest request body under data" on) — fields at the top level are accepted too.
 * Returns null only for a body that is not an object; the caller checks the
 * token first, then that there is a participant (contactId or visitorId).
 */
export function parseChatWebhook(body: unknown): ChatWebhookEvent | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const outer = body as Record<string, unknown>;
  const data = (outer.data && typeof outer.data === "object" ? outer.data : outer) as Record<string, unknown>;
  return {
    token: typeof data.token === "string" ? data.token : "",
    summary: typeof data.summary === "string" ? oneLine(data.summary, 1000) : "",
    contactId: uuidOrNull(data.contactId),
    visitorId: uuidOrNull(data.visitorId),
  };
}

// ─── The Wix automation that calls the webhook ────────────────────────────────

/** Wix Inbox app: trigger "Message received (Wix Chat or Inbox preset email)". */
export const CHAT_TRIGGER = { appId: "141fbfae-511e-6817-c9f0-48993a7547d1", triggerKey: "wix_chat-message_receive_from_uou" } as const;
/** Wix Automations app: action "Send HTTP request". */
export const WEBHOOK_ACTION = { appId: "139ef4fa-c108-8f9a-c7be-d5f492a2c939", actionKey: "webhooks-action" } as const;
/** Wix Chat's own "email the owner on every chat message" automation, replaced by this app's notifications. */
export const LEGACY_CHAT_EMAIL_TRIGGER = { appId: "14517e1a-3ff0-af98-408e-2bd6953c36a2", triggerKey: "wix_chat-new_chat_message" } as const;

export const CHAT_AUTOMATION_NAME = "AVS Content Manager: chuyển tin nhắn chat";

/**
 * Automation: new chat message → POST {token, summary, contactId, visitorId} to `url`.
 * `actionId` is kept across updates so the builder sees the same step.
 */
export function buildChatAutomationConfiguration(opts: { url: string; token: string; actionId: string; status: "ACTIVE" | "INACTIVE" }) {
  const v = (path: string) => `{{var("${path}")}}`;
  return {
    status: opts.status,
    trigger: { appId: CHAT_TRIGGER.appId, triggerKey: CHAT_TRIGGER.triggerKey, filters: [] },
    rootActionIds: [opts.actionId],
    actions: {
      [opts.actionId]: {
        id: opts.actionId,
        type: "APP_DEFINED",
        displayName: "Gửi tới AVS Content Manager",
        namespace: `${WEBHOOK_ACTION.actionKey}-1`,
        appDefinedInfo: {
          appId: WEBHOOK_ACTION.appId,
          actionKey: WEBHOOK_ACTION.actionKey,
          inputMapping: {
            method: "POST",
            url: opts.url,
            hasCustomParams: true,
            customParams: [
              { key: "token", value: opts.token },
              { key: "summary", value: v("summary") },
              { key: "contactId", value: v("contactId") },
              { key: "visitorId", value: v("visitorId") },
            ],
            wrapParamsWithDataObject: true,
          },
          skipConditionOrExpressionGroups: [],
          postActionIds: [],
        },
      },
    },
  };
}

// ─── Notification e-mail ──────────────────────────────────────────────────────

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/;

export function isValidEmail(s: string): boolean {
  return s.length <= 254 && EMAIL_RE.test(s);
}
