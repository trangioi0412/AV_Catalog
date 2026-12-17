"use client";

/**
 * Per-item actions of a content area: edit link plus a menu with view on
 * website, publish / unpublish (Blog), publish / cancel (Events) and delete.
 * Irreversible or site-visible actions ask for confirmation first.
 */

import React, { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ban, ExternalLink, Loader2, MoreHorizontal, Pencil, Send, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { deleteContentAction, publishContentAction, type ContentActionResult } from "@/app/actions/content";

export type ContentSourceKind = "cms" | "blog" | "events";

export interface ItemActionsProps {
  moduleKey: string;
  source: ContentSourceKind;
  id: string;
  title: string;
  status: string | null;
  /** Blog: draft holds edits not yet public. */
  pendingChanges?: boolean;
  url: string | null;
  /** Edit page; omit inside the editor itself. */
  editHref?: string;
  canEdit: boolean;
  canPublish: boolean;
  canDelete: boolean;
  /** Where to go after a successful delete (editor → list). */
  afterDeleteHref?: string;
  /** Outlined, larger menu trigger (editor header). */
  prominent?: boolean;
}

type Kind = "publish" | "unpublish" | "cancel" | "delete";

interface Confirm {
  kind: Kind;
  title: string;
  description: string;
  confirmLabel: string;
  destructive: boolean;
}

/** Event states in which the event is on the website and can still be cancelled. */
const EVENT_CANCELLABLE = new Set(["UPCOMING", "SCHEDULED", "STARTED"]);

const DONE: Record<Kind, string> = {
  publish: "Đã public lên website.",
  unpublish: "Đã gỡ bài về nháp.",
  cancel: "Đã huỷ sự kiện.",
  delete: "Đã xoá.",
};

function deleteText(source: ContentSourceKind, title: string): Confirm {
  const name = `“${title}”`;
  if (source === "blog") {
    return {
      kind: "delete",
      title: `Xoá bài ${name}?`,
      description: "Bài bị gỡ khỏi website và chuyển vào thùng rác của Wix Blog (khôi phục được trong Wix Dashboard).",
      confirmLabel: "Xoá bài",
      destructive: true,
    };
  }
  if (source === "events") {
    return {
      kind: "delete",
      title: `Xoá sự kiện ${name}?`,
      description: "Sự kiện bị xoá vĩnh viễn khỏi Wix Events, kể cả danh sách đăng ký. Không hoàn tác được.",
      confirmLabel: "Xoá sự kiện",
      destructive: true,
    };
  }
  return {
    kind: "delete",
    title: `Xoá ${name}?`,
    description: "Mục bị xoá vĩnh viễn khỏi Wix CMS và biến mất khỏi website ngay. Không hoàn tác được từ ứng dụng này.",
    confirmLabel: "Xoá vĩnh viễn",
    destructive: true,
  };
}

export function ItemActions(props: ItemActionsProps) {
  const { moduleKey, source, id, title, status, pendingChanges, url, editHref, canEdit, canPublish, canDelete } = props;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const blogCanPublish = source === "blog" && (status !== "PUBLISHED" || pendingChanges === true);
  const blogCanUnpublish = source === "blog" && status === "PUBLISHED";
  const eventCanPublish = source === "events" && status === "DRAFT";
  const eventCanCancel = source === "events" && !!status && EVENT_CANCELLABLE.has(status);
  const showPublish = canPublish && canEdit && (blogCanPublish || eventCanPublish);
  const showRetract = canPublish && canEdit && (blogCanUnpublish || eventCanCancel);

  function run(kind: Kind) {
    startTransition(async () => {
      const res: ContentActionResult =
        kind === "delete"
          ? await deleteContentAction({ module: moduleKey, id })
          : await publishContentAction({ module: moduleKey, id, action: kind });
      if (!res.ok) {
        toast.error(res.error ?? "Thao tác thất bại.");
        return;
      }
      toast.success(DONE[kind]);
      setConfirm(null);
      if (kind === "delete" && props.afterDeleteHref) router.replace(props.afterDeleteHref);
      else router.refresh();
    });
  }

  function ask(kind: Kind) {
    if (kind === "delete") return setConfirm(deleteText(source, title));
    if (kind === "publish" && source === "blog") return run("publish");
    if (kind === "publish") {
      return setConfirm({
        kind,
        title: "Public sự kiện?",
        description: "Sự kiện sẽ hiện trên website và mở đăng ký. Đã public thì không quay lại nháp được, chỉ có thể huỷ.",
        confirmLabel: "Public",
        destructive: false,
      });
    }
    if (kind === "unpublish") {
      return setConfirm({
        kind,
        title: "Gỡ bài khỏi website?",
        description: "Bài trở về trạng thái nháp và không còn hiện trên website cho đến khi public lại.",
        confirmLabel: "Gỡ về nháp",
        destructive: true,
      });
    }
    setConfirm({
      kind,
      title: "Huỷ sự kiện?",
      description: "Sự kiện được đánh dấu đã huỷ trên website và đóng đăng ký. Không hoàn tác được.",
      confirmLabel: "Huỷ sự kiện",
      destructive: true,
    });
  }

  const hasMenu = !!url || showPublish || showRetract || canDelete;

  return (
    <div className="flex items-center justify-end gap-1">
      {editHref && (
        <Button variant="ghost" size="sm" asChild>
          <Link href={editHref} aria-label={`${canEdit ? "Sửa" : "Xem"} “${title}”`}>
            <Pencil className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">{canEdit ? "Sửa" : "Xem"}</span>
          </Link>
        </Button>
      )}

      {hasMenu && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant={props.prominent ? "outline" : "ghost"}
              size={props.prominent ? "icon-lg" : "icon"}
              aria-label={`Thao tác khác cho “${title}”`}
              disabled={pending}
              className="cursor-pointer"
            >
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <MoreHorizontal className="size-4" aria-hidden="true" />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            {url && (
              <DropdownMenuItem asChild>
                <a href={url} target="_blank" rel="noopener noreferrer" className="cursor-pointer">
                  <ExternalLink className="size-4" aria-hidden="true" />
                  Xem trên website
                </a>
              </DropdownMenuItem>
            )}
            {showPublish && (
              <DropdownMenuItem onSelect={() => ask("publish")} className="cursor-pointer">
                <Send className="size-4" aria-hidden="true" />
                {source === "blog" && status === "PUBLISHED" ? "Public thay đổi" : "Public"}
              </DropdownMenuItem>
            )}
            {showRetract && (
              <DropdownMenuItem onSelect={() => ask(source === "blog" ? "unpublish" : "cancel")} className="cursor-pointer">
                {source === "blog" ? (
                  <Undo2 className="size-4" aria-hidden="true" />
                ) : (
                  <Ban className="size-4" aria-hidden="true" />
                )}
                {source === "blog" ? "Gỡ về nháp" : "Huỷ sự kiện"}
              </DropdownMenuItem>
            )}
            {canDelete && (
              <>
                {(url || showPublish || showRetract) && <DropdownMenuSeparator />}
                <DropdownMenuItem onSelect={() => ask("delete")} variant="destructive" className="cursor-pointer">
                  <Trash2 className="size-4" aria-hidden="true" />
                  Xoá
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <AlertDialog open={!!confirm} onOpenChange={(open) => !open && !pending && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirm?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Thôi</AlertDialogCancel>
            <AlertDialogAction
              variant={confirm?.destructive ? "destructive" : "default"}
              disabled={pending}
              onClick={(e) => {
                // Keep the dialog open until the action finishes.
                e.preventDefault();
                if (confirm) run(confirm.kind);
              }}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {confirm?.confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
