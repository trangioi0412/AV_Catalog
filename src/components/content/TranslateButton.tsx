"use client";

/**
 * "Dịch từ tiếng Việt" on the English half of a news article: translates the
 * Vietnamese title, excerpt and content blocks batch by batch through
 * /api/content/translate and fills the English fields. Nothing is saved.
 */

import React, { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Languages, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { FormValue, FormValues } from "@/lib/utils/contentValues";
import { batchTexts, planTranslation, targetsHaveContent } from "@/lib/utils/contentTranslate";

export function TranslateButton({
  translateFrom,
  values,
  disabled,
  onApply,
}: {
  /** Target field key → Vietnamese source field key. */
  translateFrom: Record<string, string>;
  values: FormValues;
  disabled: boolean;
  onApply: (updates: Record<string, FormValue>) => void;
}) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  async function run() {
    const plan = planTranslation(translateFrom, values, `t${Date.now().toString(36)}-`);
    const batches = batchTexts(plan.texts);
    if (batches.length === 0) {
      toast.info("Phần tiếng Việt chưa có nội dung để dịch.");
      return;
    }
    if (targetsHaveContent(translateFrom, values) && !window.confirm("Ghi đè phần tiếng Anh hiện có bằng bản dịch mới?")) return;

    const controller = new AbortController();
    abortRef.current = controller;
    const translated: Record<string, string> = {};
    let warnings = 0;
    setProgress({ done: 0, total: batches.length });
    try {
      for (let i = 0; i < batches.length; i++) {
        const res = await fetch("/api/content/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fields: batches[i] }),
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => ({}))) as { fields?: Record<string, string>; warnings?: string[]; error?: string };
        if (!res.ok || !data.fields) throw new Error(data.error ?? `Dịch thất bại (HTTP ${res.status}).`);
        Object.assign(translated, data.fields);
        warnings += data.warnings?.length ?? 0;
        setProgress({ done: i + 1, total: batches.length });
      }
      onApply(plan.build(translated));
      if (warnings > 0) toast.warning(`Đã dịch xong, ${warnings} đoạn có độ dài lệch nhiều so với bản gốc: đối chiếu lại trước khi lưu.`);
      else toast.success("Đã dịch xong phần tiếng Anh. Đọc lại trước khi lưu.");
    } catch (err) {
      if ((err as Error).name !== "AbortError") toast.error((err as Error).message || "Dịch thất bại.");
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setProgress(null);
    }
  }

  const busy = progress !== null;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={disabled}
      className="cursor-pointer"
      aria-live="polite"
      onClick={() => (busy ? abortRef.current?.abort() : void run())}
    >
      {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Languages className="size-4" aria-hidden="true" />}
      {busy ? `Đang dịch ${progress.done}/${progress.total}… (bấm để dừng)` : "Dịch từ tiếng Việt"}
    </Button>
  );
}
