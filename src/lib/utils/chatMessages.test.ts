import { describe, expect, it } from "vitest";
import {
  buildChatAutomationConfiguration,
  buildReplyBody,
  escapeHtml,
  isValidEmail,
  newerLastMessage,
  normalizeMessage,
  parseChatWebhook,
  sortMessages,
} from "./chatMessages";

const CONTACT = "b9515494-04d2-4d53-a44c-4e0c54894daf";
const VISITOR = "3e884e7f-da65-53dc-ab09-3655e283dd40";

describe("normalizeMessage", () => {
  it("reads text, image and file items of a basic message", () => {
    const m = normalizeMessage({
      id: "1",
      direction: "PARTICIPANT_TO_BUSINESS",
      visibility: "BUSINESS_AND_PARTICIPANT",
      sequence: "100",
      createdDate: "2026-12-20T03:00:00Z",
      content: {
        basic: {
          items: [{ text: "Xin chào" }, { image: { url: "https://x/img.jpg", filename: "a.jpg" } }, { file: { url: "https://x/f.pdf", filename: "f.pdf" } }],
        },
      },
    });
    expect(m.direction).toBe("in");
    expect(m.internal).toBe(false);
    expect(m.parts).toEqual([
      { kind: "text", text: "Xin chào" },
      { kind: "image", url: "https://x/img.jpg", filename: "a.jpg" },
      { kind: "file", url: "https://x/f.pdf", filename: "f.pdf" },
    ]);
    expect(m.preview).toBe("Xin chào");
  });

  it("marks business replies as out and business-only records as internal", () => {
    expect(normalizeMessage({ direction: "BUSINESS_TO_PARTICIPANT", content: { basic: { items: [{ text: "ok" }] } } }).direction).toBe("out");
    const form = normalizeMessage({
      direction: "PARTICIPANT_TO_BUSINESS",
      visibility: "BUSINESS",
      content: { form: { title: "Liên hệ", fields: [{ name: "Email", value: "a@b.vn" }] } },
    });
    expect(form.internal).toBe(true);
    expect(form.parts).toEqual([{ kind: "form", title: "Liên hệ", fields: [{ name: "Email", value: "a@b.vn" }] }]);
    expect(form.preview).toBe("[Liên hệ]");
  });

  it("falls back to the preview text for unknown content", () => {
    const m = normalizeMessage({ content: { previewText: "  Khách   đã   gửi\n biểu mẫu " } });
    expect(m.parts).toEqual([{ kind: "text", text: "  Khách   đã   gửi\n biểu mẫu " }]);
    expect(m.preview).toBe("Khách đã gửi biểu mẫu");
  });

  it("flattens template messages with their buttons", () => {
    const m = normalizeMessage({
      content: { template: { title: "Ưu đãi", textLines: ["Giảm 10%"], buttons: [{ label: "Xem", launchUrl: "https://avs-tek.vn" }] } },
    });
    expect(m.parts).toEqual([{ kind: "text", text: "Ưu đãi\nGiảm 10%\n[Xem (https://avs-tek.vn)]" }]);
  });
});

describe("sortMessages", () => {
  it("orders int64 sequences numerically, oldest first", () => {
    const mk = (sequence: string) => normalizeMessage({ id: sequence, sequence, content: { basic: { items: [{ text: sequence }] } } });
    expect(sortMessages([mk("1000"), mk("999"), mk("1640771667091213"), mk("1001")]).map((m) => m.sequence)).toEqual([
      "999",
      "1000",
      "1001",
      "1640771667091213",
    ]);
  });
});

describe("parseChatWebhook", () => {
  it("reads the body nested under data, as the Wix action sends it", () => {
    expect(parseChatWebhook({ data: { token: "t", summary: "Hỏi giá", contactId: CONTACT.toUpperCase(), visitorId: "" } })).toEqual({
      token: "t",
      summary: "Hỏi giá",
      contactId: CONTACT,
      visitorId: null,
    });
  });

  it("accepts top-level fields and drops ids that are not uuids", () => {
    expect(parseChatWebhook({ token: "t", visitorId: VISITOR, contactId: '{{var("contactId")}}' })).toEqual({
      token: "t",
      summary: "",
      contactId: null,
      visitorId: VISITOR,
    });
  });

  it("rejects bodies that are not objects", () => {
    expect(parseChatWebhook(null)).toBeNull();
    expect(parseChatWebhook("x")).toBeNull();
    expect(parseChatWebhook([1])).toBeNull();
  });
});

describe("buildReplyBody", () => {
  it("sends a visible chat message from the business", () => {
    const body = buildReplyBody("conv-1", "Chào anh,\ncảm ơn anh đã liên hệ.");
    expect(body.conversationId).toBe("conv-1");
    expect(body.message.direction).toBe("BUSINESS_TO_PARTICIPANT");
    expect(body.message.visibility).toBe("BUSINESS_AND_PARTICIPANT");
    expect(body.message.targetChannels).toEqual(["CHAT"]);
    expect(body.message.content.basic.items).toEqual([{ text: "Chào anh,\ncảm ơn anh đã liên hệ." }]);
    expect(body.message.content.previewText).toBe("Chào anh, cảm ơn anh đã liên hệ.");
  });
});

describe("buildChatAutomationConfiguration", () => {
  it("maps the trigger fields into the request body next to the token", () => {
    const c = buildChatAutomationConfiguration({ url: "https://app/api/webhooks/wix-chat", token: "secret", actionId: "a1", status: "INACTIVE" });
    expect(c.rootActionIds).toEqual(["a1"]);
    expect(c.trigger.triggerKey).toBe("wix_chat-message_receive_from_uou");
    const mapping = c.actions.a1.appDefinedInfo.inputMapping;
    expect(mapping.url).toBe("https://app/api/webhooks/wix-chat");
    expect(mapping.customParams).toEqual([
      { key: "token", value: "secret" },
      { key: "summary", value: '{{var("summary")}}' },
      { key: "contactId", value: '{{var("contactId")}}' },
      { key: "visitorId", value: '{{var("visitorId")}}' },
    ]);
  });
});

describe("escapeHtml / isValidEmail", () => {
  it("escapes markup from visitor text", () => {
    expect(escapeHtml(`<img src=x onerror="a('b')">&`)).toBe("&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;");
  });

  it("accepts normal addresses only", () => {
    expect(isValidEmail("sales@avs-tek.vn")).toBe(true);
    expect(isValidEmail("a b@x.vn")).toBe(false);
    expect(isValidEmail("x@y")).toBe(false);
    expect(isValidEmail("<a@b.vn>")).toBe(false);
  });
});

describe("newerLastMessage", () => {
  const msg = (seq: string, createdDate: string, direction: "in" | "out", internal = false, preview = `m${seq}`) => ({
    id: seq,
    sequence: seq,
    createdDate,
    direction,
    internal,
    preview,
    parts: [],
  });

  it("returns the newest visible message when the list has not seen it", () => {
    const r = newerLastMessage("2026-12-20T03:00:00.000Z", [
      msg("100", "2026-12-20T02:59:00.000Z", "in"),
      msg("101", "2026-12-20T03:05:00.000Z", "out", false, "Chào anh"),
    ]);
    expect(r).toEqual({ lastMessage: "Chào anh", lastMessageAt: "2026-12-20T03:05:00.000Z", lastDirection: "out" });
  });

  it("is null when the stored time is at or after the newest message", () => {
    expect(newerLastMessage("2026-12-20T03:05:00.000Z", [msg("101", "2026-12-20T03:05:00.000Z", "out")])).toBeNull();
    expect(newerLastMessage("2026-12-20T03:06:00.000Z", [msg("101", "2026-12-20T03:05:00.000Z", "in")])).toBeNull();
  });

  it("skips internal notes and orders by sequence, not array order", () => {
    const r = newerLastMessage(null, [
      msg("103", "2026-12-20T04:00:00.000Z", "out", true, "note"),
      msg("99", "2026-12-20T01:00:00.000Z", "in"),
      msg("102", "2026-12-20T03:30:00.000Z", "in", false, "hỏi giá"),
    ]);
    expect(r?.lastMessage).toBe("hỏi giá");
    expect(r?.lastDirection).toBe("in");
  });

  it("is null for an empty conversation", () => {
    expect(newerLastMessage(null, [])).toBeNull();
  });
});
