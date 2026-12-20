"use client";

import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, CircleAlert, History, Link2, Loader2, MailPlus, Plug, PlugZap, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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
import { cn } from "@/lib/utils";
import {
  addRecipientAction,
  connectAction,
  disconnectAction,
  getConnectionAction,
  importHistoryAction,
  listRecipientsAction,
  removeRecipientAction,
  sendTestEmailAction,
  setRecipientActiveAction,
  type ConnectionView,
} from "@/app/actions/chat";
import type { ImportResult, NotifyRecipient } from "@/lib/services/wixChat";

function StatusRow({ ok, label, detail }: { ok: boolean; label: string; detail?: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      {ok ? (
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-label="Đạt" />
      ) : (
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-label="Chưa đạt" />
      )}
      <div className="min-w-0 text-sm">
        <div className="font-medium">{label}</div>
        {detail && <div className="text-muted-foreground">{detail}</div>}
      </div>
    </li>
  );
}

export function ChatSettings() {
  const [conn, setConn] = useState<ConnectionView | null>(null);
  const [connError, setConnError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"connect" | "disconnect" | null>(null);
  const [confirm, setConfirm] = useState<"connect" | "disconnect" | null>(null);

  const [recipients, setRecipients] = useState<NotifyRecipient[] | null>(null);
  const [recipientsError, setRecipientsError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState<NotifyRecipient | null>(null);
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<ImportResult | null>(null);

  const load = useCallback(async () => {
    const [c, r] = await Promise.all([getConnectionAction(), listRecipientsAction()]);
    if (c.ok) {
      setConn(c.data);
      setConnError(null);
    } else setConnError(c.error);
    if (r.ok) {
      setRecipients(r.data);
      setRecipientsError(null);
    } else setRecipientsError(r.error);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function runConnection(kind: "connect" | "disconnect") {
    setConfirm(null);
    setBusy(kind);
    const res = kind === "connect" ? await connectAction() : await disconnectAction();
    setBusy(null);
    if (!res.ok) {
      toast.error(res.error, { duration: 12000 });
      return;
    }
    setConn(res.data);
    toast.success(kind === "connect" ? "Đã kết nối: tin nhắn mới sẽ về trang này và gửi mail." : "Đã ngắt kết nối và bật lại mail của Wix.");
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setAdding(true);
    const res = await addRecipientAction(email, name);
    setAdding(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setRecipients((list) => [...(list ?? []), res.data]);
    setEmail("");
    setName("");
  }

  async function toggle(r: NotifyRecipient, active: boolean) {
    setRecipients((list) => list?.map((x) => (x.id === r.id ? { ...x, active } : x)) ?? list);
    const res = await setRecipientActiveAction(r.id, active);
    if (!res.ok) {
      toast.error(res.error);
      setRecipients((list) => list?.map((x) => (x.id === r.id ? { ...x, active: !active } : x)) ?? list);
    }
  }

  async function remove(r: NotifyRecipient) {
    setRemoving(null);
    const res = await removeRecipientAction(r.id);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setRecipients((list) => list?.filter((x) => x.id !== r.id) ?? list);
  }

  async function runImport() {
    setImporting(true);
    const res = await importHistoryAction();
    setImporting(false);
    if (!res.ok) {
      toast.error(res.error, { duration: 10000 });
      return;
    }
    setImported(res.data);
    toast.success(`Đã nhập ${res.data.imported} hội thoại cũ.`);
  }

  async function test() {
    setTesting(true);
    const res = await sendTestEmailAction();
    setTesting(false);
    if (res.ok) toast.success(res.data);
    else toast.error(res.error, { duration: 10000 });
  }

  const automation = conn?.automation;
  const connected = automation?.status === "ACTIVE" && automation.tokenMatches;
  const activeCount = recipients?.filter((r) => r.active).length ?? 0;

  return (
    <div className="grid items-start gap-6 xl:grid-cols-2">
      <section className="rounded-xl border bg-card p-5 shadow-sm">
        <h2 className="text-base font-semibold">Email nhận thông báo</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Mỗi khi khách nhắn qua website, các email đang bật dưới đây nhận một thư kèm nút mở hội thoại. Danh sách này do bạn tự quản lý, không lấy từ
          Wix.
        </p>

        <form onSubmit={add} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="notify-email">Email</Label>
            <Input id="notify-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ten@avs-tek.vn" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="notify-name">Tên (không bắt buộc)</Label>
            <Input id="notify-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Phòng kinh doanh" maxLength={100} />
          </div>
          <Button type="submit" disabled={adding || !email.trim()}>
            {adding ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <MailPlus className="size-4" aria-hidden="true" />}
            Thêm
          </Button>
        </form>

        {recipientsError && <p className="mt-4 rounded-md bg-destructive/10 p-3 text-sm text-destructive">{recipientsError}</p>}
        {recipients === null && !recipientsError && (
          <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Đang tải…
          </p>
        )}
        {recipients?.length === 0 && <p className="mt-4 text-sm text-muted-foreground">Chưa có email nào. Thêm ít nhất một email để nhận thông báo.</p>}
        {!!recipients?.length && (
          <ul className="mt-4 divide-y rounded-lg border">
            {recipients.map((r) => (
              <li key={r.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className={cn("truncate text-sm font-medium", !r.active && "text-muted-foreground line-through")}>{r.email}</div>
                  {r.name && <div className="truncate text-xs text-muted-foreground">{r.name}</div>}
                </div>
                <Switch checked={r.active} onCheckedChange={(v) => void toggle(r, v)} aria-label={`Nhận thông báo: ${r.email}`} />
                <Button variant="ghost" size="icon" onClick={() => setRemoving(r)} aria-label={`Xoá ${r.email}`}>
                  <Trash2 className="size-4 text-destructive" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4 flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">{activeCount} email đang nhận</span>
          <Button variant="outline" size="sm" onClick={() => void test()} disabled={testing || activeCount === 0}>
            {testing ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Send className="size-4" aria-hidden="true" />}
            Gửi email thử
          </Button>
        </div>
      </section>

      <section className="rounded-xl border bg-card p-5 shadow-sm">
        <h2 className="text-base font-semibold">Kết nối với Wix Chat</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Một automation trên Wix gửi mỗi tin nhắn mới về app này. Khi kết nối, mail thông báo chat mặc định của Wix sẽ tắt; khi ngắt kết nối, nó bật
          lại.
        </p>

        {connError && <p className="mt-4 rounded-md bg-destructive/10 p-3 text-sm text-destructive">{connError}</p>}
        {!conn && !connError && (
          <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Đang kiểm tra…
          </p>
        )}
        {conn && (
          <ul className="mt-4 space-y-3">
            <StatusRow
              ok={conn.secretConfigured}
              label="Khoá webhook (CHAT_WEBHOOK_SECRET)"
              detail={conn.secretConfigured ? "Đã đặt trên server." : "Chưa đặt: thêm biến môi trường này trên Vercel rồi deploy lại."}
            />
            <StatusRow
              ok={conn.smtpConfigured}
              label="Máy chủ gửi mail (SMTP)"
              detail={conn.smtpConfigured ? "Đã cấu hình." : "Chưa đủ SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS."}
            />
            <StatusRow
              ok={!!connected}
              label="Automation chuyển tin nhắn"
              detail={
                !automation ? (
                  "Chưa tạo."
                ) : (
                  <>
                    {automation.status === "ACTIVE" ? "Đang bật" : "Đang tắt"}
                    {!automation.tokenMatches && " · khoá không khớp với server này, bấm Kết nối để cập nhật"}
                    {automation.url && (
                      <span className="mt-0.5 flex items-center gap-1 break-all">
                        <Link2 className="size-3.5 shrink-0" aria-hidden="true" />
                        {automation.url}
                      </span>
                    )}
                  </>
                )
              }
            />
            <StatusRow
              ok={conn.legacy?.status !== "ACTIVE"}
              label="Mail thông báo chat mặc định của Wix"
              detail={!conn.legacy ? "Không tìm thấy." : conn.legacy.status === "ACTIVE" ? "Đang bật (sẽ tắt khi kết nối)." : "Đã tắt."}
            />
          </ul>
        )}

        <div className="mt-5 flex flex-wrap gap-2">
          <Button onClick={() => setConfirm("connect")} disabled={!conn || !conn.secretConfigured || busy !== null}>
            {busy === "connect" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <PlugZap className="size-4" aria-hidden="true" />}
            {automation ? "Kết nối lại" : "Kết nối"}
          </Button>
          {automation?.status === "ACTIVE" && (
            <Button variant="outline" onClick={() => setConfirm("disconnect")} disabled={busy !== null}>
              {busy === "disconnect" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Plug className="size-4" aria-hidden="true" />}
              Ngắt kết nối
            </Button>
          )}
        </div>
      </section>

      <section className="rounded-xl border bg-card p-5 shadow-sm xl:col-span-2">
        <h2 className="text-base font-semibold">Nhập hội thoại cũ từ Wix</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Đưa các hội thoại đã có trên Wix Inbox vào danh sách, qua danh bạ (contacts) của website. Khách ẩn danh chưa để lại tên, email hay số điện
          thoại (ví dụ &ldquo;Visitor #928&rdquo;) không có trong danh bạ nên Wix không cho lấy. Chạy lại nhiều lần không tạo trùng.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="outline" onClick={() => void runImport()} disabled={importing}>
            {importing ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <History className="size-4" aria-hidden="true" />}
            {importing ? "Đang nhập…" : "Nhập hội thoại cũ"}
          </Button>
          {imported && (
            <p className="text-sm text-muted-foreground" role="status">
              Đã kiểm tra {imported.scanned} liên hệ: thêm {imported.imported}, cập nhật {imported.updated}, {imported.empty} không có tin nhắn
              {imported.failed > 0 && `, ${imported.failed} lỗi`}
              {imported.truncated && " (danh bạ quá dài, mới kiểm tra một phần)"}.
            </p>
          )}
        </div>
      </section>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === "connect" ? "Kết nối Wix Chat?" : "Ngắt kết nối Wix Chat?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "connect"
                ? "Wix sẽ gửi mọi tin nhắn chat mới về app này và app gửi mail tới danh sách bên trái. Mail thông báo chat mặc định của Wix sẽ bị tắt."
                : "Tin nhắn mới sẽ không về app này nữa. Mail thông báo chat mặc định của Wix sẽ được bật lại."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Huỷ</AlertDialogCancel>
            <AlertDialogAction onClick={() => confirm && void runConnection(confirm)}>
              {confirm === "connect" ? "Kết nối" : "Ngắt kết nối"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Xoá email khỏi danh sách?</AlertDialogTitle>
            <AlertDialogDescription>{removing?.email} sẽ không nhận thông báo chat nữa.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Huỷ</AlertDialogCancel>
            <AlertDialogAction onClick={() => removing && void remove(removing)}>Xoá</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
