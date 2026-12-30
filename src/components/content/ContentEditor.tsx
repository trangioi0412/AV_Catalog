"use client";

/**
 * Create / edit form of one content item. Renders the sections of a
 * ContentForm (src/config/contentForms.ts), tracks which fields changed and
 * saves only those, through saveContentAction.
 */

import React, { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, ImageOff, Info, Loader2, Lock, Plus, Save, Send, Trash2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { aiFillFields, isAiFillModule, type ContentForm, type FormField, type FormSection } from "@/config/contentForms";
import {
  blocksHaveContent,
  convertFields,
  imagePreviewUrl,
  type ContentBlock,
  type FaqRow,
  type FormValue,
  type FormValues,
  type SpecRow,
} from "@/lib/utils/contentValues";
import { saveContentAction, uploadContentImageAction } from "@/app/actions/content";
import { ItemActions, type ContentSourceKind } from "./ItemActions";
import { BlocksField } from "./BlocksField";
import { AiWriteDialog, type AiApplyOptions, type AiDraft, type AiFieldsTarget, type AiResult } from "./AiWriteDialog";
import { TranslateButton } from "./TranslateButton";

export interface ContentEditorProps {
  moduleKey: string;
  moduleLabel: string;
  source: ContentSourceKind;
  form: ContentForm;
  /** null: creating a new item. */
  itemId: string | null;
  title: string;
  initialValues: FormValues;
  status: string | null;
  pendingChanges?: boolean;
  lockedFields: string[];
  url: string | null;
  brandOptions: { id: string; label: string }[];
  /** Choices of each "select" field, by field key (value → label). */
  selectOptions?: Record<string, { id: string; label: string }[]>;
  canEdit: boolean;
  canDelete: boolean;
}

const NO_BRAND = "__none";

const TEXTAREA =
  "w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-2 text-base leading-relaxed transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30";

const LOCKED_HELP = "Nội dung có ảnh, video hoặc định dạng nâng cao: sửa trên Wix để không mất dữ liệu.";

function fieldId(key: string) {
  return `field-${key}`;
}

// ─── Field editors ─────────────────────────────────────────────────────────

interface FieldProps<T extends FormValue> {
  field: FormField;
  value: T;
  onChange: (v: T) => void;
  disabled: boolean;
  invalid: boolean;
  describedBy?: string;
}

function TextField({ field, value, onChange, disabled, invalid, describedBy }: FieldProps<string>) {
  const common = {
    id: fieldId(field.key),
    value,
    disabled,
    placeholder: field.placeholder,
    maxLength: field.maxLength,
    "aria-invalid": invalid || undefined,
    "aria-describedby": describedBy,
    "aria-required": field.required || undefined,
  };
  if (field.type === "textarea" || field.type === "richtext") {
    const rows = field.key === "content" ? 14 : field.wide ? 5 : 3;
    return <textarea {...common} rows={rows} className={TEXTAREA} onChange={(e) => onChange(e.target.value)} />;
  }
  const type =
    field.type === "number" ? "number" : field.type === "url" ? "url" : field.type === "datetime" ? "datetime-local" : "text";
  return (
    <Input
      {...common}
      type={type}
      inputMode={field.type === "number" ? "decimal" : undefined}
      className="h-10"
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function ImageField({
  field,
  value,
  onChange,
  disabled,
  invalid,
  describedBy,
  moduleKey,
}: FieldProps<string> & { moduleKey: string }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, startUpload] = useTransition();
  const preview = value ? imagePreviewUrl(value) : null;

  function upload(file: File) {
    const fd = new FormData();
    fd.set("module", moduleKey);
    fd.set("file", file);
    startUpload(async () => {
      const res = await uploadContentImageAction(fd);
      if (res.ok && res.id) {
        onChange(res.id);
        toast.success("Đã tải ảnh lên Wix Media.");
      } else {
        toast.error(res.error ?? "Tải ảnh thất bại.");
      }
    });
  }

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
      <div className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
        {preview ? (
          // Preview of a Wix CDN or external URL; next/image would need every host configured.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt={`Xem trước ${field.label.toLowerCase()}`} className="size-full bg-white object-contain" />
        ) : (
          <ImageOff className="size-6 text-muted-foreground" aria-hidden="true" />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Input
          id={fieldId(field.key)}
          value={value}
          disabled={disabled || uploading}
          placeholder="wix:image://… hoặc https://static.wixstatic.com/media/…"
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className="h-10 font-mono text-xs md:text-xs"
          onChange={(e) => onChange(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload(f);
              e.target.value = "";
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || uploading}
            onClick={() => fileRef.current?.click()}
          >
            {uploading ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="size-4" aria-hidden="true" />
            )}
            {uploading ? "Đang tải…" : "Tải ảnh lên"}
          </Button>
          {value && (
            <Button type="button" variant="ghost" size="sm" disabled={disabled || uploading} onClick={() => onChange("")}>
              <X className="size-4" aria-hidden="true" />
              Bỏ ảnh
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function move<T>(rows: T[], i: number, dir: -1 | 1): T[] {
  const j = i + dir;
  if (j < 0 || j >= rows.length) return rows;
  const next = rows.slice();
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

function RowControls({
  index,
  count,
  disabled,
  label,
  onMove,
  onRemove,
}: {
  index: number;
  count: number;
  disabled: boolean;
  label: string;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        disabled={disabled || index === 0}
        aria-label={`Đưa ${label} lên`}
        onClick={() => onMove(-1)}
      >
        <ArrowUp className="size-4" aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        disabled={disabled || index === count - 1}
        aria-label={`Đưa ${label} xuống`}
        onClick={() => onMove(1)}
      >
        <ArrowDown className="size-4" aria-hidden="true" />
      </Button>
      <Button type="button" variant="ghost" size="icon" disabled={disabled} aria-label={`Xoá ${label}`} onClick={onRemove}>
        <Trash2 className="size-4 text-destructive" aria-hidden="true" />
      </Button>
    </div>
  );
}

function SpecsField({ field, value: rows, onChange, disabled }: FieldProps<SpecRow[]>) {
  const set = (i: number, patch: Partial<SpecRow>) => onChange(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-2" id={fieldId(field.key)} tabIndex={-1}>
      {rows.length === 0 && <p className="text-sm text-muted-foreground">Chưa có thông số.</p>}
      {rows.map((r, i) => (
        <div
          key={i}
          className="flex flex-col gap-2 rounded-lg border border-border p-2 sm:flex-row sm:items-center sm:border-0 sm:p-0"
        >
          <Input
            value={r.label}
            disabled={disabled}
            aria-label={`Tên thông số ${i + 1}`}
            placeholder="Tên thông số"
            className="h-9 sm:w-2/5"
            onChange={(e) => set(i, { label: e.target.value })}
          />
          <Input
            value={r.value}
            disabled={disabled}
            aria-label={`Giá trị thông số ${i + 1}`}
            placeholder="Giá trị"
            className="h-9 flex-1"
            onChange={(e) => set(i, { value: e.target.value })}
          />
          <RowControls
            index={i}
            count={rows.length}
            disabled={disabled}
            label={`thông số ${i + 1}`}
            onMove={(d) => onChange(move(rows, i, d))}
            onRemove={() => onChange(rows.filter((_, k) => k !== i))}
          />
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => onChange([...rows, { label: "", value: "" }])}
      >
        <Plus className="size-4" aria-hidden="true" />
        Thêm dòng
      </Button>
    </div>
  );
}

function FaqField({ field, value: rows, onChange, disabled }: FieldProps<FaqRow[]>) {
  const set = (i: number, patch: Partial<FaqRow>) => onChange(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-3" id={fieldId(field.key)} tabIndex={-1}>
      {rows.length === 0 && <p className="text-sm text-muted-foreground">Chưa có câu hỏi.</p>}
      {rows.map((r, i) => (
        <div key={i} className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-muted-foreground">#{i + 1}</span>
            <Input
              value={r.question}
              disabled={disabled}
              aria-label={`Câu hỏi ${i + 1}`}
              placeholder="Câu hỏi"
              className="h-9 flex-1 bg-background"
              onChange={(e) => set(i, { question: e.target.value })}
            />
            <RowControls
              index={i}
              count={rows.length}
              disabled={disabled}
              label={`câu hỏi ${i + 1}`}
              onMove={(d) => onChange(move(rows, i, d))}
              onRemove={() => onChange(rows.filter((_, k) => k !== i))}
            />
          </div>
          <textarea
            value={r.answer}
            disabled={disabled}
            aria-label={`Trả lời ${i + 1}`}
            placeholder="Trả lời"
            rows={3}
            className={cn(TEXTAREA, "bg-background")}
            onChange={(e) => set(i, { answer: e.target.value })}
          />
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => onChange([...rows, { question: "", answer: "" }])}
      >
        <Plus className="size-4" aria-hidden="true" />
        Thêm câu hỏi
      </Button>
    </div>
  );
}

// ─── Editor ────────────────────────────────────────────────────────────────

const MUTED_PILL = "bg-muted text-muted-foreground border-border";

const STATUS_TEXT: Record<string, { label: string; tone: string }> = {
  PUBLISHED: { label: "Đã xuất bản", tone: "status-valid" },
  UNPUBLISHED: { label: "Nháp", tone: "status-warning" },
  DRAFT: { label: "Nháp", tone: "status-warning" },
  UPCOMING: { label: "Sắp diễn ra", tone: "status-edited" },
  SCHEDULED: { label: "Đã lên lịch", tone: "status-edited" },
  STARTED: { label: "Đang diễn ra", tone: "status-valid" },
  ENDED: { label: "Đã kết thúc", tone: MUTED_PILL },
  CANCELED: { label: "Đã huỷ", tone: "status-error" },
};

/** Consecutive `pair` sections form one group (shown side by side); every other section is its own group. */
function groupSections(sections: FormSection[]): { section: FormSection; index: number }[][] {
  const groups: { section: FormSection; index: number }[][] = [];
  sections.forEach((section, index) => {
    const last = groups[groups.length - 1];
    if (section.pair && last?.[0].section.pair) last.push({ section, index });
    else groups.push([{ section, index }]);
  });
  return groups;
}

function helpText(field: FormField, locked: boolean, error: string | undefined): string | undefined {
  if (error) return error;
  if (locked) return LOCKED_HELP;
  if (field.type === "datetime") return [field.help, "Giờ Việt Nam (GMT+7)."].filter(Boolean).join(" ");
  return field.help;
}

export function ContentEditor(props: ContentEditorProps) {
  const { moduleKey, moduleLabel, source, form, itemId, lockedFields, brandOptions, canEdit } = props;
  const selectOptions = props.selectOptions ?? {};
  const router = useRouter();
  const listHref = `/content/${moduleKey}`;
  const isNew = itemId === null;
  const fields = useMemo(() => form.sections.flatMap((s) => s.fields), [form]);

  const [values, setValues] = useState<FormValues>(props.initialValues);
  const [dirty, setDirty] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();

  const readOnly = !canEdit;
  const isDirty = dirty.size > 0;

  // Warn before closing the tab with unsaved edits.
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  function update(key: string, v: FormValue) {
    setValues((prev) => ({ ...prev, [key]: v }));
    setDirty((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
    setErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function applyUpdates(updates: Record<string, FormValue>) {
    for (const [key, v] of Object.entries(updates)) update(key, v);
  }

  // AI writing: forms with a block body (Tin tức), Sự kiện, and the text
  // fields of Giải pháp / Dịch vụ / Dự án.
  const bodyField = fields.find((f) => f.type === "blocks");
  const bodyValue = bodyField ? values[bodyField.key] : undefined;
  const body = Array.isArray(bodyValue) ? (bodyValue as ContentBlock[]) : [];
  const bodyHasContent = blocksHaveContent(body);

  const aiTextFields = !bodyField && isAiFillModule(moduleKey) ? aiFillFields(form, lockedFields) : [];
  let aiKind: "post" | "event" | "fields" | null = null;
  if (bodyField) aiKind = "post";
  else if (source === "events") aiKind = "event";
  else if (aiTextFields.length > 0) aiKind = "fields";
  const aiTarget: AiFieldsTarget | undefined =
    aiKind === "fields"
      ? {
          module: moduleKey,
          keys: aiTextFields.map((f) => f.key),
          labels: aiTextFields.map((f) => f.label),
          current: () =>
            Object.fromEntries(
              Object.entries(values).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].trim() !== "")
            ),
        }
      : undefined;
  const coverField = fields.find((f) => f.type === "image" && !lockedFields.includes(f.key));

  async function uploadCover(file: File) {
    if (!coverField) return;
    const fd = new FormData();
    fd.set("module", moduleKey);
    fd.set("file", file);
    const id = toast.loading("Đang tải ảnh bìa lên Wix Media…");
    const res = await uploadContentImageAction(fd);
    if (res.ok && res.id) {
      update(coverField.key, res.id);
      toast.success(`Đã đặt ${coverField.label.toLowerCase()}.`, { id });
    } else {
      toast.error(res.error ?? "Tải ảnh thất bại.", { id });
    }
  }

  function applyAi(result: AiResult, opts: AiApplyOptions) {
    if (result.kind === "post") applyAiDraft(result.draft, opts);
    else if (result.kind === "fields") {
      const allowed = new Set(aiTextFields.map((f) => f.key));
      for (const [key, v] of Object.entries(result.values)) {
        if (!v || !allowed.has(key)) continue;
        const now = values[key];
        if (!opts.overwrite && typeof now === "string" && now.trim()) continue;
        update(key, v);
      }
    } else {
      const keys = new Set(fields.map((f) => f.key));
      for (const [key, v] of Object.entries(result.fields)) if (v && keys.has(key)) update(key, v);
    }
    if (opts.coverFile) void uploadCover(opts.coverFile);
  }

  function applyAiDraft(draft: AiDraft, opts: AiApplyOptions) {
    if (!bodyField) return;
    const next =
      opts.mode === "append" && bodyHasContent
        ? [...body, { id: `${draft.blocks[0]?.id ?? "ai"}-gap`, kind: "spacer" as const }, ...draft.blocks]
        : draft.blocks;
    update(bodyField.key, next);
    if (opts.fillMeta) {
      const keys = new Set(fields.map((f) => f.key));
      if (draft.title && keys.has("title")) update("title", draft.title);
      if (draft.excerpt && keys.has("excerpt")) update("excerpt", draft.excerpt);
    }
  }

  // Draft-capable: Blog always; Events while new or still a draft.
  const draftable = form.capabilities.publish && (source === "blog" || isNew || props.status === "DRAFT");
  const saveLabel = !form.capabilities.publish ? "Lưu" : draftable ? "Lưu nháp" : "Lưu thay đổi";
  const showSavePublish = canEdit && draftable;

  function save(publish: boolean) {
    setFormError(null);
    const keys = isNew ? fields.map((f) => f.key) : [...dirty];
    if (!isNew && keys.length === 0 && !publish) {
      toast.info("Chưa có thay đổi nào.");
      return;
    }
    const check = convertFields(fields, values, keys);
    const invalid = Object.keys(check.errors);
    if (invalid.length > 0) {
      setErrors(check.errors);
      setFormError("Kiểm tra lại các trường được đánh dấu.");
      document.getElementById(fieldId(invalid[0]))?.focus();
      return;
    }
    startSave(async () => {
      const res = await saveContentAction({ module: moduleKey, id: itemId, values, dirty: keys, publish });
      if (!res.ok) {
        setErrors(res.fieldErrors ?? {});
        setFormError(res.error ?? "Lưu thất bại.");
        toast.error(res.error ?? "Lưu thất bại.");
        return;
      }
      setDirty(new Set());
      setErrors({});
      if (res.warning) toast.warning(res.warning, { duration: 15000 });
      else toast.success(publish ? "Đã lưu và public lên website." : isNew ? "Đã tạo mới." : "Đã lưu thay đổi.");
      if (isNew && res.id) router.replace(`${listHref}/${encodeURIComponent(res.id)}`);
      else router.refresh();
    });
  }

  const status = props.status ? (STATUS_TEXT[props.status] ?? { label: props.status, tone: MUTED_PILL }) : null;

  return (
    <form
      className="space-y-6"
      aria-busy={saving}
      onSubmit={(e) => {
        e.preventDefault();
        save(false);
      }}
    >
      {/* Status strip */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {isNew ? (
            <span className="font-medium">Tạo {moduleLabel.toLowerCase()} mới</span>
          ) : (
            <>
              {status && (
                <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium", status.tone)}>
                  {status.label}
                </span>
              )}
              {props.pendingChanges && (
                <span className="status-edited inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium">
                  Có thay đổi chưa public
                </span>
              )}
              <span className="text-muted-foreground" aria-live="polite">
                {isDirty ? `${dirty.size} trường chưa lưu` : "Không có thay đổi chưa lưu"}
              </span>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {aiKind && canEdit && (
            <AiWriteDialog
              kind={aiKind}
              target={aiTarget}
              hasContent={bodyHasContent}
              canSetCover={!!coverField}
              disabled={saving}
              onApply={applyAi}
            />
          )}
          {!isNew && itemId && (
            <ItemActions
              moduleKey={moduleKey}
              source={source}
              id={itemId}
              title={props.title}
              status={props.status}
              pendingChanges={props.pendingChanges}
              url={props.url}
              canEdit={canEdit}
              canPublish={form.capabilities.publish}
              canDelete={props.canDelete && form.capabilities.delete}
              afterDeleteHref={listHref}
              prominent
            />
          )}
        </div>
      </div>

      {(form.note || readOnly) && (
        <div className="flex items-start gap-3 rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          <div className="space-y-1">
            {readOnly && <p className="font-medium">Tài khoản của bạn chỉ có quyền xem.</p>}
            {form.note && <p className="text-muted-foreground">{form.note}</p>}
          </div>
        </div>
      )}

      {formError && (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm font-medium text-destructive">
          {formError}
        </div>
      )}

      {groupSections(form.sections).map((group) => {
        const renderSection = ({ section, index: si }: { section: FormSection; index: number }) => (
        <section key={section.title} aria-labelledby={`sec-${si}`} className="min-w-0 rounded-xl border border-border bg-card">
          <div className="flex min-h-13 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2 sm:px-6">
            <h2 id={`sec-${si}`} className="text-sm font-semibold">
              {section.title}
            </h2>
            {section.translateFrom && canEdit && (
              <TranslateButton translateFrom={section.translateFrom} values={values} disabled={saving} onApply={applyUpdates} />
            )}
          </div>
          <div className={cn("grid gap-5 p-4 sm:p-6", !section.pair && "md:grid-cols-2")}>
            {section.fields.map((field) => {
              const locked = lockedFields.includes(field.key);
              const disabled = readOnly || saving || locked;
              const error = errors[field.key];
              const help = helpText(field, locked, error);
              const helpId = help ? `${fieldId(field.key)}-help` : undefined;
              const v = values[field.key];
              const isGroup =
                field.type === "specs" || field.type === "faq" || field.type === "faqJson" || field.type === "blocks";
              const len = typeof v === "string" && field.maxLength ? v.length : null;

              let control: React.ReactNode;
              if (field.type === "boolean") {
                control = (
                  <div className="flex h-10 items-center gap-3">
                    <Switch
                      id={fieldId(field.key)}
                      checked={v === true}
                      disabled={disabled}
                      aria-describedby={helpId}
                      onCheckedChange={(c) => update(field.key, c)}
                    />
                    <span className="text-sm text-muted-foreground">{v === true ? "Bật" : "Tắt"}</span>
                  </div>
                );
              } else if (field.type === "image") {
                control = (
                  <ImageField
                    field={field}
                    value={typeof v === "string" ? v : ""}
                    onChange={(x) => update(field.key, x)}
                    disabled={disabled}
                    invalid={!!error}
                    describedBy={helpId}
                    moduleKey={moduleKey}
                  />
                );
              } else if (field.type === "brand") {
                const current = typeof v === "string" && v ? v : NO_BRAND;
                const known = current === NO_BRAND || brandOptions.some((b) => b.id === current);
                control = (
                  <Select value={current} disabled={disabled} onValueChange={(x) => update(field.key, x === NO_BRAND ? "" : x)}>
                    <SelectTrigger
                      id={fieldId(field.key)}
                      className="h-10 w-full"
                      aria-describedby={helpId}
                      aria-invalid={!!error || undefined}
                    >
                      <SelectValue placeholder="Chọn brand" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      <SelectItem value={NO_BRAND}>(Không chọn)</SelectItem>
                      {!known && <SelectItem value={current}>{current}</SelectItem>}
                      {brandOptions.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                );
              } else if (field.type === "select") {
                const choices = selectOptions[field.key] ?? [];
                const allowNone = !field.required;
                const current = typeof v === "string" && v ? v : allowNone ? NO_BRAND : "";
                const known = current === "" || current === NO_BRAND || choices.some((c) => c.id === current);
                control = (
                  <Select value={current} disabled={disabled} onValueChange={(x) => update(field.key, x === NO_BRAND ? "" : x)}>
                    <SelectTrigger
                      id={fieldId(field.key)}
                      className="h-10 w-full"
                      aria-describedby={helpId}
                      aria-invalid={!!error || undefined}
                    >
                      <SelectValue placeholder={`Chọn ${field.label.toLowerCase()}`} />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {allowNone && <SelectItem value={NO_BRAND}>{field.noneLabel ?? "(Không chọn)"}</SelectItem>}
                      {!known && <SelectItem value={current}>{current}</SelectItem>}
                      {choices.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                );
              } else if (field.type === "blocks") {
                control = (
                  <BlocksField
                    id={fieldId(field.key)}
                    value={Array.isArray(v) ? (v as ContentBlock[]) : []}
                    onChange={(x) => update(field.key, x)}
                    disabled={disabled}
                    invalid={!!error}
                    describedBy={helpId}
                    moduleKey={moduleKey}
                  />
                );
              } else if (field.type === "specs") {
                control = (
                  <SpecsField
                    field={field}
                    value={Array.isArray(v) ? (v as SpecRow[]) : []}
                    onChange={(x) => update(field.key, x)}
                    disabled={disabled}
                    invalid={!!error}
                  />
                );
              } else if (field.type === "faq" || field.type === "faqJson") {
                control = (
                  <FaqField
                    field={field}
                    value={Array.isArray(v) ? (v as FaqRow[]) : []}
                    onChange={(x) => update(field.key, x)}
                    disabled={disabled}
                    invalid={!!error}
                  />
                );
              } else {
                control = (
                  <TextField
                    field={field}
                    value={typeof v === "string" ? v : ""}
                    onChange={(x) => update(field.key, x)}
                    disabled={disabled}
                    invalid={!!error}
                    describedBy={helpId}
                  />
                );
              }

              return (
                <div
                  key={field.key}
                  className={cn("min-w-0 space-y-2", !section.pair && (field.wide || isGroup) && "md:col-span-2")}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    {isGroup ? (
                      <span className="text-sm font-medium">{field.label}</span>
                    ) : (
                      <Label htmlFor={fieldId(field.key)} className="text-sm font-medium">
                        {field.label}
                        {field.required && (
                          <span className="text-destructive" aria-hidden="true">
                            *
                          </span>
                        )}
                      </Label>
                    )}
                    {len !== null && (
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {len}/{field.maxLength}
                      </span>
                    )}
                  </div>
                  {control}
                  {help && (
                    <p
                      id={helpId}
                      className={cn("flex items-start gap-1.5 text-xs", error ? "font-medium text-destructive" : "text-muted-foreground")}
                    >
                      {locked && !error && <Lock className="mt-0.5 size-3 shrink-0" aria-hidden="true" />}
                      {help}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
        );
        return group.length > 1 ? (
          <div key={group[0].section.title} className="grid items-start gap-6 xl:grid-cols-2">
            {group.map(renderSection)}
          </div>
        ) : (
          renderSection(group[0])
        );
      })}

      {/* Action bar: stays in view above the mobile bottom navigation */}
      <div className="sticky bottom-[calc(var(--bottom-nav-h)+env(safe-area-inset-bottom,0px)+0.5rem)] z-30 md:bottom-4">
        <div className="flex flex-col-reverse gap-2 rounded-xl border border-border bg-card/95 p-3 shadow-lg shadow-black/5 backdrop-blur sm:flex-row sm:items-center sm:justify-between">
          <Button type="button" variant="ghost" className="h-10" asChild>
            <Link href={listHref}>{isDirty ? "Huỷ thay đổi" : "Quay lại danh sách"}</Link>
          </Button>
          {canEdit && (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                type="submit"
                variant={showSavePublish ? "outline" : "default"}
                disabled={saving}
                className="h-10 cursor-pointer"
              >
                {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Save className="size-4" aria-hidden="true" />}
                {saveLabel}
              </Button>
              {showSavePublish && (
                <Button type="button" disabled={saving} className="h-10 cursor-pointer" onClick={() => save(true)}>
                  {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Send className="size-4" aria-hidden="true" />}
                  Lưu &amp; Public
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </form>
  );
}
