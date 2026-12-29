import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { AlertTriangle, ChevronLeft, ChevronRight, ListChecks } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { PageHeader } from "@/components/layout/PageHeader";
import { ContentEditor } from "@/components/content/ContentEditor";
import { hasRole, requireUser } from "@/lib/auth/guard";
import { contentModuleHref, getContentModule, WEBSITE_URL } from "@/config/contentModules";
import { formFields, getContentForm, type FormField } from "@/config/contentForms";
import { listReferenceOptions, type ReferenceOption } from "@/lib/services/wixContent";
import {
  ContentWriteError,
  getEditableItem,
  listBrandOptions,
  newItemValues,
  type EditableItem,
} from "@/lib/services/wixContentWrite";

export const dynamic = "force-dynamic";

/** Path segment that opens the create form. */
const NEW_ID = "new";

/** Choices of every "select" field: its fixed options, or the items of its referenced collection. */
async function loadSelectOptions(fields: FormField[]): Promise<Record<string, ReferenceOption[]>> {
  const entries = await Promise.all(
    fields
      .filter((f) => f.type === "select")
      .map(async (f): Promise<[string, ReferenceOption[]]> => {
        if (f.options) return [f.key, f.options.map((o) => ({ id: o, label: o }))];
        if (!f.reference) return [f.key, []];
        try {
          return [f.key, await listReferenceOptions(f.reference)];
        } catch (err) {
          console.error(`[content] options of ${f.key} failed:`, (err as Error).message);
          return [f.key, []];
        }
      })
  );
  return Object.fromEntries(entries);
}

export async function generateMetadata(props: PageProps<"/content/[module]/[id]">): Promise<Metadata> {
  const { module, id } = await props.params;
  const mod = getContentModule(module);
  if (!mod) return { title: "Nội dung" };
  return { title: id === NEW_ID ? `Thêm ${mod.label.toLowerCase()}` : `Sửa ${mod.label.toLowerCase()}` };
}

export default async function ContentItemPage(props: PageProps<"/content/[module]/[id]">) {
  const user = await requireUser("viewer");
  const { module, id: rawId } = await props.params;
  const mod = getContentModule(module);
  const form = mod ? getContentForm(mod.key) : undefined;
  if (!mod || mod.status !== "live" || !form) notFound();

  const id = decodeURIComponent(rawId);
  const isNew = id === NEW_ID;
  const canEdit = hasRole(user, "editor");
  const canDelete = hasRole(user, "admin");
  if (isNew && (!canEdit || !form.capabilities.create)) notFound();

  let item: EditableItem | null = null;
  let loadError: string | null = null;
  if (!isNew) {
    try {
      item = await getEditableItem(mod, id, WEBSITE_URL);
    } catch (err) {
      if (err instanceof ContentWriteError && /Không tìm thấy/.test(err.message)) notFound();
      console.error(`[content/${mod.key}/${id}] load failed:`, (err as Error).message);
      loadError = err instanceof ContentWriteError ? err.message : "Không tải được dữ liệu từ Wix.";
    }
  }

  const needsBrands = formFields(form).some((f) => f.type === "brand");
  const [brandOptions, selectOptions] = await Promise.all([
    needsBrands
      ? listBrandOptions().catch((err: Error) => {
          console.error("[content] brand options failed:", err.message);
          return [];
        })
      : Promise.resolve([]),
    loadSelectOptions(formFields(form)),
  ]);

  // "Thêm" from a filtered list (?dichVu=…&phan=…) starts the new item in that place.
  let initialValues = item?.values ?? null;
  if (isNew) {
    const sp = await props.searchParams;
    initialValues = newItemValues(mod);
    for (const f of formFields(form)) {
      if (f.type !== "select") continue;
      const raw = sp[f.key];
      const value = Array.isArray(raw) ? raw[0] : raw;
      if (value && selectOptions[f.key]?.some((o) => o.id === value)) initialValues[f.key] = value;
    }
  }

  const Icon = mod.icon;
  const listHref = contentModuleHref(mod.key);
  const heading = isNew ? `Thêm ${mod.label.toLowerCase()}` : item?.title || `Sửa ${mod.label.toLowerCase()}`;

  return (
    <DashboardLayout>
      <div>
        <Link
          href={listHref}
          className="inline-flex min-h-9 items-center gap-1 rounded-md text-sm font-medium text-muted-foreground transition-colors duration-150 hover:text-primary"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
          {mod.label}
        </Link>
      </div>
      <PageHeader title={heading} description={isNew ? mod.description : undefined} icon={<Icon className="size-5" />} />

      {mod.children && item && (
        <Link
          href={`${contentModuleHref(mod.children.module)}?f_${mod.children.field}=${encodeURIComponent(item.id)}`}
          className="inline-flex min-h-10 w-fit items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium transition-colors duration-150 hover:border-primary/40 hover:bg-primary/5 hover:text-primary"
        >
          <ListChecks className="size-4" aria-hidden="true" />
          {mod.children.label}
          <ChevronRight className="size-4" aria-hidden="true" />
        </Link>
      )}

      {loadError ? (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-card p-6 text-sm">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
          <div>
            <p className="font-semibold">Không mở được mục này.</p>
            <p className="mt-1 text-muted-foreground">{loadError}</p>
          </div>
        </div>
      ) : (
        <ContentEditor
          key={item?.id ?? NEW_ID}
          moduleKey={mod.key}
          moduleLabel={mod.label}
          source={mod.source}
          form={form}
          itemId={item?.id ?? null}
          title={item?.title ?? ""}
          initialValues={initialValues ?? newItemValues(mod)}
          status={item?.status ?? null}
          pendingChanges={item?.hasUnpublishedChanges}
          lockedFields={item?.lockedFields ?? []}
          url={item?.url ?? null}
          brandOptions={brandOptions}
          selectOptions={selectOptions}
          canEdit={canEdit && form.capabilities.update}
          canDelete={canDelete}
        />
      )}
    </DashboardLayout>
  );
}
