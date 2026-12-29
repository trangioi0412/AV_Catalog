"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Moon,
  Sun,
  Database,
  ChevronRight,
  ChevronDown,
  LogOut,
  Layers,
  List,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  Package,
  Newspaper,
  FolderKanban,
  Globe,
  Boxes,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDataStore, ALL_SHEETS_INDEX } from "@/store/useDataStore";
import { cn } from "@/lib/utils";
import type { SheetData } from "@/types";
import { toast } from "sonner";
import { useNavLoading } from "@/components/layout/NavigationLoadingProvider";
import { useCatalogUser, roleLabel, initials } from "@/components/layout/useCatalogUser";
import type { CatalogUser } from "@/lib/auth/session";
import { logoutAction } from "@/app/actions/auth";
import { CONTENT_MODULES, SHARED_TOOLS, contentModuleHref, WEBSITE_URL } from "@/config/contentModules";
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
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

// ─── Nav item definitions ──────────────────────────────────────────────────
interface NavItem {
  href: string;
  icon: React.ElementType;
  label: string;
  /** Small pill after the label (e.g. "Sắp có"). */
  badge?: string;
}

/** One content area in the sidebar: its list page plus the tools that work on it. */
interface ModuleGroup {
  id: string;
  label: string;
  icon: React.ElementType;
  /** Small pill after the label (e.g. "Sắp có"). */
  badge?: string;
  /** First item is always the area's list page. */
  items: NavItem[];
}

const OVERVIEW: NavItem = { href: "/", icon: LayoutDashboard, label: "Tổng quan" };

/**
 * One group per content area, built from CONTENT_MODULES: an area's tools sit
 * under it, so everything about products is in "Sản phẩm", everything about
 * brands in "Brand", and so on. Adding a tool to a module adds it here.
 */
// Sub-areas (`parent`) sit under their parent's group as one of its tools.
const moduleGroups: ModuleGroup[] = CONTENT_MODULES.filter((m) => !m.parent).map((m) => ({
  id: m.key,
  label: m.label,
  icon: m.icon,
  badge: m.status === "soon" ? "Sắp có" : undefined,
  items: [
    { href: contentModuleHref(m.key), icon: List, label: `Danh sách ${m.label.toLowerCase()}` },
    ...(m.tools ?? []).map((t) => ({ href: t.href, icon: t.icon, label: t.label })),
  ],
}));

const sharedItems: NavItem[] = SHARED_TOOLS.map((t) => ({ href: t.href, icon: t.icon, label: t.label }));

const navMobile: NavItem[] = [
  { href: "/", icon: LayoutDashboard, label: "Tổng quan" },
  { href: contentModuleHref("products"), icon: Package, label: "Sản phẩm" },
  { href: contentModuleHref("news"), icon: Newspaper, label: "Tin tức" },
  { href: contentModuleHref("projects"), icon: FolderKanban, label: "Dự án" },
];

/** The sheet/brand list in the sidebar belongs to the Excel upload workspace. */
const EXCEL_WORKSPACE_PATH = "/admin/excel-upload";

function isActivePath(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

// ─── Breadcrumb map ────────────────────────────────────────────────────────
const breadcrumbMap: Record<string, { label: string; parent?: string }> = Object.fromEntries([
  [OVERVIEW.href, { label: OVERVIEW.label }],
  ...moduleGroups.flatMap((g) => g.items.map((item) => [item.href, { label: item.label, parent: g.label }])),
  ...sharedItems.map((item) => [item.href, { label: item.label, parent: "Công cụ chung" }]),
]);

function Breadcrumb({ pathname }: { pathname: string }) {
  if (pathname.startsWith("/products/")) {
    const slug = pathname.split("/products/")[1] || "";
    return (
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
        <span>Sản phẩm</span>
        <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate font-medium capitalize text-foreground">{slug.replace(/-/g, " ")}</span>
      </nav>
    );
  }

  const entry = breadcrumbMap[pathname];
  if (!entry) return null;

  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
      {entry.parent && (
        <>
          <span className="hidden whitespace-nowrap sm:inline">{entry.parent}</span>
          <ChevronRight className="hidden size-3.5 shrink-0 sm:inline" aria-hidden="true" />
        </>
      )}
      <span className="truncate font-semibold text-foreground" aria-current="page">
        {entry.label}
      </span>
    </nav>
  );
}

// ─── NavLink (supports collapsed icon-only mode) ──────────────────────────
function NavLink({
  item,
  active,
  collapsed,
  onNavigate,
  size = "md",
}: {
  item: NavItem;
  active: boolean;
  collapsed?: boolean;
  onNavigate: (dest: string) => void;
  /** "sm": a function nested under a content area. */
  size?: "md" | "sm";
}) {
  const Icon = item.icon;
  const inner = (
    <Link
      href={item.href}
      onClick={() => {
        if (!active) onNavigate(item.href);
      }}
      className={cn(
        "flex w-full cursor-pointer items-center rounded-lg font-medium transition-colors duration-150",
        size === "sm" ? "min-h-8 gap-2.5 px-2.5 py-1.5 text-[13px]" : "min-h-9 gap-3 px-3 py-2 text-sm",
        collapsed && "justify-center px-2",
        active
          ? "nav-active"
          : "text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
      )}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? item.label : undefined}
    >
      <Icon
        className={cn(size === "sm" ? "size-3.5" : "size-4", "shrink-0", active ? "text-sidebar-primary" : "opacity-80")}
        aria-hidden="true"
      />
      {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
      {!collapsed && item.badge && (
        <span className="rounded-full border border-sidebar-border bg-sidebar-accent px-1.5 py-px text-[11px] font-medium text-sidebar-foreground/80">
          {item.badge}
        </span>
      )}
    </Link>
  );

  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{inner}</TooltipTrigger>
        <TooltipContent side="right">
          {item.label}
          {item.badge ? ` · ${item.badge}` : ""}
        </TooltipContent>
      </Tooltip>
    );
  }
  return inner;
}

// ─── Section label ─────────────────────────────────────────────────────────
function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-1 px-3 pt-2 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/60">{children}</p>
  );
}

// ─── ModuleNav (one content area: header + its own functions) ─────────────
function ModuleNav({
  group,
  pathname,
  collapsed,
  open,
  onToggle,
  onNavigate,
}: {
  group: ModuleGroup;
  pathname: string;
  collapsed: boolean;
  open: boolean;
  onToggle: () => void;
  onNavigate: (dest: string) => void;
}) {
  const listHref = group.items[0].href;
  const hasActive = group.items.some((i) => isActivePath(pathname, i.href));

  // Icon rail, or an area with only its list page: a single link to the list.
  if (collapsed || group.items.length === 1) {
    return (
      <NavLink
        item={{ href: listHref, icon: group.icon, label: group.label, badge: group.badge }}
        active={hasActive}
        collapsed={collapsed}
        onNavigate={onNavigate}
      />
    );
  }

  const listId = `nav-module-${group.id}`;
  const Icon = group.icon;
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={listId}
        className={cn(
          "flex min-h-9 w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
          hasActive ? "text-sidebar-foreground" : "text-sidebar-foreground/75"
        )}
      >
        <Icon className={cn("size-4 shrink-0", hasActive ? "text-sidebar-primary" : "opacity-80")} aria-hidden="true" />
        <span className="flex-1 truncate text-left">{group.label}</span>
        <span className="rounded-md bg-sidebar-accent px-1.5 text-[11px] tabular-nums text-sidebar-foreground/70">
          {group.items.length}
        </span>
        <ChevronDown
          className={cn("size-3.5 shrink-0 transition-transform duration-200", !open && "-rotate-90")}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div id={listId} className="relative ml-[21px] mt-0.5 space-y-0.5 border-l border-sidebar-border pl-2">
          {group.items.map((item) => (
            <NavLink
              key={item.href}
              item={item}
              active={isActivePath(pathname, item.href)}
              onNavigate={onNavigate}
              size="sm"
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Sidebar inner content (shared between desktop & mobile sheet) ─────────
function SidebarContent({
  collapsed,
  pathname,
  sheets,
  activeSheetIndex,
  isDarkMode,
  groupState,
  onToggleGroup,
  onNavigate,
  onToggleDark,
  onSignOut,
  onToggleCollapse,
  user,
}: {
  user: CatalogUser | null;
  collapsed: boolean;
  pathname: string;
  sheets: SheetData[];
  activeSheetIndex: number;
  isDarkMode: boolean;
  groupState: Record<string, boolean>;
  onToggleGroup: (id: string, open: boolean) => void;
  onNavigate: (dest: string) => void;
  onToggleDark: () => void;
  onSignOut: () => void;
  onToggleCollapse?: () => void;
}) {
  const { setActiveSheet } = useDataStore();
  const sheetButton = (active: boolean) =>
    cn(
      "flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors duration-150",
      active ? "nav-active" : "text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
    );
  const countPill =
    "ml-auto shrink-0 rounded-md border border-sidebar-border px-1.5 text-[11px] tabular-nums text-sidebar-foreground/80";
  const iconBtn = "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground";

  return (
    <>
      {/* Logo */}
      <div
        className={cn(
          "flex h-14 shrink-0 items-center border-b border-sidebar-border",
          collapsed ? "justify-center px-2" : "gap-3 px-4"
        )}
      >
        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground shadow-sm">
          <Boxes className="size-4" aria-hidden="true" />
        </div>
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-bold leading-none tracking-tight text-sidebar-foreground">
              AVS-TEK
            </span>
            <span className="mt-1 block text-[11px] font-medium uppercase tracking-wider text-sidebar-foreground/60">
              Content Manager
            </span>
          </div>
        )}
        {onToggleCollapse && !collapsed && (
          <Button
            variant="ghost"
            size="icon"
            className={cn("size-8 shrink-0", iconBtn)}
            onClick={onToggleCollapse}
            aria-label="Thu gọn sidebar"
          >
            <PanelLeftClose className="size-4" />
          </Button>
        )}
      </div>

      {/* Nav */}
      <nav aria-label="Điều hướng chính" className={cn("relative flex-1 space-y-4 overflow-y-auto py-4", collapsed ? "px-2" : "px-3")}>
        <NavLink item={OVERVIEW} active={isActivePath(pathname, OVERVIEW.href)} collapsed={collapsed} onNavigate={onNavigate} />

        <div className={cn("space-y-0.5", collapsed && "border-t border-sidebar-border pt-3")}>
          {!collapsed && <SectionLabel>Quản lý nội dung</SectionLabel>}
          {moduleGroups.map((group) => {
            const hasActive = group.items.some((i) => isActivePath(pathname, i.href));
            // The user's choice wins; untouched, an area is open while it holds the current page.
            const open = groupState[group.id] ?? hasActive;
            return (
              <ModuleNav
                key={group.id}
                group={group}
                pathname={pathname}
                collapsed={collapsed}
                open={open}
                onToggle={() => onToggleGroup(group.id, !open)}
                onNavigate={onNavigate}
              />
            );
          })}
        </div>

        <div className={cn("space-y-0.5", collapsed && "border-t border-sidebar-border pt-3")}>
          {!collapsed && <SectionLabel>Công cụ chung</SectionLabel>}
          {sharedItems.map((item) => (
            <NavLink
              key={item.href}
              item={item}
              active={isActivePath(pathname, item.href)}
              collapsed={collapsed}
              onNavigate={onNavigate}
            />
          ))}
        </div>

        {/* Sheets / Brands of the loaded Excel file (Excel upload workspace only) */}
        {!collapsed && pathname === EXCEL_WORKSPACE_PATH && (
          <div className="border-t border-sidebar-border pt-4">
            <p className="mb-1 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/60">
              Sheets / Brands
            </p>
            {sheets.length > 0 ? (
              <div className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => setActiveSheet(ALL_SHEETS_INDEX)}
                  className={sheetButton(activeSheetIndex === ALL_SHEETS_INDEX)}
                  aria-current={activeSheetIndex === ALL_SHEETS_INDEX ? "true" : undefined}
                >
                  <Layers className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="flex-1 truncate">Tất cả sản phẩm</span>
                  <span className={countPill}>{sheets.reduce((acc, sheet) => acc + sheet.rows.length, 0)}</span>
                </button>
                {sheets.map((sheet, index) => (
                  <button
                    type="button"
                    key={index}
                    onClick={() => setActiveSheet(index)}
                    className={sheetButton(activeSheetIndex === index)}
                    aria-current={activeSheetIndex === index ? "true" : undefined}
                  >
                    <ChevronRight
                      className={cn("size-3 shrink-0 transition-transform", activeSheetIndex === index && "rotate-90")}
                      aria-hidden="true"
                    />
                    <span className="flex-1 truncate">{sheet.brandName}</span>
                    <span className={countPill}>{sheet.rows.length}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="px-3 py-1 text-xs italic text-sidebar-foreground/60">Chưa tải file nào</p>
            )}
          </div>
        )}
      </nav>

      {/* Footer */}
      <div className={cn("shrink-0 space-y-1 border-t border-sidebar-border p-3", collapsed && "px-2")}>
        {!collapsed ? (
          <>
            <div className="flex items-center gap-3 px-2 py-1.5">
              <div
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-sidebar-primary text-xs font-bold text-sidebar-primary-foreground"
                aria-hidden="true"
              >
                {user ? initials(user.name) : ""}
              </div>
              <div className="min-w-0 flex-1" title={user?.email}>
                <p className="truncate text-sm font-medium leading-none text-sidebar-foreground">{user?.name ?? "Đang tải…"}</p>
                <p className="mt-1 truncate text-xs text-sidebar-foreground/60">{user ? roleLabel(user) : "AVS-TEK"}</p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className={cn("size-8 shrink-0", iconBtn)}
                onClick={onToggleDark}
                aria-label={isDarkMode ? "Chuyển sang chế độ sáng" : "Chuyển sang chế độ tối"}
              >
                {isDarkMode ? <Sun className="size-4" /> : <Moon className="size-4" />}
              </Button>
            </div>
            <Button
              variant="ghost"
              className="h-9 w-full justify-start gap-2.5 text-sm text-sidebar-foreground/70 hover:bg-red-500/15 hover:text-red-300"
              onClick={onSignOut}
            >
              <LogOut className="size-4" aria-hidden="true" />
              Đăng xuất
            </Button>
          </>
        ) : (
          <div className="flex flex-col items-center gap-1">
            {onToggleCollapse && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" className={cn("size-9", iconBtn)} onClick={onToggleCollapse} aria-label="Mở rộng sidebar">
                    <PanelLeftOpen className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right">Mở rộng sidebar</TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn("size-9", iconBtn)}
                  onClick={onToggleDark}
                  aria-label={isDarkMode ? "Chuyển sang chế độ sáng" : "Chuyển sang chế độ tối"}
                >
                  {isDarkMode ? <Sun className="size-4" /> : <Moon className="size-4" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">{isDarkMode ? "Chế độ sáng" : "Chế độ tối"}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-9 text-sidebar-foreground/70 hover:bg-red-500/15 hover:text-red-300"
                  onClick={onSignOut}
                  aria-label="Đăng xuất"
                >
                  <LogOut className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">Đăng xuất</TooltipContent>
            </Tooltip>
          </div>
        )}
      </div>
    </>
  );
}

// ─── Persisted UI prefs (localStorage-backed external store) ─────────────
const prefListeners = new Set<() => void>();

function subscribePrefs(listener: () => void) {
  prefListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    prefListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode) — state simply won't persist.
  }
  prefListeners.forEach((l) => l());
}

const GROUP_STATE_KEY = "av-nav-groups";

function parseGroupState(raw: string): Record<string, boolean> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === "boolean")) as Record<string, boolean>;
  } catch {
    return {};
  }
}

// ─── Main Layout ───────────────────────────────────────────────────────────
export function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { fileName, sheets, activeSheetIndex } = useDataStore();
  const pathname = usePathname();
  const { startLoading } = useNavLoading();

  // Persisted UI prefs read via useSyncExternalStore: the server snapshot is
  // the default, the client snapshot comes from localStorage, so hydration
  // never mismatches. The root layout's inline script applies "dark" pre-paint.
  const isDarkMode = React.useSyncExternalStore(
    subscribePrefs,
    () => readPref("av-theme") === "dark",
    () => false
  );
  const sidebarCollapsed = React.useSyncExternalStore(
    subscribePrefs,
    () => readPref("av-sidebar-collapsed") === "true",
    () => false
  );
  // JSON map of content area id → open, for areas the user folded or opened
  // (a string snapshot keeps useSyncExternalStore stable).
  const groupStateRaw = React.useSyncExternalStore(
    subscribePrefs,
    () => readPref(GROUP_STATE_KEY) ?? "",
    () => ""
  );
  const groupState = React.useMemo(() => parseGroupState(groupStateRaw), [groupStateRaw]);

  const [showSignOutDialog, setShowSignOutDialog] = React.useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = React.useState(false);
  const user = useCatalogUser();

  const toggleDarkMode = () => {
    const next = !isDarkMode;
    document.documentElement.classList.toggle("dark", next);
    writePref("av-theme", next ? "dark" : "light");
  };

  const toggleSidebar = () => {
    writePref("av-sidebar-collapsed", String(!sidebarCollapsed));
  };

  const toggleGroup = (id: string, open: boolean) => {
    writePref(GROUP_STATE_KEY, JSON.stringify({ ...groupState, [id]: open }));
  };

  const sidebarProps = {
    pathname,
    sheets,
    activeSheetIndex,
    isDarkMode,
    groupState,
    onToggleGroup: toggleGroup,
    onNavigate: startLoading,
    onToggleDark: toggleDarkMode,
    onSignOut: () => setShowSignOutDialog(true),
    user,
  };

  return (
    // `relative` on the shell and on the scroll area: absolutely positioned
    // descendants (sr-only inputs, Radix's hidden native <select>) otherwise
    // take the viewport as containing block, sit at their in-flow offset deep
    // inside the scrolled content and make <body> scroll too (a second scrollbar).
    // `data-app-shell` also turns off document scrolling (globals.css) so nothing
    // else that leaks (portals, toasts, browser autofill) can bring it back.
    <div data-app-shell className="relative flex h-dvh w-full overflow-hidden bg-background">
      {/* ── Skip to content ───────────────────────────────────────────── */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[200] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:font-medium focus:text-primary-foreground focus:shadow-lg"
      >
        Bỏ qua điều hướng
      </a>

      {/* ── Sidebar (desktop) ─────────────────────────────────────────── */}
      <aside
        className={cn(
          "hidden flex-col bg-sidebar text-sidebar-foreground transition-[width] duration-300 ease-in-out md:flex",
          sidebarCollapsed ? "w-[64px]" : "w-64"
        )}
      >
        <SidebarContent {...sidebarProps} collapsed={sidebarCollapsed} onToggleCollapse={toggleSidebar} />
      </aside>

      {/* ── Main Content ──────────────────────────────────────────────── */}
      <main id="main-content" className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/40">
        {/* Header */}
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-background/85 px-4 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            {/* Mobile: sheet trigger */}
            <Sheet open={mobileSheetOpen} onOpenChange={setMobileSheetOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="touch-target size-10 md:hidden" aria-label="Mở menu điều hướng">
                  <Menu className="size-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="flex w-72 flex-col border-sidebar-border bg-sidebar p-0 text-sidebar-foreground">
                <SheetTitle className="sr-only">Điều hướng</SheetTitle>
                <SidebarContent
                  {...sidebarProps}
                  collapsed={false}
                  onNavigate={(dest) => {
                    setMobileSheetOpen(false);
                    startLoading(dest);
                  }}
                  onSignOut={() => {
                    setMobileSheetOpen(false);
                    setShowSignOutDialog(true);
                  }}
                />
              </SheetContent>
            </Sheet>

            <Breadcrumb pathname={pathname} />
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {fileName && pathname === EXCEL_WORKSPACE_PATH && (
              <div className="hidden items-center gap-2 rounded-lg border border-primary/15 bg-primary/5 px-3 py-1.5 text-xs text-muted-foreground sm:flex">
                <Database className="size-3 text-primary" aria-hidden="true" />
                <span className="max-w-[180px] truncate font-medium">{fileName}</span>
              </div>
            )}
            <Button variant="ghost" size="sm" asChild className="hidden text-muted-foreground sm:inline-flex">
              <a href={WEBSITE_URL} target="_blank" rel="noopener noreferrer">
                <Globe className="size-4" aria-hidden="true" />
                Website
              </a>
            </Button>
            <div
              className="flex size-8 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground"
              title={user ? `${user.name} · ${roleLabel(user)}` : undefined}
              role="img"
              aria-label={user ? user.name : "Người dùng"}
            >
              {user ? initials(user.name) : ""}
            </div>
          </div>
        </header>

        {/* Content Area */}
        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="w-full space-y-6 p-4 pb-bottom-nav sm:p-6 md:pb-8 lg:p-8">{children}</div>
        </div>
      </main>

      {/* ── Mobile Bottom Navigation ───────────────────────────────────── */}
      <nav
        className="pb-safe fixed bottom-0 left-0 right-0 z-50 flex h-[calc(var(--bottom-nav-h)+env(safe-area-inset-bottom,0px))] items-stretch border-t border-border bg-card/95 shadow-2xl shadow-black/10 backdrop-blur-lg md:hidden"
        aria-label="Điều hướng nhanh"
      >
        {navMobile.map((item) => {
          const active = isActivePath(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => {
                if (!active) startLoading(item.href);
              }}
              className={cn(
                "touch-target relative flex flex-1 cursor-pointer flex-col items-center justify-center gap-1 text-xs font-medium transition-colors",
                active ? "text-primary" : "text-muted-foreground hover:text-foreground"
              )}
              aria-current={active ? "page" : undefined}
            >
              <item.icon className="size-5" aria-hidden="true" />
              <span>{item.label}</span>
              {active && <span className="absolute left-1/2 top-0 h-0.5 w-8 -translate-x-1/2 rounded-b-full bg-primary" />}
            </Link>
          );
        })}
        <button
          type="button"
          className="touch-target flex flex-1 cursor-pointer flex-col items-center justify-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          onClick={() => setMobileSheetOpen(true)}
          aria-label="Tất cả menu"
        >
          <Menu className="size-5" aria-hidden="true" />
          <span>Thêm</span>
        </button>
      </nav>

      {/* ── Sign Out Confirmation ──────────────────────────────────────── */}
      <AlertDialog open={showSignOutDialog} onOpenChange={setShowSignOutDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Đăng xuất?</AlertDialogTitle>
            <AlertDialogDescription>Bạn có chắc muốn đăng xuất khỏi AVS-TEK Content Manager?</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Huỷ</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setShowSignOutDialog(false);
                // Server Action clears the cookie, then redirects to the portal's /logout.
                logoutAction().catch((err: Error) => {
                  console.error("[logout] failed:", err);
                  toast.error("Đăng xuất không thành công. Đang tải lại trang...");
                  // A reload re-runs the proxy: an expired session goes to the portal sign-in.
                  window.location.assign("/");
                });
              }}
            >
              Đăng xuất
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
