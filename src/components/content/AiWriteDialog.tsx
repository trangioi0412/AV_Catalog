"use client";

/**
 * "Viết bằng AI" for the Tin tức editor: asks /api/content/ai-write (local
 * Ollama) for a draft and hands it to the editor through `onApply`. Nothing
 * is saved; the draft only fills the form.
 */

import React, { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2, Sparkles } from "lucide-react";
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

export interface AiApplyOptions {
  /** replace: the draft replaces the body; append: it goes after the current body. */
  mode: "replace" | "append";
  /** Also fill the title and excerpt. */
  fillMeta: boolean;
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

const TEXTAREA =
  "w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-2 text-base leading-relaxed transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 md:text-sm dark:bg-input/30";

export function AiWriteDialog({
  hasContent,
  disabled,
  onApply,
}: {
  /** The body already has text or media: offer replace or append. */
  hasContent: boolean;
  disabled: boolean;
  onApply: (draft: AiDraft, options: AiApplyOptions) => void;
}) {
  const [open, setOpen] = useState(false);
  const [topic, setTopic] = useState("");
  const [notes, setNotes] = useState("");
  const [keywords, setKeywords] = useState("");
  const [tone, setTone] = useState<string>("professional");
  const [length, setLength] = useState<string>("medium");
  const [mode, setMode] = useState<AiApplyOptions["mode"]>("replace");
  const [fillMeta, setFillMeta] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Cancel a running request when the editor unmounts.
  useEffect(() => () => abortRef.current?.abort(), []);

  function onOpenChange(next: boolean) {
    if (!next) abortRef.current?.abort();
    setOpen(next);
  }

  async function generate() {
    setError(null);
    if (topic.trim().length < 3) {
      setError("Nhập chủ đề bài viết (ít nhất 3 ký tự).");
      document.getElementById("ai-topic")?.focus();
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    try {
      const res = await fetch("/api/content/ai-write", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic, notes, keywords, tone, length }),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as Partial<AiDraft> & { error?: string };
      if (!res.ok || !Array.isArray(data.blocks)) {
        setError(data.error ?? `AI viết bài thất bại (HTTP ${res.status}).`);
        return;
      }
      onApply(
        { title: data.title ?? "", excerpt: data.excerpt ?? "", blocks: data.blocks },
        { mode: hasContent ? mode : "replace", fillMeta }
      );
      toast.success("AI đã viết xong bản nháp. Đọc lại và kiểm tra thông tin trước khi lưu.");
      setOpen(false);
    } catch (err) {
      if ((err as Error).name !== "AbortError") setError("Không gọi được AI. Kiểm tra máy chủ Ollama.");
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled} className="cursor-pointer">
          <Sparkles className="size-4" aria-hidden="true" />
          Viết bằng AI
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Viết bài bằng AI</DialogTitle>
          <DialogDescription>
            AI (Ollama) soạn tiêu đề, đoạn trích và nội dung vào form. Chưa lưu gì lên Wix cho đến khi bạn bấm Lưu.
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
            <Label htmlFor="ai-topic">
              Chủ đề<span className="text-destructive" aria-hidden="true">*</span>
            </Label>
            <Input
              id="ai-topic"
              value={topic}
              disabled={busy}
              maxLength={300}
              aria-required
              placeholder="VD: Giải pháp phòng họp hybrid cho doanh nghiệp"
              className="h-10"
              onChange={(e) => setTopic(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="ai-notes">Thông tin, ý chính</Label>
            <textarea
              id="ai-notes"
              value={notes}
              disabled={busy}
              rows={5}
              maxLength={6000}
              aria-describedby="ai-notes-help"
              placeholder="Sản phẩm, hãng, dự án, số liệu, sự kiện… mỗi ý một dòng."
              className={TEXTAREA}
              onChange={(e) => setNotes(e.target.value)}
            />
            <p id="ai-notes-help" className="text-xs text-muted-foreground">
              AI chỉ dùng chi tiết cụ thể (số liệu, tên khách hàng, ngày…) có ở đây. Thiếu thì AI viết chung chung.
            </p>
          </div>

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

          {error && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm font-medium text-destructive">
              {error}
            </p>
          )}
          {busy && (
            <p aria-live="polite" className="text-sm text-muted-foreground">
              Đang viết… có thể mất 1–3 phút tuỳ độ dài.
            </p>
          )}
        </form>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {busy ? "Dừng" : "Huỷ"}
          </Button>
          <Button type="submit" form="ai-write-form" disabled={busy} className="cursor-pointer">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Sparkles className="size-4" aria-hidden="true" />}
            {busy ? "Đang viết…" : "Viết bài"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
