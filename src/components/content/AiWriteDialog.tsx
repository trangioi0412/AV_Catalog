"use client";

/**
 * AI helper of the editor, through /api/content/ai-write (local Ollama):
 *   kind "post"  — "Viết bằng AI" for Tin tức: drafts title, excerpt and body,
 *                  from a topic and/or attached photos.
 *   kind "event" — "Điền bằng AI" for Sự kiện: reads a poster into the form.
 * Images are shrunk in the browser before upload. Nothing is saved; the
 * result only fills the form (and, if asked, the first image becomes the
 * cover through the editor's normal upload).
 */

import React, { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ImagePlus, Loader2, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { ContentBlock } from "@/lib/utils/contentValues";

export interface AiDraft {
  title: string;
  excerpt: string;
  blocks: ContentBlock[];
}

/** Event form values; "" where the poster said nothing. */
export type AiEventFields = Record<"title" | "shortDescription" | "startDate" | "endDate" | "locationName" | "address", string>;

export type AiResult = { kind: "post"; draft: AiDraft } | { kind: "event"; fields: AiEventFields };

export interface AiApplyOptions {
  /** Post: replace the body, or append after it. */
  mode: "replace" | "append";
  /** Post: also fill the title and excerpt. */
  fillMeta: boolean;
  /** Use this attached image as the cover / event image. */
  coverFile?: File;
}

const TONES = [
  { value: "professional", label: "Chuyên nghiệp" },
  { value: "friendly", label: "Gần gũi, dễ hiểu" },
  { value: "news", label: "Báo chí, khách quan" },
] as const;

const LENGTHS = [
  { value: "short", label: "Ngắn (~400 từ)" },
  { value: "medium", label: "Vừa (~700 từ)" },
  { value: "long", label: "Dài (~1.200 từ)" },
] as const;

const MAX_IMAGES = 4;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_SIDE = 1280;

const TEXTAREA =
  "w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-2 text-base leading-relaxed transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 md:text-sm dark:bg-input/30";

interface Picked {
  file: File;
  preview: string;
}

/** Shrinks an image to at most MAX_SIDE px and returns JPEG base64 (no data: prefix). */
async function toBase64Jpeg(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Trình duyệt không xử lý được ảnh.");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85).split(",")[1] ?? "";
}

export function AiWriteDialog({
  kind,
  hasContent,
  canSetCover,
  disabled,
  onApply,
}: {
  kind: "post" | "event";
  /** Post: the body already has text or media, so offer replace or append. */
  hasContent: boolean;
  /** The form has an editable image field the first picture can go to. */
  canSetCover: boolean;
  disabled: boolean;
  onApply: (result: AiResult, options: AiApplyOptions) => void;
}) {
  const isEvent = kind === "event";
  const [open, setOpen] = useState(false);
  const [topic, setTopic] = useState("");
  const [notes, setNotes] = useState("");
  const [keywords, setKeywords] = useState("");
  const [tone, setTone] = useState<string>("professional");
  const [length, setLength] = useState<string>("medium");
  const [mode, setMode] = useState<AiApplyOptions["mode"]>("replace");
  const [fillMeta, setFillMeta] = useState(true);
  const [useCover, setUseCover] = useState(true);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pickedRef = useRef<Picked[]>([]);

  useEffect(() => {
    pickedRef.current = picked;
  }, [picked]);

  // Cancel a running request and free previews when the editor unmounts.
  useEffect(
    () => () => {
      abortRef.current?.abort();
      pickedRef.current.forEach((p) => URL.revokeObjectURL(p.preview));
    },
    []
  );

  function onOpenChange(next: boolean) {
    if (!next) abortRef.current?.abort();
    setOpen(next);
  }

  function addFiles(files: File[]) {
    const room = MAX_IMAGES - picked.length;
    const ok = files.filter((f) => f.type.startsWith("image/") && f.size <= MAX_FILE_BYTES).slice(0, Math.max(0, room));
    if (ok.length < files.length) toast.info(`Tối đa ${MAX_IMAGES} ảnh, mỗi ảnh dưới 20 MB.`);
    setPicked((prev) => [...prev, ...ok.map((file) => ({ file, preview: URL.createObjectURL(file) }))]);
  }

  function removeImage(i: number) {
    setPicked((prev) => {
      URL.revokeObjectURL(prev[i].preview);
      return prev.filter((_, k) => k !== i);
    });
  }

  async function generate() {
    setError(null);
    if (isEvent ? picked.length === 0 && notes.trim().length < 10 : picked.length === 0 && topic.trim().length < 3) {
      setError(isEvent ? "Thêm ảnh poster hoặc nhập thông tin sự kiện." : "Nhập chủ đề (ít nhất 3 ký tự) hoặc thêm ảnh.");
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    try {
      const images = await Promise.all(picked.map((p) => toBase64Jpeg(p.file)));
      const body = isEvent ? { kind, notes, images } : { kind, topic, notes, keywords, tone, length, images };
      const res = await fetch("/api/content/ai-write", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as Partial<AiDraft> & { fields?: AiEventFields; error?: string };
      let result: AiResult | null = null;
      if (isEvent && data.fields) result = { kind: "event", fields: data.fields };
      if (!isEvent && Array.isArray(data.blocks)) {
        result = { kind: "post", draft: { title: data.title ?? "", excerpt: data.excerpt ?? "", blocks: data.blocks } };
      }
      if (!res.ok || !result) {
        setError(data.error ?? `AI thất bại (HTTP ${res.status}).`);
        return;
      }
      onApply(result, {
        mode: hasContent ? mode : "replace",
        fillMeta,
        coverFile: canSetCover && useCover ? picked[0]?.file : undefined,
      });
      toast.success(
        isEvent
          ? "AI đã điền thông tin sự kiện. Kiểm tra lại ngày giờ và địa điểm trước khi lưu."
          : "AI đã viết xong bản nháp. Đọc lại và kiểm tra thông tin trước khi lưu."
      );
      setOpen(false);
    } catch (err) {
      if ((err as Error).name !== "AbortError") setError((err as Error).message || "Không gọi được AI. Kiểm tra máy chủ Ollama.");
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
    }
  }

  let submitLabel = isEvent ? "Điền form" : "Viết bài";
  if (busy) submitLabel = isEvent ? "Đang đọc…" : "Đang viết…";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled} className="cursor-pointer">
          <Sparkles className="size-4" aria-hidden="true" />
          {isEvent ? "Điền bằng AI" : "Viết bằng AI"}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{isEvent ? "Điền sự kiện từ ảnh bằng AI" : "Viết bài bằng AI"}</DialogTitle>
          <DialogDescription>
            {isEvent
              ? "AI (Ollama) đọc poster / thư mời và điền tên, thời gian, địa điểm vào form. Chưa lưu gì lên Wix cho đến khi bạn bấm Lưu."
              : "AI (Ollama) soạn tiêu đề, đoạn trích và nội dung tiếng Việt từ chủ đề và/hoặc ảnh. Chưa lưu gì lên Wix cho đến khi bạn bấm Lưu."}
          </DialogDescription>
        </DialogHeader>

        <form
          id="ai-write-form"
          className="space-y-4"
          aria-busy={busy}
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void generate();
          }}
        >
          <div className="space-y-2">
            <span className="text-sm font-medium">{isEvent ? "Ảnh poster, thư mời" : "Ảnh (sự kiện, sản phẩm, công trình…)"}</span>
            <div className="flex flex-wrap gap-2">
              {picked.map((p, i) => (
                <div key={p.preview} className="relative size-20 overflow-hidden rounded-lg border border-border bg-muted">
                  {/* Local object-URL preview of a file the user just picked. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.preview} alt={`Ảnh đính kèm ${i + 1}`} className="size-full object-cover" />
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Bỏ ảnh ${i + 1}`}
                    className="absolute top-1 right-1 flex size-6 cursor-pointer items-center justify-center rounded-full bg-background/90 text-foreground shadow"
                    onClick={() => removeImage(i)}
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
              {picked.length < MAX_IMAGES && (
                <button
                  type="button"
                  disabled={busy}
                  className="flex size-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-input text-xs text-muted-foreground transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed"
                  onClick={() => fileRef.current?.click()}
                >
                  <ImagePlus className="size-5" aria-hidden="true" />
                  Thêm ảnh
                </button>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                multiple
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => {
                  addFiles(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Tối đa {MAX_IMAGES} ảnh. AI chỉ dùng chi tiết đọc được rõ trong ảnh; ảnh nhiều chữ nhỏ có thể đọc sai.
            </p>
            {canSetCover && picked.length > 0 && (
              <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
                <Checkbox checked={useCover} disabled={busy} onCheckedChange={(c) => setUseCover(c === true)} />
                Dùng ảnh đầu tiên làm {isEvent ? "ảnh sự kiện" : "ảnh bìa"} (tải lên Wix Media)
              </label>
            )}
          </div>

          {!isEvent && (
            <div className="space-y-2">
              <Label htmlFor="ai-topic">Chủ đề</Label>
              <Input
                id="ai-topic"
                value={topic}
                disabled={busy}
                maxLength={300}
                placeholder={picked.length ? "Để trống: AI tự xác định từ ảnh" : "VD: Giải pháp phòng họp hybrid cho doanh nghiệp"}
                className="h-10"
                onChange={(e) => setTopic(e.target.value)}
              />
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="ai-notes">{isEvent ? "Thông tin thêm" : "Thông tin, ý chính"}</Label>
            <textarea
              id="ai-notes"
              value={notes}
              disabled={busy}
              rows={isEvent ? 3 : 5}
              maxLength={6000}
              aria-describedby="ai-notes-help"
              placeholder={
                isEvent ? "VD: giờ mở cửa, đơn vị tổ chức… nếu poster không ghi." : "Sản phẩm, hãng, dự án, số liệu, sự kiện… mỗi ý một dòng."
              }
              className={TEXTAREA}
              onChange={(e) => setNotes(e.target.value)}
            />
            <p id="ai-notes-help" className="text-xs text-muted-foreground">
              {isEvent
                ? "Trường nào không đọc được, AI để trống cho bạn tự điền."
                : "AI chỉ dùng chi tiết cụ thể (số liệu, tên khách hàng, ngày…) có ở đây hoặc trong ảnh. Thiếu thì AI viết chung chung."}
            </p>
          </div>

          {!isEvent && (
            <>
              <div className="space-y-2">
                <Label htmlFor="ai-keywords">Từ khoá SEO</Label>
                <Input
                  id="ai-keywords"
                  value={keywords}
                  disabled={busy}
                  maxLength={300}
                  placeholder="Phân cách bằng dấu phẩy"
                  className="h-10"
                  onChange={(e) => setKeywords(e.target.value)}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="ai-tone">Giọng văn</Label>
                  <Select value={tone} disabled={busy} onValueChange={setTone}>
                    <SelectTrigger id="ai-tone" className="h-10 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TONES.map((t) => (
                        <SelectItem key={t.value} value={t.value}>
                          {t.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ai-length">Độ dài</Label>
                  <Select value={length} disabled={busy} onValueChange={setLength}>
                    <SelectTrigger id="ai-length" className="h-10 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {LENGTHS.map((l) => (
                        <SelectItem key={l.value} value={l.value}>
                          {l.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {hasContent && (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">Nội dung hiện có</legend>
                  <div className="flex flex-col gap-2 sm:flex-row sm:gap-6">
                    {(
                      [
                        { value: "replace", label: "Thay bằng bài AI" },
                        { value: "append", label: "Thêm bài AI vào cuối" },
                      ] as const
                    ).map((o) => (
                      <label key={o.value} className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
                        <input
                          type="radio"
                          name="ai-mode"
                          value={o.value}
                          checked={mode === o.value}
                          disabled={busy}
                          className="size-4 accent-primary"
                          onChange={() => setMode(o.value)}
                        />
                        {o.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
                <Checkbox checked={fillMeta} disabled={busy} onCheckedChange={(c) => setFillMeta(c === true)} />
                Điền luôn tiêu đề và đoạn trích
              </label>
            </>
          )}

          {error && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm font-medium text-destructive">
              {error}
            </p>
          )}
          {busy && (
            <p aria-live="polite" className="text-sm text-muted-foreground">
              {isEvent ? "Đang đọc ảnh… có thể mất 1–2 phút." : "Đang viết… có thể mất 1–3 phút tuỳ độ dài và số ảnh."}
            </p>
          )}
        </form>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {busy ? "Dừng" : "Huỷ"}
          </Button>
          <Button type="submit" form="ai-write-form" disabled={busy} className="cursor-pointer">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Sparkles className="size-4" aria-hidden="true" />}
            {submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
