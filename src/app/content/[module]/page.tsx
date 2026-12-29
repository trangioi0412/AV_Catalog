import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ExternalLink, Search, ImageOff, ChevronLeft, ChevronRight, Wrench, Clock, AlertTriangle, Plus, Info } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { hasRole, requireUser } from "@/lib/auth/guard";
import { getContentModule, contentModuleHref, FILTER_NONE, WEBSITE_URL, type ContentModule } from "@/config/contentModules";
import { getContentForm } from "@/config/contentForms";
import {
  listContentItems,
  listReferenceOptions,
  wixDashboardUrl,
  type ContentPage,
  type ContentRow,
} from "@/lib/services/wixContent";
import { ItemActions } from "@/components/content/ItemActions";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

export async function generateMetadata(props: PageProps<"/content/[module]">): Promise<Metadata> {
  const mod = getContentModule((await props.params).module);
  return { title: mod?.label ?? "Nội dung" };
}

function firstParam(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

const dateFmt = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "Asia/Ho_Chi_Minh",
});

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : dateFmt.format(d);
}

const MUTED_PILL = "bg-muted text-muted-foreground border-border";

/** Wix Events / Blog status → Vietnamese label + tone. */
const STATUS_LABELS: Record<string, { label: string; tone: string }> = {
  PUBLISHED: { label: "Đã xuất bản", tone: "status-valid" },
  UNPUBLISHED: { label: "Nháp", tone: "status-warning" },
  SCHEDULED: { label: "Đã lên lịch", tone: "status-edited" },
  UPCOMING: { label: "Sắp diễn ra", tone: "status-edited" },
  STARTED: { label: "Đang diễn ra", tone: "status-valid" },
  ENDED: { label: "Đã kết thúc", tone: MUTED_PILL },
  CANCELED: { label: "Đã huỷ", tone: "status-error" },
  DRAFT: { label: "Nháp", tone: "status-warning" },
};

function Pill({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap", className)}>
      {children}
    </span>
  );
}

function StatusPill({ row }: { row: ContentRow }) {
  if (row.active === false) return <Pill className="status-warning">Ẩn</Pill>;
  if (!row.status) return null;
  const s = STATUS_LABELS[row.status] ?? { label: row.status, tone: MUTED_PILL };
  return (
    <>
      <Pill className={s.tone}>{s.label}</Pill>
      {row.pendingChanges && <Pill className="status-edited">Có thay đổi chưa public</Pill>}
    </>
  );
}

function Thumb({ row }: { row: ContentRow }) {
  return (
    <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
      {row.image ? (
        // Wix CDN thumbnails are already sized (160×160); next/image adds nothing here.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={row.image} alt={row.title} width={48} height={48} loading="lazy" className="size-full bg-white object-contain" />
      ) : (
        <ImageOff className="size-4 text-muted-foreground" aria-hidden="true" />
      )}
    </div>
  );
}

/** URL param of a list filter. */
const filterParam = (field: string) => `f_${field}`;

function pageHref(mod: ContentModule, page: number, q: string, filters: Record<string, string> = {}): string {
  const sp = new URLSearchParams();
  if (q) sp.set("q", q);
  for (const [field, value] of Object.entries(filters)) sp.set(filterParam(field), value);
  if (page > 1) sp.set("page", String(page));
  const qs = sp.toString();
  return `${contentModuleHref(mod.key)}${qs ? `?${qs}` : ""}`;
}

function ComingSoon({ mod }: { mod: ContentModule }) {
  const Icon = mod.icon;
  return (
    <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-16 text-center">
      <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <Icon className="size-6" aria-hidden="true" />
      </div>
      <h2 className="text-lg font-semibold">Mục {mod.label} đang được phát triển</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
        Dữ liệu vẫn nằm trong collection <code className="font-mono text-xs">{mod.collectionId}</code> trên Wix.
        Màn hình quản lý sẽ được mở trong bản cập nhật sau.
      </p>
    </div>
  );
}

function PagerButton({ href, rel, children }: { href: string | null; rel: "prev" | "next"; children: React.ReactNode }) {
  if (!href) {
    return (
      <Button variant="outline" size="sm" disabled>
        {children}
      </Button>
    );
  }
  return (
    <Button variant="outline" size="sm" asChild>
      <Link href={href} rel={rel}>
        {children}
      </Link>
    </Button>
  );
}

export default async function ContentModulePage(props: PageProps<"/content/[module]">) {
  const user = await requireUser("viewer");
  const mod = getContentModule((await props.params).module);
  if (!mod) notFound();
  const form = mod.status === "live" ? getContentForm(mod.key) : undefined;
  const canEdit = hasRole(user, "editor");
  const canDelete = hasRole(user, "admin") && !!form?.capabilities.delete;
  const canCreate = canEdit && !!form?.capabilities.create;

  const sp = await props.searchParams;
  const q = firstParam(sp.q).trim().slice(0, 100);
  const page = Math.max(1, Number.parseInt(firstParam(sp.page), 10) || 1);
  const dashboardUrl = wixDashboardUrl(mod);
  const parent = mod.parent ? getContentModule(mod.parent) : undefined;
  const Icon = mod.icon;

  // Dropdown filters: options, and the active values (only values the dropdown offers).
  const filterDefs = mod.status === "live" ? (mod.filters ?? []) : [];
  const filterOptions = await Promise.all(
    filterDefs.map(async (f): Promise<{ id: string; label: string }[]> => {
      const opts = f.options
        ? f.options.map((o) => ({ id: o, label: o }))
        : f.ref
          ? await listReferenceOptions(f.ref).catch((err: Error) => {
              console.error(`[content/${mod.key}] filter ${f.field} options failed:`, err.message);
              return [];
            })
          : [];
      return f.noneLabel ? [{ id: FILTER_NONE, label: f.noneLabel }, ...opts] : opts;
    })
  );
  const filters: Record<string, string> = {};
  filterDefs.forEach((f, i) => {
    const value = firstParam(sp[filterParam(f.field)]);
    if (value && filterOptions[i].some((o) => o.id === value)) filters[f.field] = value;
  });
  const filtered = !!q || Object.keys(filters).length > 0;
  // "Thêm" from a filtered list starts the new item in the filtered place.
  const newParams = new URLSearchParams(Object.entries(filters).filter(([, v]) => v !== FILTER_NONE));
  const newHref = `${contentModuleHref(mod.key)}/new${newParams.size > 0 ? `?${newParams}` : ""}`;

  let data: ContentPage | null = null;
  let loadError = false;
  if (mod.status === "live") {
    try {
      data = await listContentItems(mod, { search: q, filters, page, pageSize: PAGE_SIZE, websiteUrl: WEBSITE_URL });
    } catch (err) {
      console.error(`[content/${mod.key}] list failed:`, (err as Error).message);
      loadError = true;
    }
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const columns = mod.columns ?? [];
  const dateLabel = mod.source === "events" ? "Ngày diễn ra" : mod.source === "blog" ? "Sửa lần cuối" : mod.fields.date ? "Ngày đăng" : "Cập nhật";

  return (
    <DashboardLayout>
      {parent && (
        <div>
          <Link
            href={contentModuleHref(parent.key)}
            className="inline-flex min-h-9 items-center gap-1 rounded-md text-sm font-medium text-muted-foreground transition-colors duration-150 hover:text-primary"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
            {parent.label}
          </Link>
        </div>
      )}
      <PageHeader
        title={mod.label}
        description={mod.description}
        icon={<Icon className="size-5" />}
        actions={
          <>
            {mod.sitePath && (
              <Button variant="outline" asChild>
                <a href={`${WEBSITE_URL}${mod.sitePath}`} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="size-4" aria-hidden="true" />
                  Xem trên website
                </a>
              </Button>
            )}
            {dashboardUrl && (
              <Button variant="outline" asChild>
                <a href={dashboardUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="size-4" aria-hidden="true" />
                  Mở trên Wix
                </a>
              </Button>
            )}
            {canCreate && (
              <Button asChild>
                <Link href={newHref}>
                  <Plus className="size-4" aria-hidden="true" />
                  Thêm {mod.label.toLowerCase()}
                </Link>
              </Button>
            )}
          </>
        }
      />

      {/* Tools of this app that work on this area */}
      {mod.tools && mod.tools.length > 0 && (
        <section aria-labelledby="tools-heading" className="rounded-xl border border-border bg-card p-4">
          <h2 id="tools-heading" className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Wrench className="size-4 text-primary" aria-hidden="true" />
            Chức năng {mod.label.toLowerCase()}
          </h2>
          <div className="flex flex-wrap gap-2">
            {mod.tools.map((t) => (
              <Link
                key={t.href}
                href={t.href}
                className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-3 text-sm font-medium transition-colors duration-150 hover:border-primary/40 hover:bg-primary/5 hover:text-primary"
              >
                <t.icon className="size-4" aria-hidden="true" />
                {t.label}
              </Link>
            ))}
          </div>
        </section>
      )}

      {mod.status === "soon" ? (
        <ComingSoon mod={mod} />
      ) : (
        <section aria-label={`Danh sách ${mod.label}`} className="overflow-hidden rounded-xl border border-border bg-card">
          {/* Toolbar */}
          <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
            <form
              action={contentModuleHref(mod.key)}
              method="get"
              role="search"
              className={cn("flex w-full flex-wrap gap-2", filterDefs.length > 0 ? "lg:max-w-4xl" : "sm:max-w-md")}
            >
              {filterDefs.map((f, i) => (
                <div key={f.field} className="min-w-[180px] flex-1 sm:flex-none">
                  <label htmlFor={`filter-${f.field}`} className="sr-only">
                    {f.label}
                  </label>
                  <select
                    id={`filter-${f.field}`}
                    name={filterParam(f.field)}
                    defaultValue={filters[f.field] ?? ""}
                    className="h-10 w-full cursor-pointer rounded-md border border-input bg-background px-3 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none sm:w-56"
                  >
                    <option value="">Tất cả {f.label.toLowerCase()}</option>
                    {filterOptions[i].map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
              <label htmlFor="content-search" className="sr-only">
                Tìm {mod.label.toLowerCase()}
              </label>
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input id="content-search" name="q" defaultValue={q} placeholder="Tìm theo tên…" className="h-10 pl-9" />
              </div>
              <Button type="submit" variant="secondary" className="h-10">
                Tìm
              </Button>
            </form>
            {data && (
              <p className="text-sm text-muted-foreground" aria-live="polite">
                {filtered ? (
                  <>
                    <span className="font-semibold text-foreground">{data.total.toLocaleString("vi-VN")}</span> kết quả
                    {q ? ` cho “${q}”` : ""} ·{" "}
                    <Link href={contentModuleHref(mod.key)} className="text-primary underline-offset-4 hover:underline">
                      Xoá lọc
                    </Link>
                  </>
                ) : (
                  <>
                    Tổng <span className="font-semibold text-foreground">{data.total.toLocaleString("vi-VN")}</span> mục
                  </>
                )}
              </p>
            )}
          </div>

          {data?.notice && (
            <div className="flex items-start gap-3 border-b border-border bg-primary/5 px-4 py-3 text-sm" role="status">
              <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <p className="text-muted-foreground">{data.notice}</p>
            </div>
          )}

          {loadError && (
            <div className="flex items-start gap-3 p-6 text-sm" role="alert">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
              <div>
                <p className="font-semibold">Không tải được dữ liệu từ Wix.</p>
                <p className="mt-1 text-muted-foreground">Kiểm tra WIX_API_KEY / WIX_SITE_ID hoặc thử lại sau. Chi tiết trong log server.</p>
              </div>
            </div>
          )}

          {data && data.rows.length === 0 && (
            <div className="px-6 py-14 text-center text-sm text-muted-foreground">
              {filtered ? "Không có mục nào khớp bộ lọc." : "Chưa có dữ liệu."}
            </div>
          )}

          {data && data.rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-3">Tên</th>
                    {columns.map((c) => (
                      <th key={c.field} scope="col" className="hidden px-4 py-3 lg:table-cell">
                        {c.label}
                      </th>
                    ))}
                    <th scope="col" className="hidden px-4 py-3 md:table-cell">{dateLabel}</th>
                    <th scope="col" className="px-4 py-3 text-right">
                      <span className="sr-only">Thao tác</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.rows.map((row) => (
                    <tr key={row.id} className="transition-colors duration-150 hover:bg-muted/40">
                      <td className="px-4 py-3">
                        <div className="flex min-w-0 items-center gap-3">
                          {mod.fields.image && <Thumb row={row} />}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              {form ? (
                                <Link
                                  href={`${contentModuleHref(mod.key)}/${encodeURIComponent(row.id)}`}
                                  className="line-clamp-1 font-medium leading-snug underline-offset-4 hover:text-primary hover:underline"
                                >
                                  {row.title}
                                </Link>
                              ) : (
                                <p className="line-clamp-1 font-medium leading-snug">{row.title}</p>
                              )}
                              <StatusPill row={row} />
                            </div>
                            {row.subtitle && (
                              <p className="mt-0.5 line-clamp-1 max-w-xl text-xs text-muted-foreground">{row.subtitle}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      {columns.map((c) => (
                        <td key={c.field} className="hidden max-w-[220px] px-4 py-3 text-muted-foreground lg:table-cell">
                          <span className="line-clamp-2">{row.columns[c.field] || "—"}</span>
                        </td>
                      ))}
                      <td className="hidden whitespace-nowrap px-4 py-3 text-muted-foreground md:table-cell">
                        <span className="inline-flex items-center gap-1.5">
                          <Clock className="size-3.5" aria-hidden="true" />
                          {formatDate(row.date)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {form ? (
                          <ItemActions
                            moduleKey={mod.key}
                            source={mod.source}
                            id={row.id}
                            title={row.title}
                            status={row.status}
                            pendingChanges={row.pendingChanges}
                            url={row.url}
                            editHref={`${contentModuleHref(mod.key)}/${encodeURIComponent(row.id)}`}
                            canEdit={canEdit && form.capabilities.update}
                            canPublish={form.capabilities.publish}
                            canDelete={canDelete}
                          />
                        ) : (
                          row.url && (
                            <Button variant="ghost" size="sm" asChild>
                              <a href={row.url} target="_blank" rel="noopener noreferrer" aria-label={`Xem “${row.title}” trên website`}>
                                <ExternalLink className="size-4" aria-hidden="true" />
                                <span className="hidden sm:inline">Xem</span>
                              </a>
                            </Button>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data && totalPages > 1 && (
            <nav aria-label="Phân trang" className="flex items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm">
              <span className="text-muted-foreground">
                Trang <span className="font-semibold text-foreground">{page}</span> / {totalPages}
              </span>
              <div className="flex gap-2">
                <PagerButton href={page > 1 ? pageHref(mod, page - 1, q, filters) : null} rel="prev">
                  <ChevronLeft className="size-4" aria-hidden="true" />
                  Trước
                </PagerButton>
                <PagerButton href={page < totalPages ? pageHref(mod, page + 1, q, filters) : null} rel="next">
                  Sau
                  <ChevronRight className="size-4" aria-hidden="true" />
                </PagerButton>
              </div>
            </nav>
          )}
        </section>
      )}
    </DashboardLayout>
  );
}
