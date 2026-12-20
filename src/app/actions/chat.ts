"use server";

/**
 * Server actions of the website chat page (src/app/admin/chat).
 *
 * Roles: viewer reads conversations; editor replies (and opening a
 * conversation marks it read); admin manages the notification e-mails and the
 * Wix automation that feeds the inbox.
 */

import { headers } from "next/headers";
import { z } from "zod";
import { AuthError, hasRole, requireUser } from "@/lib/auth/guard";
import { isValidEmail } from "@/lib/utils/chatMessages";
import { sendChatNotificationEmail } from "@/lib/services/emailService";
import {
  addRecipient,
  ChatError,
  connectChatAutomation,
  deleteConversation,
  disconnectChatAutomation,
  getConnectionStatus,
  getChatSettings,
  getConversation,
  importContactConversations,
  recentMessages,
  setAiAutoReply,
  setConversationAiPaused,
  listConversations,
  listMessages,
  listRecipients,
  markConversationRead,
  refreshConversation,
  removeRecipient,
  sendReply,
  setRecipientActive,
  syncConversations,
  type ChatConnectionStatus,
  type ChatConversation,
  type ImportResult,
  type MessagePage,
  type NotifyRecipient,
} from "@/lib/services/wixChat";
import type { ChatMessage } from "@/lib/utils/chatMessages";
import { toTurns } from "@/lib/utils/chatAdvisor";
import type { ProductDoc } from "@/lib/utils/productSearch";
import {
  adviseOnChat,
  AdvisorError,
  getChatAdvisorModel,
  getChatAdvisorProvider,
  isChatAdvisorConfigured,
  type AdvisorResult,
} from "@/lib/services/chatAdvisor";

export type ChatResult<T> = { ok: true; data: T } | { ok: false; error: string };

function fail(err: unknown): { ok: false; error: string } {
  if (err instanceof AuthError || err instanceof ChatError || err instanceof AdvisorError) return { ok: false, error: err.message };
  if (err instanceof z.ZodError) return { ok: false, error: err.issues[0]?.message ?? "Dữ liệu không hợp lệ." };
  console.error("[chat action]", err);
  return { ok: false, error: `Lỗi khi gọi Wix: ${(err as Error).message ?? String(err)}`.slice(0, 500) };
}

const itemId = z.string().min(1).max(100);

export async function listConversationsAction(): Promise<ChatResult<ChatConversation[]>> {
  try {
    await requireUser("viewer");
    // Pick up replies typed in Wix Inbox; the list is still served when Wix is unreachable.
    await syncConversations().catch((err) => console.error("[chat] sync failed:", (err as Error).message));
    return { ok: true, data: await listConversations() };
  } catch (err) {
    return fail(err);
  }
}

export async function openConversationAction(
  id: string,
  cursor?: string
): Promise<ChatResult<{ conversation: ChatConversation; page: MessagePage }>> {
  try {
    const user = await requireUser("viewer");
    const stored = await getConversation(itemId.parse(id));
    if (!stored) throw new ChatError("Không tìm thấy hội thoại.");
    const page = await listMessages(stored.conversationId, cursor ? z.string().max(2000).parse(cursor) : undefined);
    // The newest page is at hand: keep the list's last message in step with Wix.
    const conversation = cursor
      ? stored
      : await refreshConversation(stored, page.messages).catch((err) => {
          console.error("[chat] refresh failed:", (err as Error).message);
          return stored;
        });
    if (!cursor && conversation.unread && hasRole(user, "editor")) {
      await markConversationRead(conversation.id);
      conversation.unread = false;
    }
    return { ok: true, data: { conversation, page } };
  } catch (err) {
    return fail(err);
  }
}

const replyInput = z.object({ id: itemId, text: z.string().trim().min(1, "Nhập nội dung trả lời.").max(4000, "Tối đa 4000 ký tự.") });

export async function sendReplyAction(id: string, text: string): Promise<ChatResult<ChatMessage>> {
  try {
    await requireUser("editor");
    const input = replyInput.parse({ id, text });
    const conversation = await getConversation(input.id);
    if (!conversation) throw new ChatError("Không tìm thấy hội thoại.");
    return { ok: true, data: await sendReply(conversation, input.text) };
  } catch (err) {
    return fail(err);
  }
}

// ─── AI advisor ───────────────────────────────────────────────────────────────

export interface AdvisorView {
  action: AdvisorResult["action"];
  message: string;
  reason: string;
  products: Array<Pick<ProductDoc, "id" | "code" | "title" | "url">>;
  candidates: AdvisorResult["candidates"];
}

function advisorView(r: AdvisorResult): AdvisorView {
  return {
    action: r.action,
    message: r.message,
    reason: r.reason,
    products: r.products.map(({ id, code, title, url }) => ({ id, code, title, url })),
    candidates: r.candidates,
  };
}

export interface AiSettingsView {
  aiAutoReply: boolean;
  configured: boolean;
  provider: string | null;
  model: string;
}

export async function getAiSettingsAction(): Promise<ChatResult<AiSettingsView>> {
  try {
    await requireUser("admin");
    const settings = await getChatSettings();
    return { ok: true, data: { ...settings, configured: isChatAdvisorConfigured(), provider: getChatAdvisorProvider(), model: getChatAdvisorModel() } };
  } catch (err) {
    return fail(err);
  }
}

export async function setAiAutoReplyAction(enabled: boolean): Promise<ChatResult<boolean>> {
  try {
    await requireUser("admin");
    return { ok: true, data: (await setAiAutoReply(z.boolean().parse(enabled))).aiAutoReply };
  } catch (err) {
    return fail(err);
  }
}

/** Runs the advisor on a sample question; nothing is sent to any customer. */
export async function testAdvisorAction(question: string): Promise<ChatResult<AdvisorView>> {
  try {
    await requireUser("editor");
    const text = z.string().trim().min(1, "Nhập câu hỏi để thử.").max(2000, "Tối đa 2000 ký tự.").parse(question);
    return { ok: true, data: advisorView(await adviseOnChat([{ from: "customer", text }])) };
  } catch (err) {
    return fail(err);
  }
}

/** The advisor's answer to a conversation, as a draft for staff; nothing is sent. */
export async function suggestReplyAction(id: string): Promise<ChatResult<AdvisorView>> {
  try {
    await requireUser("editor");
    const conversation = await getConversation(itemId.parse(id));
    if (!conversation) throw new ChatError("Không tìm thấy hội thoại.");
    return { ok: true, data: advisorView(await adviseOnChat(toTurns(await recentMessages(conversation)))) };
  } catch (err) {
    return fail(err);
  }
}

/** Removes a conversation from the list (it stays in Wix Inbox, see deleteConversation). */
export async function deleteConversationAction(id: string): Promise<ChatResult<true>> {
  try {
    await requireUser("editor");
    await deleteConversation(itemId.parse(id));
    return { ok: true, data: true };
  } catch (err) {
    return fail(err);
  }
}

export async function setConversationAiAction(id: string, paused: boolean): Promise<ChatResult<boolean>> {
  try {
    await requireUser("editor");
    await setConversationAiPaused(itemId.parse(id), z.boolean().parse(paused));
    return { ok: true, data: paused };
  } catch (err) {
    return fail(err);
  }
}

// ─── Notification e-mails ─────────────────────────────────────────────────────

export async function listRecipientsAction(): Promise<ChatResult<NotifyRecipient[]>> {
  try {
    await requireUser("admin");
    return { ok: true, data: await listRecipients() };
  } catch (err) {
    return fail(err);
  }
}

export async function addRecipientAction(email: string, name: string): Promise<ChatResult<NotifyRecipient>> {
  try {
    await requireUser("admin");
    const cleanEmail = z.string().trim().max(254).parse(email);
    if (!isValidEmail(cleanEmail)) throw new ChatError("Email không hợp lệ.");
    return { ok: true, data: await addRecipient(cleanEmail, z.string().trim().max(100).parse(name)) };
  } catch (err) {
    return fail(err);
  }
}

export async function setRecipientActiveAction(id: string, active: boolean): Promise<ChatResult<null>> {
  try {
    await requireUser("admin");
    await setRecipientActive(itemId.parse(id), z.boolean().parse(active));
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

export async function removeRecipientAction(id: string): Promise<ChatResult<null>> {
  try {
    await requireUser("admin");
    await removeRecipient(itemId.parse(id));
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

/** Origin of the request ("https://av-catalog.vercel.app"), as the browser reached this app. */
async function requestOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function sendTestEmailAction(): Promise<ChatResult<string>> {
  try {
    await requireUser("admin");
    const recipients = (await listRecipients()).filter((r) => r.active).map((r) => r.email);
    const res = await sendChatNotificationEmail(recipients, {
      visitorName: "Thử nghiệm",
      visitorEmail: "",
      visitorPhone: "",
      message: "Đây là email thử từ trang Tin nhắn website của AVS-TEK Content Manager.",
      link: `${await requestOrigin()}/admin/chat`,
    });
    if (!res.sent) throw new ChatError(res.reason);
    return { ok: true, data: `Đã gửi tới ${recipients.length} email.` };
  } catch (err) {
    return fail(err);
  }
}

// ─── Wix automation ───────────────────────────────────────────────────────────

/** Where Wix posts new messages: CHAT_WEBHOOK_URL, else this app's own public address. */
async function webhookUrl(): Promise<string> {
  const configured = process.env.CHAT_WEBHOOK_URL?.trim();
  if (configured) return configured;
  const origin = await requestOrigin();
  if (!origin.startsWith("https://") || /\/\/(localhost|127\.|192\.168\.|10\.)/.test(origin)) {
    throw new ChatError(
      "App đang chạy ở địa chỉ nội bộ nên Wix không gọi được. Bấm nút này trên bản đã deploy (https://av-catalog.vercel.app) hoặc đặt CHAT_WEBHOOK_URL."
    );
  }
  return `${origin}/api/webhooks/wix-chat`;
}

export interface ConnectionView extends ChatConnectionStatus {
  /** CHAT_WEBHOOK_SECRET is set on this server. */
  secretConfigured: boolean;
  smtpConfigured: boolean;
}

function view(status: ChatConnectionStatus): ConnectionView {
  return {
    ...status,
    secretConfigured: !!process.env.CHAT_WEBHOOK_SECRET,
    smtpConfigured: !!(process.env.SMTP_HOST && process.env.SMTP_PORT && process.env.SMTP_USER && process.env.SMTP_PASS),
  };
}

/** Brings the contacts' earlier Wix chat conversations into the list. */
export async function importHistoryAction(): Promise<ChatResult<ImportResult>> {
  try {
    await requireUser("admin");
    return { ok: true, data: await importContactConversations() };
  } catch (err) {
    return fail(err);
  }
}

export async function getConnectionAction(): Promise<ChatResult<ConnectionView>> {
  try {
    await requireUser("admin");
    return { ok: true, data: view(await getConnectionStatus(process.env.CHAT_WEBHOOK_SECRET)) };
  } catch (err) {
    return fail(err);
  }
}

/** Points the Wix automation at this app (with the current secret) and turns it on; Wix Chat's own e-mail goes off. */
export async function connectAction(): Promise<ChatResult<ConnectionView>> {
  try {
    await requireUser("admin");
    const token = process.env.CHAT_WEBHOOK_SECRET;
    if (!token) throw new ChatError("Chưa đặt CHAT_WEBHOOK_SECRET trên server.");
    return { ok: true, data: view(await connectChatAutomation({ url: await webhookUrl(), token, activate: true })) };
  } catch (err) {
    return fail(err);
  }
}

/** Turns the automation off and Wix Chat's own e-mail back on. */
export async function disconnectAction(): Promise<ChatResult<ConnectionView>> {
  try {
    await requireUser("admin");
    return { ok: true, data: view(await disconnectChatAutomation()) };
  } catch (err) {
    return fail(err);
  }
}
