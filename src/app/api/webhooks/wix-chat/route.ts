/**
 * POST /api/webhooks/wix-chat — called by the Wix automation
 * "AVS Content Manager: chuyển tin nhắn chat" (src/lib/services/wixChat.ts)
 * every time a visitor writes in the website chat.
 *
 * Machine-to-machine: no user session. The Wix "Send HTTP request" action
 * cannot set headers, so the shared secret (CHAT_WEBHOOK_SECRET) travels in
 * the JSON body as `data.token`. src/proxy.ts lets this one path through.
 */
import { timingSafeEqual } from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { parseChatWebhook } from "@/lib/utils/chatMessages";
import { autoReply, notifyManagers, recordIncomingMessage } from "@/lib/services/wixChat";

export const dynamic = "force-dynamic";
// Room for the e-mail, the 8 s typing pause, loading the catalog and two AI calls.
export const maxDuration = 120;

const NO_STORE = { "Cache-Control": "no-store" };

function tokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Origin for links in the e-mail: the configured public URL, else the one Wix called. */
function appOrigin(req: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL ?? "";
  return configured.startsWith("https://") ? configured : req.nextUrl.origin;
}

export async function POST(req: NextRequest) {
  const secret = process.env.CHAT_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CHAT_WEBHOOK_SECRET is not configured" }, { status: 503, headers: NO_STORE });
  }

  const event = parseChatWebhook(await req.json().catch(() => null));
  if (!event || !tokenMatches(event.token, secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!event.contactId && !event.visitorId) {
    return NextResponse.json({ error: "contactId or visitorId is required" }, { status: 400, headers: NO_STORE });
  }

  try {
    const { conversation, notify } = await recordIncomingMessage(event);
    const origin = appOrigin(req);
    // Wix waits for the answer; the e-mail and the AI's reply go out after it.
    after(async () => {
      if (notify) {
        const res = await notifyManagers(conversation, origin).catch((err) => ({ sent: false, reason: (err as Error).message }));
        if (!res.sent) console.warn("[wix-chat webhook] no e-mail sent:", res.reason);
      }
      try {
        const outcome = await autoReply(conversation.id, conversation.lastMessageAt ?? new Date().toISOString());
        console.info(`[wix-chat webhook] AI ${outcome.sent ? `sent ${outcome.action}` : "silent"}: ${outcome.reason}`);
      } catch (err) {
        console.error("[wix-chat webhook] AI reply failed:", (err as Error).message);
      }
    });
    return NextResponse.json({ ok: true, conversation: conversation.id, notify }, { headers: NO_STORE });
  } catch (err) {
    console.error("[wix-chat webhook] failed:", (err as Error).message);
    return NextResponse.json({ error: "Could not record the message" }, { status: 502, headers: NO_STORE });
  }
}
