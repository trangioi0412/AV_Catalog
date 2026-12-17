"use client";

/**
 * Block editor for a blog post body (form field type "blocks").
 *
 * The post is a list of blocks: paragraph, heading, image, spacer (the empty
 * paragraph Wix uses as the gap between blocks) and kept embeds (video, list,
 * table… shown read-only and written back unchanged). Conversion to and from
 * Wix Ricos lives in src/lib/utils/contentValues.ts.
 */

import React, { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  Heading,
  ImageIcon,
  ImagePlus,
  Loader2,
  Lock,
  Pilcrow,
  Plus,
  SeparatorHorizontal,
  Trash2,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { blockSignature, imagePreviewUrl, parseWixImage, type ContentBlock } from "@/lib/utils/contentValues";
import { uploadContentImageAction } from "@/app/actions/content";

type NewKind = "paragraph" | "heading" | "image" | "spacer";

const KIND_META: Record<NewKind, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
  paragraph: { label: "Đoạn văn", icon: Pilcrow },
  heading: { label: "Tiêu đề", icon: Heading },
  image: { label: "Ảnh", icon: ImageIcon },
  spacer: { label: "Khoảng trống", icon: SeparatorHorizontal },
};

const HEADING_LEVELS = [2, 3, 4];

const TEXTAREA =
  "field-sizing-content min-h-20 w-full min-w-0 resize-y rounded-lg border border-input bg-transparent px-2.5 py-2 text-base leading-relaxed transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 md:text-sm dark:bg-input/30";

let seq = 0;
function newId(): string {
  seq += 1;
  return `n${Date.now().toString(36)}${seq.toString(36)}`;
}

function makeBlock(kind: NewKind): ContentBlock {
  if (kind === "heading") return { id: newId(), kind, level: 2, text: "" };
  if (kind === "image") return { id: newId(), kind, image: "", caption: "", alt: "" };
  if (kind === "spacer") return { id: newId(), kind };
  return { id: newId(), kind, text: "" };
}

/**
 * Inserts `added` after position `index` (-1: at the start). A spacer goes
 * first when the block before is text or media, the way Wix posts separate
 * blocks; it is a normal block the user can delete.
 */
function insertAt(blocks: ContentBlock[], index: number, added: ContentBlock[]): ContentBlock[] {
  const prev = index >= 0 ? blocks[index] : undefined;
  const needsGap = !!prev && prev.kind !== "spacer" && added[0]?.kind !== "spacer";
  const items = needsGap ? [{ id: newId(), kind: "spacer" as const }, ...added] : added;
  return [...blocks.slice(0, index + 1), ...items, ...blocks.slice(index + 1)];
}

/** Downsized preview from the Wix image CDN; other URLs as they are. */
function previewSrc(value: string): string | null {
  const info = parseWixImage(value);
  if (info) return `${info.url}/v1/fit/w_1200,h_800,q_80/preview.webp`;
  return imagePreviewUrl(value);
}

function InsertMenu({
  disabled,
  onPick,
  trigger,
  title,
}: {
  disabled: boolean;
  onPick: (kind: NewKind) => void;
  trigger: React.ReactNode;
  title: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        {trigger}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel className="text-xs text-muted-foreground">{title}</DropdownMenuLabel>
        {(Object.keys(KIND_META) as NewKind[]).map((k) => {
          const Icon = KIND_META[k].icon;
          return (
            <DropdownMenuItem key={k} onSelect={() => onPick(k)} className="cursor-pointer">
              <Icon className="size-4" aria-hidden="true" />
              {KIND_META[k].label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function blockTitle(b: ContentBlock): string {
  if (b.kind === "heading") return `Tiêu đề H${b.level ?? 2}`;
  if (b.kind === "embed") return b.label ?? "Khối khác";
  return KIND_META[b.kind].label;
}

function BlockIcon({ b }: { b: ContentBlock }) {
  const Icon = b.kind === "embed" ? Lock : KIND_META[b.kind].icon;
  return <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
}

export interface BlocksFieldProps {
  id: string;
  value: ContentBlock[];
  onChange: (blocks: ContentBlock[]) => void;
  disabled: boolean;
  invalid: boolean;
  describedBy?: string;
  moduleKey: string;
}

export function BlocksField({ id, value: blocks, onChange, disabled, invalid, describedBy, moduleKey }: BlocksFieldProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  /** Where the picked files go: after a position, or into an existing image block. */
  const pickTarget = useRef<{ after: number } | { replace: string } | null>(null);
  const [uploading, setUploading] = useState<ReadonlySet<string>>(new Set());

  // Uploads finish after later edits: always patch the latest list.
  const latest = useRef(blocks);
  useEffect(() => {
    latest.current = blocks;
  }, [blocks]);

  function commit(next: ContentBlock[]) {
    latest.current = next;
    onChange(next);
  }

  function patch(blockId: string, change: Partial<ContentBlock>) {
    commit(latest.current.map((b) => (b.id === blockId ? { ...b, ...change } : b)));
  }

  function move(i: number, dir: -1 | 1) {
    const list = latest.current;
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    const next = list.slice();
    [next[i], next[j]] = [next[j], next[i]];
    commit(next);
  }

  function remove(blockId: string) {
    commit(latest.current.filter((b) => b.id !== blockId));
  }

  function setBusy(blockId: string, busy: boolean) {
    setUploading((prev) => {
      const next = new Set(prev);
      if (busy) next.add(blockId);
      else next.delete(blockId);
      return next;
    });
  }

  async function uploadInto(blockId: string, file: File): Promise<boolean> {
    const fd = new FormData();
    fd.set("module", moduleKey);
    fd.set("file", file);
    setBusy(blockId, true);
    try {
      const res = await uploadContentImageAction(fd);
      if (res.ok && res.id) {
        patch(blockId, { image: res.id });
        return true;
      }
      toast.error(`${file.name}: ${res.error ?? "Tải ảnh thất bại."}`);
      return false;
    } catch {
      toast.error(`${file.name}: Tải ảnh thất bại.`);
      return false;
    } finally {
      setBusy(blockId, false);
    }
  }

  async function onFiles(files: File[]) {
    const target = pickTarget.current;
    pickTarget.current = null;
    if (!target || files.length === 0) return;

    if ("replace" in target) {
      await uploadInto(target.replace, files[0]);
      return;
    }
    // One image block per file, placed now so the order matches the selection.
    const added = files.map(() => makeBlock("image"));
    commit(insertAt(latest.current, target.after, added));
    let ok = 0;
    for (const [i, file] of files.entries()) {
      if (await uploadInto(added[i].id, file)) ok += 1;
      else remove(added[i].id);
    }
    if (ok > 0) toast.success(ok === 1 ? "Đã thêm ảnh vào nội dung." : `Đã thêm ${ok} ảnh vào nội dung.`);
  }

  function pickFiles(target: { after: number } | { replace: string }, multiple: boolean) {
    pickTarget.current = target;
    if (fileRef.current) {
      fileRef.current.multiple = multiple;
      fileRef.current.click();
    }
  }

  function add(kind: NewKind, after: number) {
    if (kind === "image") {
      pickFiles({ after }, true);
      return;
    }
    const block = makeBlock(kind);
    commit(insertAt(latest.current, after, [block]));
    // Focus the new text box once it is rendered.
    if (kind !== "spacer") {
      requestAnimationFrame(() => document.getElementById(`${id}-${block.id}`)?.focus());
    }
  }

  const busy = uploading.size > 0;

  return (
    <div
      id={id}
      tabIndex={-1}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      className={cn("space-y-2 rounded-lg outline-none", invalid && "ring-2 ring-destructive/30 ring-offset-2")}
    >
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void onFiles(files);
        }}
      />

      {blocks.length === 0 && (
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          Bài viết chưa có nội dung. Thêm đoạn văn hoặc ảnh bên dưới.
        </p>
      )}

      <ol className="space-y-2" aria-label="Các khối nội dung">
        {blocks.map((b, i) => {
          const n = i + 1;
          const edited = b.orig !== undefined && b.orig !== blockSignature(b);
          const isUploading = uploading.has(b.id);
          const controls = !disabled && (
            <div className="flex shrink-0 items-center">
              <Button type="button" variant="ghost" size="icon" disabled={i === 0} aria-label={`Đưa khối ${n} lên`} onClick={() => move(i, -1)}>
                <ArrowUp className="size-4" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={i === blocks.length - 1}
                aria-label={`Đưa khối ${n} xuống`}
                onClick={() => move(i, 1)}
              >
                <ArrowDown className="size-4" aria-hidden="true" />
              </Button>
              <InsertMenu
                disabled={disabled}
                title="Chèn bên dưới"
                onPick={(k) => add(k, i)}
                trigger={
                  <Button type="button" variant="ghost" size="icon" aria-label={`Chèn khối dưới khối ${n}`}>
                    <Plus className="size-4" aria-hidden="true" />
                  </Button>
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={isUploading}
                aria-label={`Xoá khối ${n}`}
                onClick={() => remove(b.id)}
              >
                <Trash2 className="size-4 text-destructive" aria-hidden="true" />
              </Button>
            </div>
          );

          if (b.kind === "spacer") {
            return (
              <li key={b.id} className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-0.5">
                <SeparatorHorizontal className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="flex-1 text-xs text-muted-foreground">Khoảng trống</span>
                {controls}
              </li>
            );
          }

          return (
            <li key={b.id} className="rounded-lg border border-border bg-background">
              <div className="flex items-center gap-2 border-b border-border py-0.5 pl-3 pr-1">
                <BlockIcon b={b} />
                <span className="text-xs font-medium text-muted-foreground">
                  {n}. {blockTitle(b)}
                </span>
                {b.formatted && !edited && (
                  <span
                    className="rounded-full border border-border bg-muted px-1.5 py-px text-[11px] text-muted-foreground"
                    title="In đậm, link, màu… được giữ nguyên nếu không sửa chữ của khối này."
                  >
                    Có định dạng
                  </span>
                )}
                <span className="flex-1" />
                {b.kind === "image" && !disabled && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isUploading}
                    onClick={() => pickFiles({ replace: b.id }, false)}
                  >
                    <Upload className="size-3.5" aria-hidden="true" />
                    {b.image ? "Đổi ảnh" : "Tải ảnh lên"}
                  </Button>
                )}
                {controls}
              </div>

              <div className="space-y-2 p-3">
                {b.kind === "paragraph" && (
                  <>
                    <textarea
                      id={`${id}-${b.id}`}
                      value={b.text ?? ""}
                      disabled={disabled}
                      aria-label={`Đoạn văn, khối ${n}`}
                      placeholder="Nhập đoạn văn… (mỗi dòng là một đoạn)"
                      className={TEXTAREA}
                      onChange={(e) => patch(b.id, { text: e.target.value })}
                    />
                    {b.formatted && edited && (
                      <p className="text-xs text-amber-700 dark:text-amber-400">
                        Đã sửa chữ: định dạng cũ của đoạn này (in đậm, link, màu) sẽ không được giữ.
                      </p>
                    )}
                  </>
                )}

                {b.kind === "heading" && (
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <select
                      value={b.level ?? 2}
                      disabled={disabled}
                      aria-label={`Cấp tiêu đề, khối ${n}`}
                      className="h-10 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 dark:bg-input/30"
                      onChange={(e) => patch(b.id, { level: Number(e.target.value) })}
                    >
                      {[...new Set([...HEADING_LEVELS, b.level ?? 2])]
                        .sort((x, y) => x - y)
                        .map((l) => (
                          <option key={l} value={l}>
                            H{l}
                          </option>
                        ))}
                    </select>
                    <Input
                      id={`${id}-${b.id}`}
                      value={b.text ?? ""}
                      disabled={disabled}
                      aria-label={`Tiêu đề, khối ${n}`}
                      placeholder="Tiêu đề mục"
                      className="h-10 flex-1 text-base font-semibold md:text-base"
                      onChange={(e) => patch(b.id, { text: e.target.value })}
                    />
                  </div>
                )}

                {b.kind === "image" && (
                  <ImageBlock
                    block={b}
                    n={n}
                    disabled={disabled}
                    uploading={isUploading}
                    onPick={() => pickFiles({ replace: b.id }, false)}
                    onChange={(change) => patch(b.id, change)}
                  />
                )}

                {b.kind === "embed" && (
                  <div className="space-y-1 text-sm">
                    {b.preview && <p className="line-clamp-2 text-muted-foreground">{b.preview}</p>}
                    <p className="text-xs text-muted-foreground">Giữ nguyên khi lưu. Sửa khối này trên Wix.</p>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {!disabled && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-xs font-medium text-muted-foreground">Thêm vào cuối:</span>
          {(Object.keys(KIND_META) as NewKind[]).map((k) => {
            const Icon = k === "image" ? ImagePlus : KIND_META[k].icon;
            return (
              <Button
                key={k}
                type="button"
                variant="outline"
                size="sm"
                className="cursor-pointer"
                onClick={() => add(k, blocks.length - 1)}
              >
                <Icon className="size-3.5" aria-hidden="true" />
                {k === "image" ? "Ảnh (chọn nhiều)" : KIND_META[k].label}
              </Button>
            );
          })}
          {busy && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              Đang tải ảnh lên Wix…
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function ImageBlock({
  block: b,
  n,
  disabled,
  uploading,
  onPick,
  onChange,
}: {
  block: ContentBlock;
  n: number;
  disabled: boolean;
  uploading: boolean;
  onPick: () => void;
  onChange: (change: Partial<ContentBlock>) => void;
}) {
  const preview = b.image ? previewSrc(b.image) : null;
  return (
    <div className="space-y-2">
      {preview ? (
        // Wix CDN preview; next/image would need the host configured.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview} alt={b.alt || `Ảnh khối ${n}`} className="max-h-80 w-full rounded-md bg-muted object-contain" />
      ) : (
        <button
          type="button"
          disabled={disabled || uploading}
          onClick={onPick}
          className="flex h-40 w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border bg-muted/40 text-sm text-muted-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed"
        >
          {uploading ? (
            <>
              <Loader2 className="size-5 animate-spin" aria-hidden="true" />
              Đang tải ảnh lên…
            </>
          ) : (
            <>
              <ImagePlus className="size-5" aria-hidden="true" />
              Chọn ảnh để tải lên
            </>
          )}
        </button>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <Input
          value={b.caption ?? ""}
          disabled={disabled}
          maxLength={1000}
          aria-label={`Chú thích ảnh, khối ${n}`}
          placeholder="Chú thích (hiện dưới ảnh, có thể bỏ trống)"
          className="h-9"
          onChange={(e) => onChange({ caption: e.target.value })}
        />
        <Input
          value={b.alt ?? ""}
          disabled={disabled}
          maxLength={1000}
          aria-label={`Mô tả ảnh cho SEO, khối ${n}`}
          placeholder="Mô tả ảnh (alt, cho SEO)"
          className="h-9"
          onChange={(e) => onChange({ alt: e.target.value })}
        />
      </div>
    </div>
  );
}
