"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Bell, Bot, FileText, Inbox, Loader2, Mail, MessagesSquare, Phone, RefreshCw, Search, Send, Sparkles, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  deleteConversationAction,
  listConversationsAction,
  openConversationAction,
  sendReplyAction,
  setConversationAiAction,
  suggestReplyAction,
} from "@/app/actions/chat";
import type { ChatConversation } from "@/lib/services/wixChat";
import type { ChatMessage, ChatPart } from "@/lib/utils/chatMessages";
import { ChatSettings } from "@/components/chat/ChatSettings";

const LIST_POLL_MS = 20_000;
const THREAD_POLL_MS = 10_000;

const timeFmt = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" });
const dateTimeFmt = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Ho_Chi_Minh",
});

function formatWhen(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toDateString() === new Date().toDateString() ? timeFmt.format(d) : dateTimeFmt.format(d);
}

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "?") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase();
}

/** Wix sequences are int64 strings: a shorter one is smaller. */
function seqBefore(a: string, b: string): boolean {
  return a.length !== b.length ? a.length < b.length : a < b;
}

/** Re-runs `fn` every `ms` while the tab is visible. */
function usePoll(fn: () => void, ms: number) {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  }, [fn]);
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") ref.current();
    }, ms);
    return () => clearInterval(id);
  }, [ms]);
}

interface ChatInboxProps {
  initialConversationId: string | null;
  canReply: boolean;
  isAdmin: boolean;
}

export function ChatInbox({ initialConversationId, canReply, isAdmin }: ChatInboxProps) {
  const [conversations, setConversations] = useState<ChatConversation[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(initialConversationId);

  const loadList = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    const res = await listConversationsAction();
    if (manual) setRefreshing(false);
    if (res.ok) {
      setConversations(res.data);
      setListError(null);
    } else {
      setListError(res.error);
    }
  }, []);

  useEffect(() => {
    // Initial load; state is set after the awaited server action.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadList();
  }, [loadList]);
  usePoll(() => void loadList(), LIST_POLL_MS);

  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("c", id);
    else url.searchParams.delete("c");
    window.history.replaceState(null, "", url);
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!conversations || !q) return conversations ?? [];
    return conversations.filter((c) => [c.name, c.email, c.phone, c.lastMessage].some((v) => v.toLowerCase().includes(q)));
  }, [conversations, search]);

  const unreadCount = conversations?.filter((c) => c.unread).length ?? 0;

  /** Keeps the list in step after reading or replying, without waiting for the next poll. */
  const patchListItem = useCallback((conv: Partial<ChatConversation> & { id: string }) => {
    setConversations((list) => list?.map((c) => (c.id === conv.id ? { ...c, ...conv } : c)) ?? list);
  }, []);

  const removeListItem = useCallback(
    (id: string) => {
      setConversations((list) => list?.filter((c) => c.id !== id) ?? list);
      select(null);
    },
    [select]
  );

  const inbox = (
    <div className="grid h-[calc(100dvh-15rem)] min-h-[520px] grid-cols-1 overflow-hidden rounded-xl border bg-card shadow-sm md:grid-cols-[minmax(260px,340px)_1fr]">
      <section aria-label="Danh sách hội thoại" className={cn("min-h-0 flex-col border-r", selectedId ? "hidden md:flex" : "flex")}>
        <div className="flex items-center gap-2 border-b p-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên, email, nội dung…"
              aria-label="Tìm hội thoại"
              className="pl-8"
            />
          </div>
          <Button variant="ghost" size="icon" onClick={() => void loadList(true)} aria-label="Tải lại" disabled={refreshing}>
            <RefreshCw className={cn("size-4", refreshing && "animate-spin")} aria-hidden="true" />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {conversations === null && !listError && (
            <div className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Đang tải…
            </div>
          )}
          {listError && <p className="m-3 rounded-md bg-destructive/10 p-3 text-sm text-destructive">{listError}</p>}
          {conversations !== null && filtered.length === 0 && (
            <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
              <Inbox className="size-8 opacity-50" aria-hidden="true" />
              {search ? "Không có hội thoại khớp." : "Chưa có tin nhắn nào. Tin mới sẽ hiện ở đây sau khi kết nối Wix."}
            </div>
          )}
          <ul>
            {filtered.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => select(c.id)}
                  aria-current={c.id === selectedId ? "true" : undefined}
                  className={cn(
                    "flex w-full cursor-pointer items-start gap-3 border-b px-3 py-3 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none",
                    c.id === selectedId && "bg-primary/5 hover:bg-primary/10"
                  )}
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                    {initialsOf(c.name || "?")}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={cn("truncate text-sm", c.unread ? "font-semibold text-foreground" : "font-medium")}>
                        {c.name || "Khách truy cập"}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">{formatWhen(c.lastMessageAt)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      <span className={cn("line-clamp-1 flex-1 text-xs", c.unread ? "text-foreground" : "text-muted-foreground")}>
                        {c.lastDirection === "out" && <span className="text-muted-foreground">Bạn: </span>}
                        {c.lastMessage}
                      </span>
                      {c.unread && <span className="size-2 shrink-0 rounded-full bg-primary" aria-label="Chưa đọc" />}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-label="Nội dung hội thoại" className={cn("min-h-0 flex-col", selectedId ? "flex" : "hidden md:flex")}>
        {selectedId ? (
          <Thread
            key={selectedId}
            id={selectedId}
            canReply={canReply}
            onBack={() => select(null)}
            onChange={patchListItem}
            onDeleted={removeListItem}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-sm text-muted-foreground">
            <MessagesSquare className="size-10 opacity-40" aria-hidden="true" />
            Chọn một hội thoại để xem và trả lời.
          </div>
        )}
      </section>
    </div>
  );

  if (!isAdmin) return inbox;

  return (
    <Tabs defaultValue="inbox" className="gap-4">
      <TabsList>
        <TabsTrigger value="inbox" className="cursor-pointer">
          <MessagesSquare className="size-4" aria-hidden="true" />
          Hội thoại
          {unreadCount > 0 && (
            <span className="ml-1 rounded-full bg-primary px-1.5 text-[11px] leading-4 font-semibold text-primary-foreground">{unreadCount}</span>
          )}
        </TabsTrigger>
        <TabsTrigger value="settings" className="cursor-pointer">
          <Bell className="size-4" aria-hidden="true" />
          Thông báo &amp; kết nối
        </TabsTrigger>
      </TabsList>
      <TabsContent value="inbox">{inbox}</TabsContent>
      <TabsContent value="settings">
        <ChatSettings />
      </TabsContent>
    </Tabs>
  );
}

// ─── One conversation ─────────────────────────────────────────────────────────

function Thread({
  id,
  canReply,
  onBack,
  onChange,
  onDeleted,
}: {
  id: string;
  canReply: boolean;
  onBack: () => void;
  onChange: (conv: Partial<ChatConversation> & { id: string }) => void;
  onDeleted: (id: string) => void;
}) {
  const [conversation, setConversation] = useState<ChatConversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [togglingAi, setTogglingAi] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const lastSeenRef = useRef<string | null>(null);

  /** Loads the newest page and keeps any older pages already shown. */
  const refresh = useCallback(async () => {
    const res = await openConversationAction(id);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError(null);
    setConversation(res.data.conversation);
    // The server refreshed the last message from Wix: show it in the list too.
    const { lastMessage, lastMessageAt, lastDirection } = res.data.conversation;
    onChange({ id, unread: false, lastMessage, lastMessageAt, lastDirection });
    const page = res.data.page.messages;
    setMessages((prev) => {
      const first = page[0]?.sequence;
      const older = first ? prev.filter((m) => seqBefore(m.sequence, first)) : [];
      return [...older, ...page];
    });
    setOlderCursor((cur) => cur ?? res.data.page.olderCursor);
  }, [id, onChange]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);
  usePoll(() => void refresh(), THREAD_POLL_MS);

  // Scroll to the newest message when one arrives.
  const newest = messages[messages.length - 1]?.id ?? null;
  useEffect(() => {
    if (newest && newest !== lastSeenRef.current) {
      bottomRef.current?.scrollIntoView({ block: "end" });
      lastSeenRef.current = newest;
    }
  }, [newest]);

  async function loadOlder() {
    if (!olderCursor) return;
    setLoadingOlder(true);
    const res = await openConversationAction(id, olderCursor);
    setLoadingOlder(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setMessages((prev) => {
      const ids = new Set(prev.map((m) => m.id));
      return [...res.data.page.messages.filter((m) => !ids.has(m.id)), ...prev];
    });
    setOlderCursor(res.data.page.olderCursor);
  }

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    const res = await sendReplyAction(id, text);
    setSending(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setDraft("");
    setMessages((prev) => [...prev, res.data]);
    // A staff reply takes the conversation over: the server turned the AI off for it.
    setConversation((c) => (c ? { ...c, aiPaused: true } : c));
    onChange({
      id,
      lastMessage: res.data.preview || text,
      lastDirection: "out",
      lastMessageAt: res.data.createdDate ?? new Date().toISOString(),
      unread: false,
      aiPaused: true,
    });
  }

  async function suggest() {
    setSuggesting(true);
    const res = await suggestReplyAction(id);
    setSuggesting(false);
    if (!res.ok) {
      toast.error(res.error, { duration: 10000 });
      return;
    }
    setDraft(res.data.message);
    if (res.data.action === "handoff") toast.warning(`AI đề nghị nhân viên tự trả lời: ${res.data.reason}`, { duration: 10000 });
    else toast.success("AI đã soạn nháp. Kiểm tra lại trước khi gửi.");
  }

  async function remove() {
    setDeleting(true);
    const res = await deleteConversationAction(id);
    setDeleting(false);
    setConfirmDelete(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success("Đã xoá hội thoại khỏi danh sách.");
    onDeleted(id);
  }

  async function toggleAi(enabled: boolean) {
    setTogglingAi(true);
    const res = await setConversationAiAction(id, !enabled);
    setTogglingAi(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setConversation((c) => (c ? { ...c, aiPaused: !enabled } : c));
    onChange({ id, aiPaused: !enabled });
  }

  return (
    <>
      <header className="flex items-center gap-3 border-b px-4 py-3">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={onBack} aria-label="Quay lại danh sách">
          <ArrowLeft className="size-4" aria-hidden="true" />
        </Button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold">{conversation?.name || (error ? "Hội thoại" : "Đang tải…")}</h2>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {conversation?.email && (
              <a href={`mailto:${conversation.email}`} className="inline-flex items-center gap-1 hover:text-foreground hover:underline">
                <Mail className="size-3.5" aria-hidden="true" />
                {conversation.email}
              </a>
            )}
            {conversation?.phone && (
              <a href={`tel:${conversation.phone}`} className="inline-flex items-center gap-1 hover:text-foreground hover:underline">
                <Phone className="size-3.5" aria-hidden="true" />
                {conversation.phone}
              </a>
            )}
            {conversation && !conversation.email && !conversation.phone && <span>Khách chưa để lại thông tin liên hệ</span>}
          </div>
        </div>
        {canReply && conversation && (
          <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs text-muted-foreground" title="AI tự trả lời khách trong hội thoại này">
            <Bot className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">AI tự trả lời</span>
            <Switch checked={!conversation.aiPaused} onCheckedChange={(v) => void toggleAi(v)} disabled={togglingAi} aria-label="AI tự trả lời hội thoại này" />
          </label>
        )}
        {canReply && conversation && (
          <Button variant="ghost" size="icon" onClick={() => setConfirmDelete(true)} disabled={deleting} aria-label="Xoá hội thoại" title="Xoá hội thoại">
            <Trash2 className="size-4 text-destructive" aria-hidden="true" />
          </Button>
        )}
      </header>

      <AlertDialog open={confirmDelete} onOpenChange={(open) => !deleting && setConfirmDelete(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Xoá hội thoại với {conversation?.name || "khách"}?</AlertDialogTitle>
            <AlertDialogDescription>
              Hội thoại sẽ biến mất khỏi danh sách này. Wix không cho xoá qua API nên tin nhắn vẫn còn trong Wix Inbox. Nếu khách nhắn lại, hội thoại
              sẽ hiện lại để không bỏ sót tin mới.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Huỷ</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void remove();
              }}
              disabled={deleting}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {deleting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              Xoá
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-muted/30 px-4 py-4" aria-live="polite">
        {error && <p className="mb-3 rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
        {olderCursor && (
          <div className="mb-3 flex justify-center">
            <Button variant="outline" size="sm" onClick={() => void loadOlder()} disabled={loadingOlder}>
              {loadingOlder && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              Tải tin cũ hơn
            </Button>
          </div>
        )}
        {!error && conversation && messages.length === 0 && (
          <p className="py-8 text-center text-sm text-muted-foreground">Hội thoại chưa có tin nhắn.</p>
        )}
        <ol className="space-y-2">
          {messages.map((m) => (
            <MessageBubble key={m.id || m.sequence} message={m} />
          ))}
        </ol>
        <div ref={bottomRef} />
      </div>

      <form onSubmit={send} className="border-t bg-card p-3">
        {canReply ? (
          <div className="flex items-end gap-2">
            <label htmlFor="chat-reply" className="sr-only">
              Nội dung trả lời
            </label>
            <textarea
              id="chat-reply"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
              rows={2}
              maxLength={4000}
              placeholder="Nhập trả lời… (Enter để gửi, Shift+Enter xuống dòng)"
              disabled={!conversation || sending}
              className="max-h-40 min-h-11 flex-1 resize-y rounded-md border bg-background px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => void suggest()}
              disabled={!conversation || suggesting || sending}
              className="h-11"
              title="AI soạn câu trả lời từ dữ liệu sản phẩm; bạn sửa rồi bấm Gửi"
            >
              {suggesting ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Sparkles className="size-4" aria-hidden="true" />}
              <span className="hidden sm:inline">AI gợi ý</span>
            </Button>
            <Button type="submit" disabled={!draft.trim() || !conversation || sending} className="h-11">
              {sending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Send className="size-4" aria-hidden="true" />}
              Gửi
            </Button>
          </div>
        ) : (
          <p className="text-center text-sm text-muted-foreground">Tài khoản của bạn chỉ được xem, không trả lời được.</p>
        )}
      </form>
    </>
  );
}

function MessageBubble({ message }: { message: ChatMessage }) {
  const out = message.direction === "out";
  const filled = out && !message.internal;
  return (
    <li className={cn("flex", out ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[80%] space-y-1.5 rounded-2xl px-3.5 py-2 text-sm shadow-xs",
          message.internal
            ? "border border-dashed border-amber-400/70 bg-amber-50 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
            : out
              ? "rounded-br-sm bg-primary text-primary-foreground"
              : "rounded-bl-sm border bg-card text-card-foreground"
        )}
      >
        {message.internal && <div className="text-[11px] font-medium opacity-80">Chỉ người quản lý thấy</div>}
        {message.parts.map((p, i) => (
          <Part key={i} part={p} filled={filled} />
        ))}
        <div className={cn("text-[11px]", filled ? "text-primary-foreground/70" : "text-muted-foreground")}>{formatWhen(message.createdDate)}</div>
      </div>
    </li>
  );
}

function Part({ part, filled }: { part: ChatPart; filled: boolean }) {
  switch (part.kind) {
    case "text":
      return <p className="break-words whitespace-pre-wrap">{part.text}</p>;
    case "image":
      return (
        <a href={part.url} target="_blank" rel="noopener noreferrer" className="block">
          {/* eslint-disable-next-line @next/next/no-img-element -- short-lived Wix media URL */}
          <img src={part.url} alt={part.filename ?? "Ảnh khách gửi"} className="max-h-64 rounded-lg" />
        </a>
      );
    case "file":
      return (
        <a
          href={part.url}
          target="_blank"
          rel="noopener noreferrer"
          className={cn("inline-flex items-center gap-1.5 underline underline-offset-2", filled ? "text-primary-foreground" : "text-primary")}
        >
          <FileText className="size-4" aria-hidden="true" />
          {part.filename ?? "Tệp đính kèm"}
        </a>
      );
    case "form":
      return (
        <div>
          <div className="font-medium">{part.title}</div>
          <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
            {part.fields.map((f, i) => (
              <React.Fragment key={i}>
                <dt className="opacity-70">{f.name}</dt>
                <dd className="break-words">{f.value}</dd>
              </React.Fragment>
            ))}
          </dl>
        </div>
      );
  }
}
