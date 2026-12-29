"use server";

/**
 * Server actions of the content editor (src/app/content/[module]):
 * create / update / delete items and change Blog / Events publish state.
 *
 * Roles: editor saves and publishes; deleting needs admin, because a deleted
 * CMS item cannot be restored from this app.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AuthError, requireUser } from "@/lib/auth/guard";
import { getContentModule, type ContentModule } from "@/config/contentModules";
import { ContentWriteError, changePublishState, deleteItem, saveItem } from "@/lib/services/wixContentWrite";
import { uploadToWixMedia } from "@/lib/services/wixCms";
import type { FormValues } from "@/lib/utils/contentValues";

export interface ContentActionResult {
  ok: boolean;
  id?: string;
  /** Saved, but something needs attention (e.g. the English post could not be created). */
  warning?: string;
  error?: string;
  fieldErrors?: Record<string, string>;
}

const moduleKey = z.string().min(1).max(40);
const itemId = z.string().min(1).max(200);

const specRow = z.object({ label: z.string().max(2000), value: z.string().max(5000) });
const faqRow = z.object({ question: z.string().max(2000), answer: z.string().max(10000) });
/** Blog content block (see ContentBlock in contentValues.ts); `raw` is the original Ricos node, written back as is. */
const contentBlock = z.object({
  id: z.string().max(100),
  kind: z.enum(["paragraph", "heading", "image", "spacer", "embed"]),
  text: z.string().max(20_000).optional(),
  level: z.number().int().min(1).max(6).optional(),
  image: z.string().max(2000).optional(),
  caption: z.string().max(1000).optional(),
  alt: z.string().max(1000).optional(),
  label: z.string().max(200).optional(),
  preview: z.string().max(1000).optional(),
  formatted: z.boolean().optional(),
  raw: z.unknown().optional(),
  orig: z.string().max(30_000).optional(),
});
const formValue = z.union([
  z.string().max(200_000),
  z.boolean(),
  z.array(specRow).max(500),
  z.array(faqRow).max(200),
  z.array(contentBlock).max(1000),
]);

const saveInput = z.object({
  module: moduleKey,
  id: itemId.nullable(),
  values: z.record(z.string().max(100), formValue),
  dirty: z.array(z.string().max(100)).max(100),
  publish: z.boolean(),
});

const publishInput = z.object({
  module: moduleKey,
  id: itemId,
  action: z.enum(["publish", "unpublish", "cancel"]),
});

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** Media Manager folder of images uploaded from each editor. */
const UPLOAD_FOLDERS: Record<string, string> = {
  products: "product_image",
  brands: "Brand/Logo",
  news: "Content/News",
  solutions: "Content/Solutions",
  fields: "Content/Fields",
  services: "Content/Services",
  projects: "Content/Projects",
  events: "Content/Events",
};

function liveModule(key: string): ContentModule {
  const mod = getContentModule(key);
  if (!mod || mod.status !== "live") throw new ContentWriteError("Không tìm thấy mục nội dung.");
  return mod;
}

function failure(err: unknown): ContentActionResult {
  if (err instanceof AuthError) return { ok: false, error: err.message };
  if (err instanceof ContentWriteError) return { ok: false, error: err.message, fieldErrors: err.fieldErrors };
  if (err instanceof z.ZodError) return { ok: false, error: "Dữ liệu gửi lên không hợp lệ." };
  console.error("[content action]", err);
  return { ok: false, error: "Có lỗi khi lưu lên Wix. Thử lại sau." };
}

function refresh(mod: ContentModule, id?: string) {
  revalidatePath(`/content/${mod.key}`);
  if (id) revalidatePath(`/content/${mod.key}/${id}`);
  revalidatePath("/");
}

export async function saveContentAction(input: {
  module: string;
  id: string | null;
  values: FormValues;
  dirty: string[];
  publish: boolean;
}): Promise<ContentActionResult> {
  try {
    await requireUser("editor");
    const data = saveInput.parse(input);
    const mod = liveModule(data.module);
    const { id, warning } = await saveItem(mod, data.id, data.values as FormValues, data.dirty, data.publish);
    refresh(mod, id);
    return { ok: true, id, warning };
  } catch (err) {
    return failure(err);
  }
}

export async function deleteContentAction(input: { module: string; id: string }): Promise<ContentActionResult> {
  try {
    await requireUser("admin");
    const data = z.object({ module: moduleKey, id: itemId }).parse(input);
    const mod = liveModule(data.module);
    await deleteItem(mod, data.id);
    refresh(mod);
    return { ok: true };
  } catch (err) {
    return failure(err);
  }
}

export async function publishContentAction(input: {
  module: string;
  id: string;
  action: "publish" | "unpublish" | "cancel";
}): Promise<ContentActionResult> {
  try {
    await requireUser("editor");
    const data = publishInput.parse(input);
    const mod = liveModule(data.module);
    await changePublishState(mod, data.id, data.action);
    refresh(mod, data.id);
    return { ok: true, id: data.id };
  } catch (err) {
    return failure(err);
  }
}

/** Uploads one image to Wix Media; returns its wix:image:// value in `id`. */
export async function uploadContentImageAction(formData: FormData): Promise<ContentActionResult> {
  try {
    await requireUser("editor");
    const mod = liveModule(moduleKey.parse(formData.get("module")));
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) throw new ContentWriteError("Chưa chọn ảnh.");
    if (!IMAGE_TYPES.has(file.type)) throw new ContentWriteError("Chỉ nhận ảnh JPG, PNG, WebP hoặc GIF.");
    if (file.size > MAX_IMAGE_BYTES) throw new ContentWriteError("Ảnh tối đa 8 MB.");
    const buffer = Buffer.from(await file.arrayBuffer());
    const { wixUrl } = await uploadToWixMedia(buffer, file.name, file.type, UPLOAD_FOLDERS[mod.key] ?? "Content");
    return { ok: true, id: wixUrl };
  } catch (err) {
    return failure(err);
  }
}
