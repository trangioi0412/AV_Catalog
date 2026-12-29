import React from "react";
import Link from "next/link";
import {
  Clock,
  RefreshCw,
  ChevronRight,
  LayoutDashboard,
  GitCompare,
  ImageIcon,
  FileText,
  Building2,
  Package,
  Inbox,
  CheckCircle2,
  XCircle,
  Ban,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { PageHeader } from "@/components/layout/PageHeader";
import { getDashboardStatsAction, refreshDashboardStatsAction } from "@/app/actions/discovery";
import { Button } from "@/components/ui/button";
import { CmsProductsPopupTrigger } from "@/components/data/CmsProductsPopupTrigger";
import { ImageSearchToggle } from "@/components/data/ImageSearchToggle";
import { requireUser } from "@/lib/auth/guard";
import { listSheetBrandsVsCms, type SheetBrandStatus } from "@/lib/services/dataCrawlerNewBrands";
import { getContentCounts } from "@/lib/services/wixContent";
import { CONTENT_MODULES, contentModuleHref } from "@/config/contentModules";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/** Google Sheet + Wix reads can fail independently of the CMS stats. */
async function loadSheetBrands(): Promise<SheetBrandStatus[] | null> {
  try {
    return await listSheetBrandsVsCms();
  } catch (err) {
    console.error("[Dashboard] brand tabs vs CMS failed:", err);
    return null;
  }
}

const dateFmt = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Ho_Chi_Minh",
});

function formatDate(iso: string): string {
  if (!iso) return "Chưa có";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : dateFmt.format(d);
}

function pct(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

// ─── Building blocks ───────────────────────────────────────────────────────

function SectionTitle({ id, children, action }: { id?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 id={id} className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
        {children}
      </h2>
      {action}
    </div>
  );
}

function Panel({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("rounded-xl border border-border bg-card p-5 shadow-xs", className)}>{children}</div>;
}

/** Coverage tile: big number, share of total and a bar. */
function CoverageTile({
  icon: Icon,
  label,
  value,
  total,
  missingLabel,
  children,
}: {
  icon: LucideIcon;
  label: string;
  value: number;
  total: number;
  missingLabel: string;
  children?: React.ReactNode;
}) {
  const p = pct(value, total);
  return (
    <Panel className="flex flex-col gap-4">
      <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
        <Icon className="size-4 text-primary" aria-hidden="true" />
        {label}
      </div>
      <div>
        <div className="flex items-baseline gap-2">
          <span className="text-3xl font-bold tabular-nums">{value.toLocaleString("vi-VN")}</span>
          <span className="text-sm text-muted-foreground">/ {total.toLocaleString("vi-VN")}</span>
          <span className="ml-auto text-sm font-semibold tabular-nums text-primary">{p}%</span>
        </div>
        <div
          className="mt-3 h-2 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuenow={p}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${label}: ${p}%`}
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${p}%` }} />
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {missingLabel}:{" "}
          <span className="font-semibold text-amber-700 dark:text-amber-400">{(total - value).toLocaleString("vi-VN")}</span>
        </p>
      </div>
      {children && <div className="mt-auto flex flex-wrap gap-2 border-t border-border pt-4">{children}</div>}
    </Panel>
  );
}

function MiniStat({
  icon: Icon,
  label,
  value,
  hint,
  tone,
}: {
  icon: LucideIcon;
  label: string;
  value: number;
  hint: string;
  tone: string;
}) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-border bg-background p-4">
      <div className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", tone)}>
        <Icon className="size-4" aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="text-xl font-bold tabular-nums">{value.toLocaleString("vi-VN")}</p>
        <p className="truncate text-xs text-muted-foreground">{hint}</p>
      </div>
    </div>
  );
}

// ─── Page ──────────────────────────────────────────────────────────────────

export default async function OverviewDashboardPage() {
  await requireUser("viewer");
  // Product/brand lists are not fetched here: the CMS popups load them on
  // demand (getCmsPopupDataAction), keeping them out of the page payload.
  const [stats, sheetBrands, counts] = await Promise.all([
    getDashboardStatsAction(),
    loadSheetBrands(),
    getContentCounts(),
  ]);
  const newBrands = sheetBrands?.filter((b) => !b.inCms) ?? [];
  const sheetProductCount = sheetBrands?.reduce((n, b) => n + b.productCount, 0) ?? 0;
  const docsCount = stats.productsWithDocumentsCount ?? 0;

  async function handleRefresh() {
    "use server";
    await refreshDashboardStatsAction();
  }

  return (
    <DashboardLayout>
      <PageHeader
        title="Tổng quan"
        description="Nội dung website AVS-TEK trên Wix và tình trạng dữ liệu sản phẩm."
        icon={<LayoutDashboard className="size-5" />}
        actions={
          <form action={handleRefresh}>
            <Button type="submit" variant="outline" className="gap-2">
              <RefreshCw className="size-4" aria-hidden="true" />
              Làm mới số liệu
            </Button>
          </form>
        }
      />

      {/* ── Website content areas ─────────────────────────────────────── */}
      <section aria-labelledby="modules-heading">
        <SectionTitle id="modules-heading">Nội dung website</SectionTitle>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          {CONTENT_MODULES.filter((m) => !m.parent).map((m) => {
            const count = counts[m.key];
            const soon = m.status === "soon";
            return (
              <Link
                key={m.key}
                href={contentModuleHref(m.key)}
                className={cn(
                  "group flex cursor-pointer flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs transition-[border-color,box-shadow] duration-200 hover:border-primary/40 hover:shadow-md hover:shadow-primary/5",
                  soon && "border-dashed bg-card/60"
                )}
              >
                <div className="flex items-center justify-between">
                  <div
                    className={cn(
                      "flex size-9 items-center justify-center rounded-lg",
                      soon ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary"
                    )}
                  >
                    <m.icon className="size-[18px]" aria-hidden="true" />
                  </div>
                  {soon ? (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">Sắp có</span>
                  ) : (
                    <ChevronRight
                      className="size-4 text-muted-foreground transition-colors duration-150 group-hover:text-primary"
                      aria-hidden="true"
                    />
                  )}
                </div>
                <div>
                  <p className="text-2xl font-bold tabular-nums">{count == null ? "—" : count.toLocaleString("vi-VN")}</p>
                  <p className="text-sm font-medium text-muted-foreground">{m.label}</p>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* ── Product data health ───────────────────────────────────────── */}
      <section aria-labelledby="health-heading">
        <SectionTitle id="health-heading">Chất lượng dữ liệu sản phẩm</SectionTitle>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Panel className="flex flex-col gap-4">
            <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Package className="size-4 text-primary" aria-hidden="true" />
              Sản phẩm &amp; brand trên CMS
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-3xl font-bold tabular-nums">{stats.totalProducts.toLocaleString("vi-VN")}</p>
                <p className="text-xs text-muted-foreground">sản phẩm</p>
              </div>
              <div>
                <p className="text-3xl font-bold tabular-nums">{stats.totalBrands.toLocaleString("vi-VN")}</p>
                <p className="text-xs text-muted-foreground">brand</p>
              </div>
            </div>
            <div className="mt-auto flex flex-wrap gap-2 border-t border-border pt-4">
              <CmsProductsPopupTrigger />
            </div>
          </Panel>

          <CoverageTile
            icon={ImageIcon}
            label="Sản phẩm có hình ảnh"
            value={stats.productsWithImagesCount}
            total={stats.totalProducts}
            missingLabel="Chưa có ảnh"
          >
            <CmsProductsPopupTrigger showOnlyWithImages triggerLabel="Đã có ảnh" />
            <CmsProductsPopupTrigger showOnlyNoImages triggerLabel="Thiếu ảnh" />
          </CoverageTile>

          <CoverageTile
            icon={FileText}
            label="Sản phẩm có tài liệu"
            value={docsCount}
            total={stats.totalProducts}
            missingLabel="Chưa có tài liệu"
          >
            <CmsProductsPopupTrigger showOnlyWithDocuments triggerLabel="Đã có tài liệu" />
            <CmsProductsPopupTrigger showOnlyNoDocuments triggerLabel="Thiếu tài liệu" />
          </CoverageTile>
        </div>
      </section>

      {/* ── DataCrawler pipeline + activity ───────────────────────────── */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <section aria-labelledby="pipeline-heading" className="xl:col-span-2">
          <SectionTitle
            id="pipeline-heading"
            action={
              <Button variant="link" size="sm" asChild className="h-auto p-0">
                <Link href="/admin/discovery">
                  Upload SP mới <ChevronRight className="size-3.5" aria-hidden="true" />
                </Link>
              </Button>
            }
          >
            DataCrawler · Excel so với CMS
          </SectionTitle>
          <Panel className="space-y-5">
            {sheetBrands === null ? (
              <p className="text-sm text-muted-foreground">Không đọc được Google Sheet hoặc Wix brand. Xem log server.</p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <MiniStat
                  icon={Building2}
                  label="Hãng trên Excel"
                  value={sheetBrands.length}
                  hint={`${sheetProductCount.toLocaleString("vi-VN")} sản phẩm đã crawl`}
                  tone="bg-primary/10 text-primary"
                />
                <Link
                  href="/admin/new-brands"
                  className="group flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-background p-4 transition-colors duration-150 hover:border-primary/40"
                >
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-400">
                    <Sparkles className="size-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-muted-foreground">Hãng mới (chưa có trên CMS)</p>
                    <p className="text-xl font-bold tabular-nums">{newBrands.length}</p>
                    <p className="truncate text-xs text-muted-foreground" title={newBrands.map((b) => b.brandName).join(", ")}>
                      {newBrands.length ? newBrands.map((b) => b.brandName).join(", ") : "Mọi hãng đã có trên CMS"}
                    </p>
                  </div>
                  <ChevronRight className="size-4 self-center text-muted-foreground group-hover:text-primary" aria-hidden="true" />
                </Link>
              </div>
            )}

            <div>
              <p className="mb-2 text-xs font-semibold text-muted-foreground">Hàng đợi Product_New (quét Discovery)</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <MiniStat icon={Inbox} label="Chờ duyệt" value={stats.pendingCount} hint="Trong sheet Product_New" tone="bg-primary/10 text-primary" />
                <MiniStat icon={CheckCircle2} label="Đã duyệt" value={stats.approvedCount} hint="Đã đồng bộ lên CMS" tone="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" />
                <MiniStat icon={XCircle} label="Từ chối" value={stats.rejectedCount} hint="Chuyển sang Product_Delete" tone="bg-red-500/10 text-red-700 dark:text-red-400" />
                <MiniStat icon={Ban} label="Danh sách chặn" value={stats.deletedProductCount} hint="Tổng dòng Product_Delete" tone="bg-muted text-muted-foreground" />
              </div>
            </div>
          </Panel>
        </section>

        <section aria-labelledby="activity-heading">
          <SectionTitle id="activity-heading">Hoạt động gần đây</SectionTitle>
          <div className="space-y-4">
            <Panel className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-400">
                  <Clock className="size-4" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Lần quét tự động gần nhất</p>
                  <p className="text-sm font-semibold">{formatDate(stats.lastScan)}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                  <GitCompare className="size-4" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Lần đồng bộ CMS gần nhất (duyệt)</p>
                  <p className="text-sm font-semibold">{formatDate(stats.lastSync)}</p>
                </div>
              </div>
            </Panel>
            <ImageSearchToggle initialEnabled={!!stats.isImageSearchEnabled} />
          </div>
        </section>
      </div>
    </DashboardLayout>
  );
}
