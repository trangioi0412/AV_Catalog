/**
 * Website chat inbox (Wix Chat on www.avs-tek.vn), server side.
 *
 * Wix has no public "list conversations" API, so this app keeps its own list:
 * a Wix automation ("Message received" → "Send HTTP request") posts every new
 * visitor message to /api/webhooks/wix-chat, which records the conversation in
 * the CMS collection AvsChatConversations and e-mails the addresses kept in
 * AvsChatNotifyEmails (managed in this app, not Wix's own notification list).
 * Messages are read and answered live through the Wix Inbox v2 API.
 *
 * Server-only: uses the Wix API key through src/lib/wix/server-client.ts.
 */

import { randomUUID } from "node:crypto";
import { wixApiFetch, wixDataFetch, WixServerClientError } from "@/lib/wix/server-client";
import { sendChatNotificationEmail, type ChatEmailResult } from "@/lib/services/emailService";
import {
  buildChatAutomationConfiguration,
  buildReplyBody,
  CHAT_AUTOMATION_NAME,
  CHAT_TRIGGER,
  LEGACY_CHAT_EMAIL_TRIGGER,
  newerLastMessage,
  normalizeMessage,
  sortMessages,
  WEBHOOK_ACTION,
  type ChatMessage,
  type ChatWebhookEvent,
  type WixInboxMessage,
} from "@/lib/utils/chatMessages";
import { toTurns } from "@/lib/utils/chatAdvisor";
import { adviseOnChat, isChatAdvisorConfigured, type AdvisorResult } from "@/lib/services/chatAdvisor";

export class ChatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChatError";
  }
}

// ─── CMS collections ──────────────────────────────────────────────────────────

const CONVERSATIONS = "AvsChatConversations";
const NOTIFY_EMAILS = "AvsChatNotifyEmails";
const SETTINGS = "AvsChatSettings";
const ADMIN_ONLY = { insert: "ADMIN", update: "ADMIN", remove: "ADMIN", read: "ADMIN" };

const COLLECTIONS = [
  {
    id: CONVERSATIONS,
    displayName: "AVS – Hội thoại chat",
    fields: [
      { key: "title", displayName: "Tên khách", type: "TEXT" },
      { key: "conversationId", displayName: "Conversation ID", type: "TEXT" },
      { key: "contactId", displayName: "Contact ID", type: "TEXT" },
      { key: "visitorId", displayName: "Visitor ID", type: "TEXT" },
      { key: "email", displayName: "Email", type: "TEXT" },
      { key: "phone", displayName: "Điện thoại", type: "TEXT" },
      { key: "lastMessage", displayName: "Tin cuối", type: "TEXT" },
      { key: "lastMessageAt", displayName: "Thời gian tin cuối", type: "DATETIME" },
      { key: "lastDirection", displayName: "Chiều tin cuối", type: "TEXT" },
      { key: "unread", displayName: "Chưa đọc", type: "BOOLEAN" },
      { key: "notifiedAt", displayName: "Gửi mail lúc", type: "DATETIME" },
      { key: "aiPaused", displayName: "Tắt AI tự trả lời", type: "BOOLEAN" },
      { key: "aiRepliedAt", displayName: "AI trả lời lúc", type: "DATETIME" },
      { key: "deletedAt", displayName: "Đã xoá lúc", type: "DATETIME" },
    ],
  },
  {
    id: SETTINGS,
    displayName: "AVS – Cài đặt chat",
    fields: [
      { key: "title", displayName: "Khoá", type: "TEXT" },
      { key: "aiAutoReply", displayName: "AI tự trả lời", type: "BOOLEAN" },
    ],
  },
  {
    id: NOTIFY_EMAILS,
    displayName: "AVS – Email nhận thông báo chat",
    fields: [
      { key: "title", displayName: "Email", type: "TEXT" },
      { key: "name", displayName: "Tên", type: "TEXT" },
      { key: "active", displayName: "Đang nhận", type: "BOOLEAN" },
    ],
  },
];

let collectionsReady: Promise<void> | null = null;

/**
 * Creates the admin-only collections the first time they are needed, and adds
 * fields introduced since a collection was created.
 */
export function ensureChatCollections(): Promise<void> {
  collectionsReady ??= (async () => {
    for (const c of COLLECTIONS) {
      let existing: { fields?: Array<{ key?: string }> } | undefined;
      try {
        existing = ((await wixDataFetch(`collections/${c.id}`, undefined, "GET")) as { collection?: typeof existing }).collection;
      } catch (err) {
        if (!(err instanceof WixServerClientError) || err.status !== 404) throw err;
        await wixDataFetch("collections", { collection: { ...c, permissions: ADMIN_ONLY } });
        continue;
      }
      const have = new Set((existing?.fields ?? []).map((f) => f.key));
      for (const field of c.fields.filter((f) => !have.has(f.key))) {
        await wixDataFetch("collections/create-field", { dataCollectionId: c.id, field });
      }
    }
  })().catch((err) => {
    collectionsReady = null; // retry on the next call
    throw err;
  });
  return collectionsReady;
}

interface DataItem {
  id?: string;
  data?: Record<string, unknown>;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** Wix returns DATETIME fields as { $date } or as a plain ISO string. */
function dateOf(v: unknown): string | null {
  if (typeof v === "string") return v || null;
  if (v && typeof v === "object" && typeof (v as { $date?: unknown }).$date === "string") return (v as { $date: string }).$date;
  return null;
}

const wixDate = (iso: string) => ({ $date: iso });

// ─── Conversations (this app's list) ──────────────────────────────────────────

export interface ChatConversation {
  /** CMS item id: the key the chat page uses. */
  id: string;
  conversationId: string;
  contactId: string | null;
  visitorId: string | null;
  name: string;
  email: string;
  phone: string;
  lastMessage: string;
  lastMessageAt: string | null;
  lastDirection: "in" | "out";
  unread: boolean;
  notifiedAt: string | null;
  /** True when staff turned the AI off for this conversation, or took it over by replying. */
  aiPaused: boolean;
  aiRepliedAt: string | null;
  /** Set when staff deleted the conversation from the list; cleared when the visitor writes again. */
  deletedAt: string | null;
}

function toConversation(item: DataItem): ChatConversation {
  const d = item.data ?? {};
  return {
    id: item.id ?? str(d._id),
    conversationId: str(d.conversationId),
    contactId: str(d.contactId) || null,
    visitorId: str(d.visitorId) || null,
    name: str(d.title),
    email: str(d.email),
    phone: str(d.phone),
    lastMessage: str(d.lastMessage),
    lastMessageAt: dateOf(d.lastMessageAt),
    lastDirection: d.lastDirection === "out" ? "out" : "in",
    unread: d.unread === true,
    notifiedAt: dateOf(d.notifiedAt),
    aiPaused: d.aiPaused === true,
    aiRepliedAt: dateOf(d.aiRepliedAt),
    deletedAt: dateOf(d.deletedAt),
  };
}

/** The conversations of the list, newest first; deleted ones are left out. */
export async function listConversations(limit = 200): Promise<ChatConversation[]> {
  await ensureChatCollections();
  const res = (await wixDataFetch("items/query", {
    dataCollectionId: CONVERSATIONS,
    query: { sort: [{ fieldName: "lastMessageAt", order: "DESC" }], paging: { limit } },
  })) as { dataItems?: DataItem[] };
  return (res.dataItems ?? []).map(toConversation).filter((c) => !c.deletedAt);
}

/**
 * Removes a conversation from this app's list. Wix offers no way to delete an
 * inbox conversation, so it stays in Wix Inbox; the record is kept, marked
 * deleted, so a new message from the visitor brings the conversation back and
 * importing earlier conversations does not.
 */
export async function deleteConversation(id: string): Promise<void> {
  await ensureChatCollections();
  await patchConversation(id, { deletedAt: wixDate(new Date().toISOString()), unread: false });
}

export async function getConversation(id: string): Promise<ChatConversation | null> {
  await ensureChatCollections();
  try {
    const res = (await wixDataFetch(
      `items/${encodeURIComponent(id)}?dataCollectionId=${CONVERSATIONS}`,
      undefined,
      "GET"
    )) as { dataItem?: DataItem };
    return res.dataItem ? toConversation(res.dataItem) : null;
  } catch (err) {
    if (err instanceof WixServerClientError && err.status === 404) return null;
    throw err;
  }
}

async function findConversation(keys: { conversationId?: string; contactId?: string | null; visitorId?: string | null }): Promise<ChatConversation | null> {
  const or = [
    keys.conversationId ? { conversationId: keys.conversationId } : null,
    keys.contactId ? { contactId: keys.contactId } : null,
    keys.visitorId ? { visitorId: keys.visitorId } : null,
  ].filter(Boolean);
  if (or.length === 0) return null;
  const res = (await wixDataFetch("items/query", {
    dataCollectionId: CONVERSATIONS,
    query: { filter: { $or: or }, sort: [{ fieldName: "lastMessageAt", order: "DESC" }], paging: { limit: 1 } },
  })) as { dataItems?: DataItem[] };
  const item = res.dataItems?.[0];
  return item ? toConversation(item) : null;
}

async function patchConversation(id: string, fields: Record<string, unknown>): Promise<void> {
  const fieldModifications = Object.entries(fields).map(([fieldPath, value]) =>
    value === null || value === undefined ? { fieldPath, action: "REMOVE_FIELD" } : { fieldPath, action: "SET_FIELD", setFieldOptions: { value } }
  );
  await wixDataFetch(
    `items/${encodeURIComponent(id)}`,
    { dataCollectionId: CONVERSATIONS, patch: { dataItemId: id, fieldModifications } },
    "PATCH"
  );
}

async function insertConversation(fields: Record<string, unknown>): Promise<string> {
  const data = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null && v !== undefined && v !== ""));
  const res = (await wixDataFetch("items", { dataCollectionId: CONVERSATIONS, dataItem: { data } })) as { dataItem?: DataItem };
  const id = res.dataItem?.id ?? str(res.dataItem?.data?._id);
  if (!id) throw new ChatError("Wix không trả về ID của hội thoại vừa lưu.");
  return id;
}

export async function markConversationRead(id: string): Promise<void> {
  await ensureChatCollections();
  await patchConversation(id, { unread: false });
}

// ─── Wix Inbox ────────────────────────────────────────────────────────────────

interface WixConversation {
  id?: string;
  participant?: { anonymousVisitorId?: string; contactId?: string; memberId?: string };
  participantDisplayData?: { name?: string; imageUrl?: string };
}

async function getOrCreateWixConversation(participantId: Record<string, string>): Promise<WixConversation> {
  const res = (await wixApiFetch("inbox/v2/conversations", "POST", { participantId })) as { conversation?: WixConversation };
  if (!res.conversation?.id) throw new ChatError("Wix không trả về hội thoại.");
  return res.conversation;
}

async function fetchMessages(conversationId: string, limit: number, cursor?: string): Promise<{ messages: WixInboxMessage[]; next: string | null }> {
  const qs = new URLSearchParams({ conversationId, visibility: "BUSINESS", "paging.limit": String(limit) });
  if (cursor) qs.set("paging.cursor", cursor);
  const res = (await wixApiFetch(`inbox/v2/messages?${qs}`, "GET")) as {
    messages?: WixInboxMessage[];
    pagingMetadata?: { cursors?: { next?: string } };
  };
  return { messages: res.messages ?? [], next: res.pagingMetadata?.cursors?.next ?? null };
}

/**
 * The live conversation for a participant. Wix merges a visitor's conversation
 * into a new one when they become a contact, so a stored id can go stale:
 * look it up again from the participant ids. Prefers the contact's
 * conversation, falling back to the anonymous visitor's when that one holds
 * the messages.
 */
async function resolveWixConversation(contactId: string | null, visitorId: string | null): Promise<WixConversation> {
  if (contactId) {
    const conv = await getOrCreateWixConversation({ contactId });
    if (!visitorId) return conv;
    const { messages } = await fetchMessages(conv.id!, 1);
    if (messages.length > 0) return conv;
  }
  if (visitorId) return getOrCreateWixConversation({ anonymousVisitorId: visitorId });
  throw new ChatError("Không có contactId hay visitorId để tìm hội thoại.");
}

export interface MessagePage {
  messages: ChatMessage[];
  /** Cursor of older messages, null when this is the start of the conversation. */
  olderCursor: string | null;
}

/** Newest `limit` messages (oldest first in the result); pass `cursor` for the page before. */
export async function listMessages(conversationId: string, cursor?: string, limit = 30): Promise<MessagePage> {
  const { messages, next } = await fetchMessages(conversationId, limit, cursor);
  return { messages: sortMessages(messages.map(normalizeMessage)), olderCursor: next };
}

// ─── Sync with Wix Inbox ──────────────────────────────────────────────────────
//
// The webhook only reports visitor messages. Replies typed in Wix Inbox (or a
// visitor message sent while the webhook was off) reach this app's list here:
// the newest messages of each stored conversation are read back from Wix.

/** Only conversations active in this window are polled. */
const SYNC_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const SYNC_MAX_CONVERSATIONS = 30;
const SYNC_CONCURRENCY = 5;
/** Several open tabs share one sync per instance in this interval. */
const SYNC_INTERVAL_MS = 30 * 1000;

/**
 * Brings one stored conversation's last message in line with Wix. Pass the
 * messages already fetched (newest page) to skip the read. A visitor message
 * the list never heard of marks the conversation unread; a reply from Wix
 * leaves the unread state alone, as it may be an automatic answer.
 */
export async function refreshConversation(conv: ChatConversation, messages?: ChatMessage[]): Promise<ChatConversation> {
  const recent = messages ?? (await fetchMessages(conv.conversationId, 5)).messages.map(normalizeMessage);
  const update = newerLastMessage(conv.lastMessageAt, recent);
  if (!update) return conv;
  const unread = update.lastDirection === "in" ? true : conv.unread;
  await patchConversation(conv.id, {
    lastMessage: update.lastMessage,
    lastMessageAt: wixDate(update.lastMessageAt),
    lastDirection: update.lastDirection,
    unread,
  });
  return { ...conv, ...update, unread };
}

let lastSync: { at: number; run: Promise<void> } | null = null;

/** Refreshes the recently active conversations; at most once per SYNC_INTERVAL_MS per server instance. */
export function syncConversations(now = Date.now()): Promise<void> {
  if (lastSync && now - lastSync.at < SYNC_INTERVAL_MS) return lastSync.run;
  const run = (async () => {
    const recent = (await listConversations(SYNC_MAX_CONVERSATIONS)).filter(
      (c) => c.conversationId && (!c.lastMessageAt || now - Date.parse(c.lastMessageAt) < SYNC_WINDOW_MS)
    );
    for (let i = 0; i < recent.length; i += SYNC_CONCURRENCY) {
      await Promise.all(
        recent.slice(i, i + SYNC_CONCURRENCY).map((c) =>
          refreshConversation(c).catch((err) => {
            console.error(`[wixChat] sync of ${c.id} failed:`, (err as Error).message);
          })
        )
      );
    }
  })();
  lastSync = { at: now, run };
  run.catch(() => {
    // A failed sync (Wix down, CMS error) is retried on the next poll.
    if (lastSync?.run === run) lastSync = null;
  });
  return run;
}

/** The live Wix conversation id of a stored conversation (it changes when a visitor becomes a contact). */
async function liveConversationId(conv: ChatConversation): Promise<string> {
  if (!conv.contactId && !conv.visitorId) return conv.conversationId;
  return (await resolveWixConversation(conv.contactId, conv.visitorId)).id!;
}

/**
 * Sends a text reply into the visitor's chat and updates the stored
 * conversation. A reply from staff (`by: "staff"`) marks the conversation read
 * and turns the AI off for it: a person has taken it over.
 */
export async function sendReply(conv: ChatConversation, text: string, by: "staff" | "ai" = "staff"): Promise<ChatMessage> {
  const conversationId = await liveConversationId(conv);
  const res = (await wixApiFetch("inbox/v2/messages", "POST", buildReplyBody(conversationId, text))) as { message?: WixInboxMessage };
  const message = normalizeMessage(res.message ?? {});
  const at = wixDate(message.createdDate ?? new Date().toISOString());
  await patchConversation(conv.id, {
    conversationId,
    lastMessage: message.preview || text.slice(0, 200),
    lastMessageAt: at,
    lastDirection: "out",
    ...(by === "staff" ? { unread: false, aiPaused: true } : { aiRepliedAt: at }),
  });
  return message;
}

/** Turns the AI's automatic answers on or off for one conversation. */
export async function setConversationAiPaused(id: string, paused: boolean): Promise<void> {
  await ensureChatCollections();
  await patchConversation(id, { aiPaused: paused });
}

/** The latest messages of a conversation, read from Wix, oldest first. */
export async function recentMessages(conv: ChatConversation, limit = 20): Promise<ChatMessage[]> {
  const { messages } = await fetchMessages(await liveConversationId(conv), limit);
  return sortMessages(messages.map(normalizeMessage));
}

// ─── Contacts ─────────────────────────────────────────────────────────────────

interface ContactInfo {
  name: string;
  email: string;
  phone: string;
}

/** The subset of a Wix Contacts v4 contact this app reads. */
interface WixContact {
  id?: string;
  info?: {
    name?: { first?: string; last?: string };
    emails?: { items?: Array<{ email?: string }> };
    phones?: { items?: Array<{ phone?: string }> };
  };
  primaryInfo?: { email?: string; phone?: string };
}

function contactInfoOf(contact: WixContact | undefined): ContactInfo {
  const info = contact?.info;
  return {
    name: [info?.name?.first, info?.name?.last].filter(Boolean).join(" ").trim(),
    email: contact?.primaryInfo?.email ?? info?.emails?.items?.[0]?.email ?? "",
    phone: contact?.primaryInfo?.phone ?? info?.phones?.items?.[0]?.phone ?? "",
  };
}

async function getContactInfo(contactId: string): Promise<ContactInfo | null> {
  try {
    const res = (await wixApiFetch(`contacts/v4/contacts/${encodeURIComponent(contactId)}`, "GET")) as { contact?: WixContact };
    return contactInfoOf(res.contact);
  } catch (err) {
    console.error("[wixChat] contact lookup failed:", (err as Error).message);
    return null;
  }
}

// ─── Incoming message (webhook) ───────────────────────────────────────────────

/** A visitor typing several lines in a row gets one e-mail, not one per line. */
const NOTIFY_QUIET_MS = 5 * 60 * 1000;

export interface IncomingResult {
  conversation: ChatConversation;
  /** True when the managers should be e-mailed for this message. */
  notify: boolean;
}

/** Records a new visitor message. E-mailing is left to the caller (it runs after the webhook answers). */
export async function recordIncomingMessage(event: ChatWebhookEvent, now = new Date()): Promise<IncomingResult> {
  await ensureChatCollections();
  const wixConv = await resolveWixConversation(event.contactId, event.visitorId);
  const contact = event.contactId ? await getContactInfo(event.contactId) : null;
  const existing = await findConversation({ conversationId: wixConv.id, contactId: event.contactId, visitorId: event.visitorId });

  const nowIso = now.toISOString();
  const name = contact?.name || wixConv.participantDisplayData?.name || existing?.name || "Khách truy cập";
  const notify =
    !existing ||
    !existing.unread ||
    !existing.notifiedAt ||
    now.getTime() - new Date(existing.notifiedAt).getTime() >= NOTIFY_QUIET_MS;

  const fields: Record<string, unknown> = {
    title: name,
    conversationId: wixConv.id,
    contactId: event.contactId ?? existing?.contactId ?? undefined,
    visitorId: event.visitorId ?? existing?.visitorId ?? undefined,
    email: contact?.email || existing?.email || undefined,
    phone: contact?.phone || existing?.phone || undefined,
    lastMessage: event.summary || "(tin nhắn mới)",
    lastMessageAt: wixDate(nowIso),
    lastDirection: "in",
    unread: true,
    ...(notify ? { notifiedAt: wixDate(nowIso) } : {}),
  };

  let id: string;
  if (existing) {
    id = existing.id;
    const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    // A deleted conversation comes back when the visitor writes again (null removes the field).
    if (existing.deletedAt) patch.deletedAt = null;
    await patchConversation(id, patch);
  } else {
    id = await insertConversation(fields);
  }

  return {
    notify,
    conversation: {
      id,
      conversationId: wixConv.id!,
      contactId: (fields.contactId as string | undefined) ?? null,
      visitorId: (fields.visitorId as string | undefined) ?? null,
      name,
      email: str(fields.email),
      phone: str(fields.phone),
      lastMessage: str(fields.lastMessage),
      lastMessageAt: nowIso,
      lastDirection: "in",
      unread: true,
      notifiedAt: notify ? nowIso : existing?.notifiedAt ?? null,
      aiPaused: existing?.aiPaused ?? false,
      aiRepliedAt: existing?.aiRepliedAt ?? null,
      deletedAt: null,
    },
  };
}

// ─── AI auto-reply ────────────────────────────────────────────────────────────
//
// After a visitor message is recorded, the advisor (src/lib/services/chatAdvisor.ts)
// answers it when the AI is switched on (AvsChatSettings.aiAutoReply), the
// conversation is not taken over by staff, and no newer message has arrived.

const SETTINGS_KEY = "settings";
/** Lets a visitor finish typing a few lines; only the last one is answered. */
const AUTO_REPLY_DELAY_MS = 8_000;
/** Within this window a greeting or hand-off is not repeated, and a staff reply keeps the AI quiet. */
const AI_QUIET_MS = 30 * 60 * 1000;

export interface ChatSettings {
  aiAutoReply: boolean;
}

async function settingsItem(): Promise<DataItem | null> {
  await ensureChatCollections();
  const res = (await wixDataFetch("items/query", {
    dataCollectionId: SETTINGS,
    query: { filter: { title: SETTINGS_KEY }, paging: { limit: 1 } },
  })) as { dataItems?: DataItem[] };
  return res.dataItems?.[0] ?? null;
}

export async function getChatSettings(): Promise<ChatSettings> {
  const item = await settingsItem();
  return { aiAutoReply: item?.data?.aiAutoReply === true };
}

export async function setAiAutoReply(enabled: boolean): Promise<ChatSettings> {
  const item = await settingsItem();
  const id = item?.id ?? str(item?.data?._id);
  if (id) {
    await wixDataFetch(
      `items/${encodeURIComponent(id)}`,
      {
        dataCollectionId: SETTINGS,
        patch: { dataItemId: id, fieldModifications: [{ fieldPath: "aiAutoReply", action: "SET_FIELD", setFieldOptions: { value: enabled } }] },
      },
      "PATCH"
    );
  } else {
    await wixDataFetch("items", { dataCollectionId: SETTINGS, dataItem: { data: { title: SETTINGS_KEY, aiAutoReply: enabled } } });
  }
  return { aiAutoReply: enabled };
}

export interface AutoReplyOutcome {
  sent: boolean;
  /** Why the AI answered or stayed silent, for the logs. */
  reason: string;
  action?: AdvisorResult["action"];
}

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

/**
 * True when staff answered the visitor within AI_QUIET_MS: a business message
 * that follows a visitor message and is not the AI's own. A welcome message
 * sent before the visitor wrote does not count.
 */
function staffIsActive(messages: ChatMessage[], conv: ChatConversation, now: number): boolean {
  const visible = messages.filter((m) => !m.internal);
  const firstVisitor = visible.findIndex((m) => m.direction === "in");
  if (firstVisitor < 0) return false;
  const aiAt = ms(conv.aiRepliedAt);
  return visible.slice(firstVisitor).some((m) => {
    const at = ms(m.createdDate);
    return m.direction === "out" && at > now - AI_QUIET_MS && !(at <= aiAt);
  });
}

/**
 * Answers the visitor's latest message with the advisor, unless it should
 * stay silent. Runs after the webhook has answered Wix (Next's `after`).
 */
export async function autoReply(conversationItemId: string, receivedAt: string, delayMs = AUTO_REPLY_DELAY_MS): Promise<AutoReplyOutcome> {
  const skip = (reason: string): AutoReplyOutcome => ({ sent: false, reason });
  if (!isChatAdvisorConfigured()) return skip("AI chưa được cấu hình.");
  if (!(await getChatSettings()).aiAutoReply) return skip("AI tự trả lời đang tắt.");

  await new Promise((r) => setTimeout(r, delayMs));
  const conv = await getConversation(conversationItemId);
  if (!conv) return skip("Không tìm thấy hội thoại.");
  if (conv.aiPaused) return skip("AI đã tắt cho hội thoại này.");
  if (ms(conv.lastMessageAt) > ms(receivedAt)) return skip("Khách vừa gửi tin mới hơn; tin đó sẽ được trả lời.");
  if (conv.lastDirection === "out") return skip("Hội thoại đã được trả lời.");

  const now = Date.now();
  const messages = await recentMessages(conv);
  const visible = messages.filter((m) => !m.internal);
  if (visible.at(-1)?.direction !== "in") return skip("Tin cuối không phải của khách.");
  if (staffIsActive(messages, conv, now)) return skip("Nhân viên đang trả lời hội thoại này.");

  const result = await adviseOnChat(toTurns(messages));
  if (result.action !== "answer" && ms(conv.aiRepliedAt) > now - AI_QUIET_MS) {
    return { sent: false, action: result.action, reason: `Không gửi lại lời chào/chuyển nhân viên trong ${AI_QUIET_MS / 60000} phút. ${result.reason}` };
  }
  await sendReply(conv, result.message, "ai");
  return { sent: true, action: result.action, reason: result.reason };
}

// ─── Import of earlier conversations ──────────────────────────────────────────
//
// Wix offers no way to list inbox conversations, so earlier ones are found
// through the site's contacts: each contact's conversation is opened and kept
// when it holds a message the visitor can see. Anonymous visitors who never
// left contact details have no contact and cannot be imported.

const CONTACTS_PAGE = 1000;
/** Guards against an unexpectedly large contact list running past the request time limit. */
const IMPORT_MAX_CONTACTS = 2000;
const IMPORT_CONCURRENCY = 5;

export interface ImportResult {
  /** Contacts checked. */
  scanned: number;
  /** Conversations added to the list. */
  imported: number;
  /** Conversations already in the list whose last message was brought up to date. */
  updated: number;
  /** Contacts without a chat message. */
  empty: number;
  /** Conversations staff deleted from the list: left out. */
  deleted: number;
  failed: number;
  /** True when the contact list was longer than IMPORT_MAX_CONTACTS. */
  truncated: boolean;
}

async function listContacts(): Promise<{ contacts: WixContact[]; truncated: boolean }> {
  const contacts: WixContact[] = [];
  for (let offset = 0; offset < IMPORT_MAX_CONTACTS; offset += CONTACTS_PAGE) {
    const res = (await wixApiFetch("contacts/v4/contacts/query", "POST", {
      query: { paging: { limit: CONTACTS_PAGE, offset } },
    })) as { contacts?: WixContact[] };
    const page = res.contacts ?? [];
    contacts.push(...page);
    if (page.length < CONTACTS_PAGE) return { contacts, truncated: false };
  }
  return { contacts, truncated: true };
}

async function importContact(contact: WixContact): Promise<"imported" | "updated" | "empty" | "deleted"> {
  const contactId = contact.id!;
  const wixConv = await getOrCreateWixConversation({ contactId });
  const { messages } = await fetchMessages(wixConv.id!, 5);
  const last = newerLastMessage(null, messages.map(normalizeMessage));
  if (!last) return "empty";

  const existing = await findConversation({ conversationId: wixConv.id, contactId });
  if (existing?.deletedAt) return "deleted";
  if (existing) {
    if (existing.conversationId !== wixConv.id) await patchConversation(existing.id, { conversationId: wixConv.id });
    const current = { ...existing, conversationId: wixConv.id! };
    const refreshed = await refreshConversation(current, messages.map(normalizeMessage));
    return refreshed === current ? "empty" : "updated";
  }

  const info = contactInfoOf(contact);
  await insertConversation({
    title: info.name || wixConv.participantDisplayData?.name || "Khách truy cập",
    conversationId: wixConv.id,
    contactId,
    email: info.email,
    phone: info.phone,
    lastMessage: last.lastMessage,
    lastMessageAt: wixDate(last.lastMessageAt),
    lastDirection: last.lastDirection,
    // Earlier conversations come in as read: they are history, not new mail.
    unread: false,
  });
  return "imported";
}

/** Adds every contact's existing Wix chat conversation to the list. Safe to run again. */
export async function importContactConversations(): Promise<ImportResult> {
  await ensureChatCollections();
  const { contacts, truncated } = await listContacts();
  const result: ImportResult = { scanned: 0, imported: 0, updated: 0, empty: 0, deleted: 0, failed: 0, truncated };
  const withId = contacts.filter((c) => c.id);
  for (let i = 0; i < withId.length; i += IMPORT_CONCURRENCY) {
    const outcomes = await Promise.allSettled(withId.slice(i, i + IMPORT_CONCURRENCY).map(importContact));
    for (const o of outcomes) {
      result.scanned++;
      if (o.status === "fulfilled") result[o.value]++;
      else {
        result.failed++;
        console.error("[wixChat] import of a contact failed:", (o.reason as Error)?.message);
      }
    }
  }
  return result;
}

// ─── Notification e-mails (managed here, not in Wix) ──────────────────────────

export interface NotifyRecipient {
  id: string;
  email: string;
  name: string;
  active: boolean;
}

function toRecipient(item: DataItem): NotifyRecipient {
  const d = item.data ?? {};
  return { id: item.id ?? str(d._id), email: str(d.title), name: str(d.name), active: d.active !== false };
}

export async function listRecipients(): Promise<NotifyRecipient[]> {
  await ensureChatCollections();
  const res = (await wixDataFetch("items/query", {
    dataCollectionId: NOTIFY_EMAILS,
    query: { sort: [{ fieldName: "_createdDate", order: "ASC" }], paging: { limit: 100 } },
  })) as { dataItems?: DataItem[] };
  return (res.dataItems ?? []).map(toRecipient);
}

export async function addRecipient(email: string, name: string): Promise<NotifyRecipient> {
  const normalized = email.trim().toLowerCase();
  const existing = (await listRecipients()).find((r) => r.email === normalized);
  if (existing) throw new ChatError(`${normalized} đã có trong danh sách.`);
  const res = (await wixDataFetch("items", {
    dataCollectionId: NOTIFY_EMAILS,
    dataItem: { data: { title: normalized, name: name.trim(), active: true } },
  })) as { dataItem?: DataItem };
  if (!res.dataItem) throw new ChatError("Wix không trả về email vừa thêm.");
  return toRecipient(res.dataItem);
}

export async function setRecipientActive(id: string, active: boolean): Promise<void> {
  await ensureChatCollections();
  await wixDataFetch(
    `items/${encodeURIComponent(id)}`,
    { dataCollectionId: NOTIFY_EMAILS, patch: { dataItemId: id, fieldModifications: [{ fieldPath: "active", action: "SET_FIELD", setFieldOptions: { value: active } }] } },
    "PATCH"
  );
}

export async function removeRecipient(id: string): Promise<void> {
  await ensureChatCollections();
  await wixDataFetch(`items/${encodeURIComponent(id)}?dataCollectionId=${NOTIFY_EMAILS}`, undefined, "DELETE");
}

/** Link to one conversation in this app; `appOrigin` like "https://av-catalog.vercel.app". */
export function conversationLink(appOrigin: string, conversationItemId: string): string {
  return `${appOrigin.replace(/\/$/, "")}/admin/chat?c=${encodeURIComponent(conversationItemId)}`;
}

/** E-mails every active address in AvsChatNotifyEmails about a conversation's latest message. */
export async function notifyManagers(conv: ChatConversation, appOrigin: string): Promise<ChatEmailResult> {
  const recipients = (await listRecipients()).filter((r) => r.active).map((r) => r.email);
  return sendChatNotificationEmail(recipients, {
    visitorName: conv.name || "Khách truy cập",
    visitorEmail: conv.email,
    visitorPhone: conv.phone,
    message: conv.lastMessage,
    link: conversationLink(appOrigin, conv.id),
  });
}

// ─── The Wix automation that feeds the webhook ────────────────────────────────

interface WixAutomation {
  id: string;
  revision: string;
  name: string;
  origin?: string;
  settings?: { readonly?: boolean; disableStatusChange?: boolean } & Record<string, unknown>;
  configuration: {
    status: "ACTIVE" | "INACTIVE";
    trigger?: { appId?: string; triggerKey?: string };
    rootActionIds?: string[];
    actions?: Record<string, { id: string; appDefinedInfo?: { appId?: string; actionKey?: string; inputMapping?: Record<string, unknown> } }>;
  } & Record<string, unknown>;
}

const AUTOMATIONS = "automations-service/v2/automations";

async function getAutomation(id: string): Promise<WixAutomation> {
  const res = (await wixApiFetch(`${AUTOMATIONS}/${id}?fields=OVERRIDE_SCHEMA`, "GET")) as { automation?: WixAutomation };
  if (!res.automation) throw new ChatError("Wix không trả về automation.");
  return res.automation;
}

async function queryAutomations(): Promise<WixAutomation[]> {
  const res = (await wixApiFetch(`${AUTOMATIONS}/query`, "POST", { query: { cursorPaging: { limit: 200 } } })) as { automations?: WixAutomation[] };
  return res.automations ?? [];
}

async function findAutomations(): Promise<{ ours: WixAutomation | null; legacy: WixAutomation | null }> {
  const all = await queryAutomations();
  const ours = all.find((a) => a.name === CHAT_AUTOMATION_NAME);
  const legacy = all.find(
    (a) => a.configuration?.trigger?.appId === LEGACY_CHAT_EMAIL_TRIGGER.appId && a.configuration?.trigger?.triggerKey === LEGACY_CHAT_EMAIL_TRIGGER.triggerKey
  );
  return { ours: ours ? await getAutomation(ours.id) : null, legacy: legacy ? await getAutomation(legacy.id) : null };
}

function webhookAction(a: WixAutomation) {
  return Object.values(a.configuration.actions ?? {}).find(
    (x) => x.appDefinedInfo?.appId === WEBHOOK_ACTION.appId && x.appDefinedInfo?.actionKey === WEBHOOK_ACTION.actionKey
  );
}

function webhookSettings(a: WixAutomation): { url: string; token: string } {
  const mapping = webhookAction(a)?.appDefinedInfo?.inputMapping ?? {};
  const params = Array.isArray(mapping.customParams) ? (mapping.customParams as Array<{ key?: string; value?: unknown }>) : [];
  return { url: str(mapping.url), token: str(params.find((p) => p.key === "token")?.value) };
}

export interface ChatConnectionStatus {
  /** This app's automation; null until "Kết nối" is pressed once. */
  automation: { id: string; status: "ACTIVE" | "INACTIVE"; url: string; tokenMatches: boolean } | null;
  /** Wix Chat's built-in "email the owner" automation. */
  legacy: { id: string; status: "ACTIVE" | "INACTIVE" } | null;
}

export async function getConnectionStatus(secret: string | undefined): Promise<ChatConnectionStatus> {
  const { ours, legacy } = await findAutomations();
  return {
    automation: ours
      ? { id: ours.id, status: ours.configuration.status, url: webhookSettings(ours).url, tokenMatches: !!secret && webhookSettings(ours).token === secret }
      : null,
    legacy: legacy ? { id: legacy.id, status: legacy.configuration.status } : null,
  };
}

async function validateAutomation(automation: Record<string, unknown>): Promise<void> {
  const res = (await wixApiFetch(`${AUTOMATIONS}/validate`, "POST", { automation })) as {
    status?: string;
    triggerValidationErrors?: unknown[];
    actionValidationErrors?: unknown[];
    automationValidationErrors?: unknown[];
  };
  if (res.status !== "VALID") {
    const errors = [...(res.triggerValidationErrors ?? []), ...(res.actionValidationErrors ?? []), ...(res.automationValidationErrors ?? [])];
    throw new ChatError(`Wix từ chối cấu hình automation (${res.status}): ${JSON.stringify(errors).slice(0, 500)}`);
  }
}

async function updateAutomation(current: WixAutomation, configuration: WixAutomation["configuration"]): Promise<WixAutomation> {
  const res = (await wixApiFetch(`${AUTOMATIONS}/${current.id}`, "PATCH", {
    automation: { ...current, configuration },
  })) as { automation?: WixAutomation };
  // A preinstalled automation's first update can come back with a new id.
  return getAutomation(res.automation?.id ?? current.id);
}

async function setStatus(a: WixAutomation, status: "ACTIVE" | "INACTIVE"): Promise<WixAutomation> {
  if (a.configuration.status === status) return a;
  if (a.settings?.readonly || a.settings?.disableStatusChange) {
    throw new ChatError(`Automation "${a.name}" bị Wix khoá, không đổi trạng thái được.`);
  }
  const updated = await updateAutomation(a, { ...a.configuration, status });
  if (updated.configuration.status !== status) throw new ChatError(`Wix chưa đổi trạng thái "${a.name}" sang ${status}.`);
  return updated;
}

/**
 * Creates or updates this app's automation so it posts to `url` with `token`.
 * `activate`: also turn it on and turn Wix's own chat e-mail off (managers are
 * notified by this app instead). Validated by Wix before every write and read
 * back after it.
 */
export async function connectChatAutomation(opts: { url: string; token: string; activate: boolean }): Promise<ChatConnectionStatus> {
  if (!/^https:\/\//.test(opts.url)) throw new ChatError("Webhook URL phải là https công khai để Wix gọi được.");
  if (opts.token.length < 24) throw new ChatError("CHAT_WEBHOOK_SECRET quá ngắn (cần ít nhất 24 ký tự).");

  let { ours, legacy } = await findAutomations();
  const status = opts.activate ? "ACTIVE" : ours?.configuration.status ?? "INACTIVE";
  const actionId = (ours && webhookAction(ours)?.id) || randomUUID();
  const configuration = buildChatAutomationConfiguration({ url: opts.url, token: opts.token, actionId, status });

  if (ours) {
    const merged = { ...ours.configuration, ...configuration };
    await validateAutomation({ ...ours, configuration: merged });
    ours = await updateAutomation(ours, merged);
  } else {
    const draft = { name: CHAT_AUTOMATION_NAME, origin: "USER", configuration: { ...configuration, status: "INACTIVE" } };
    await validateAutomation(draft);
    const res = (await wixApiFetch(AUTOMATIONS, "POST", { automation: draft })) as { automation?: { id?: string } };
    if (!res.automation?.id) throw new ChatError("Wix không trả về automation vừa tạo.");
    ours = await getAutomation(res.automation.id);
    if (status === "ACTIVE") {
      await validateAutomation({ ...ours, configuration: { ...ours.configuration, status: "ACTIVE" } });
      ours = await setStatus(ours, "ACTIVE");
    }
  }

  const saved = webhookSettings(ours);
  if (
    ours.configuration.trigger?.triggerKey !== CHAT_TRIGGER.triggerKey ||
    !webhookAction(ours) ||
    saved.url !== opts.url ||
    saved.token !== opts.token ||
    ours.configuration.status !== status
  ) {
    throw new ChatError("Đã gửi cấu hình nhưng Wix lưu khác với yêu cầu. Kiểm tra automation trong Wix.");
  }

  if (opts.activate && legacy) legacy = await setStatus(legacy, "INACTIVE");

  return {
    automation: { id: ours.id, status: ours.configuration.status, url: saved.url, tokenMatches: true },
    legacy: legacy ? { id: legacy.id, status: legacy.configuration.status } : null,
  };
}

/** Turns this app's automation off and Wix Chat's own e-mail back on, so nobody is left without notifications. */
export async function disconnectChatAutomation(): Promise<ChatConnectionStatus> {
  let { ours, legacy } = await findAutomations();
  if (ours) ours = await setStatus(ours, "INACTIVE");
  if (legacy) legacy = await setStatus(legacy, "ACTIVE");
  return {
    automation: ours ? { id: ours.id, status: ours.configuration.status, url: webhookSettings(ours).url, tokenMatches: false } : null,
    legacy: legacy ? { id: legacy.id, status: legacy.configuration.status } : null,
  };
}
