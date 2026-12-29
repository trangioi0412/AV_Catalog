/**
 * contentModules.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Registry of the website content areas AVS-TEK Content Manager manages.
 * One entry per area: where its data lives on Wix, which fields the list view
 * shows, and which tools of this app belong to it.
 *
 * Client-safe: no credentials. The sidebar, the overview page and the
 * /content/[module] list page all read this list, so adding an area here adds
 * it everywhere.
 *
 * Every area is read through the Wix Data API (wix-data/v2): the Blog and
 * Events apps expose their data as the `Blog/Posts` and `Events/Events`
 * collections, so one query path serves CMS collections and Wix apps alike.
 */

import {
  Package,
  Building2,
  Newspaper,
  Lightbulb,
  Compass,
  FolderKanban,
  CalendarDays,
  Upload,
  FileText,
  RefreshCw,
  GitCompare,
  Sparkles,
  ImageIcon,
  Languages,
  Bot,
  Database,
  HardDrive,
  MessagesSquare,
  type LucideIcon,
} from "lucide-react";

export type ContentModuleKey =
  | "products"
  | "brands"
  | "news"
  | "solutions"
  | "fields"
  | "projects"
  | "events";

/** Where the data comes from on Wix: a CMS collection, the Blog app or the Events app. */
export type ContentSource = "cms" | "blog" | "events";

export interface ContentColumn {
  /** Field key in the Wix collection. */
  field: string;
  label: string;
}

export interface ContentTool {
  href: string;
  label: string;
  icon: LucideIcon;
}

export interface ContentModule {
  key: ContentModuleKey;
  /** Sidebar / page title. */
  label: string;
  /** One line under the page title. */
  description: string;
  icon: LucideIcon;
  source: ContentSource;
  /** Wix Data collection ID. */
  collectionId: string;
  /** "soon": shown in the navigation, list view not opened yet. */
  status: "live" | "soon";
  fields: {
    title: string;
    /** First non-empty field is shown under the title. */
    subtitle?: string[];
    image?: string;
    /** Shown in the date column; falls back to _updatedDate. */
    date?: string;
    /** Site-relative page path of the item on the public website. */
    url?: string;
    /** Text field rendered as a status badge. */
    status?: string;
    /** Boolean field: false renders an "Ẩn" badge. */
    active?: string;
  };
  /** Extra columns in the list table (hidden on small screens). */
  columns?: ContentColumn[];
  sort: { field: string; order: "ASC" | "DESC" };
  /** Fields the search box matches with $contains (first is the title). */
  searchFields: string[];
  /** Public listing page on the website. */
  sitePath?: string;
  /** Tools of this app that work on this area. */
  tools?: ContentTool[];
}

/** Public website the CMS feeds. */
export const WEBSITE_URL = process.env.NEXT_PUBLIC_WEBSITE_URL || "https://www.avs-tek.vn";

export const CONTENT_MODULES: ContentModule[] = [
  {
    key: "products",
    label: "Sản phẩm",
    description: "Danh mục sản phẩm trên Wix CMS (collection Import1).",
    icon: Package,
    source: "cms",
    collectionId: "Import1",
    status: "live",
    fields: {
      title: "title",
      subtitle: ["category", "shortDescription"],
      image: "image",
      url: "link-products-1-title",
    },
    columns: [
      { field: "series", label: "Series" },
      { field: "category", label: "Danh mục" },
    ],
    sort: { field: "_updatedDate", order: "DESC" },
    searchFields: ["title", "product"],
    sitePath: "/san-pham/",
    tools: [
      { href: "/admin/excel-upload", label: "Tải Catalog Excel", icon: Upload },
      { href: "/admin/discovery", label: "Upload SP mới", icon: GitCompare },
      { href: "/admin/manufacturer-sync", label: "Đồng bộ NSX", icon: RefreshCw },
      { href: "/admin/catalog-upload", label: "Catalog PDF", icon: FileText },
      { href: "/admin/image-sync", label: "Đồng bộ hình ảnh", icon: ImageIcon },
      { href: "/admin/specs-translator", label: "Dịch thông số", icon: Languages },
      { href: "/admin/tools/cms-ai-review", label: "AI Kiểm tra dữ liệu", icon: Bot },
      { href: "/admin/tools/cms-merge", label: "Gộp SEO & FAQ", icon: Database },
    ],
  },
  {
    key: "brands",
    label: "Brand",
    description: "Các hãng sản xuất hiển thị trên website (collection brand).",
    icon: Building2,
    source: "cms",
    collectionId: "brand",
    status: "live",
    fields: {
      title: "title",
      subtitle: ["name", "id"],
      image: "logo",
      url: "link-brand-id",
    },
    columns: [{ field: "id", label: "Mã brand" }],
    sort: { field: "title", order: "ASC" },
    searchFields: ["title", "name"],
    sitePath: "/san-pham/",
    tools: [{ href: "/admin/new-brands", label: "Brand mới", icon: Sparkles }],
  },
  {
    key: "news",
    label: "Tin tức",
    description: "Bài viết trên Wix Blog.",
    icon: Newspaper,
    source: "blog",
    collectionId: "Blog/Posts",
    status: "live",
    fields: {
      title: "title",
      subtitle: ["excerpt"],
      image: "coverImage",
      date: "publishedDate",
      url: "postPageUrl",
    },
    sort: { field: "publishedDate", order: "DESC" },
    searchFields: ["title"],
    columns: [{ field: "en", label: "Bản tiếng Anh" }],
  },
  {
    key: "solutions",
    label: "Giải pháp",
    description: "Các gói giải pháp AV theo lĩnh vực (collection compatibilityStacks).",
    icon: Lightbulb,
    source: "cms",
    collectionId: "compatibilityStacks",
    status: "live",
    fields: {
      title: "stackName",
      subtitle: ["shortDescription", "targetCustomer"],
      active: "isActive",
    },
    columns: [
      { field: "vertical", label: "Lĩnh vực" },
      { field: "valueRange", label: "Ngân sách" },
    ],
    sort: { field: "displayOrder", order: "ASC" },
    searchFields: ["stackName", "vertical"],
  },
  {
    key: "fields",
    label: "Lĩnh vực",
    description: "Các lĩnh vực ứng dụng trên website (collection linh_vuc).",
    icon: Compass,
    source: "cms",
    collectionId: "linh_vuc",
    status: "live",
    fields: { title: "title", subtitle: ["moTa"], image: "icon" },
    columns: [
      { field: "thuTu", label: "Thứ tự" },
      // Filled from the Wix Multilingual "en" translation (wixContent.ts).
      { field: "en", label: "Bản tiếng Anh" },
    ],
    sort: { field: "thuTu", order: "ASC" },
    searchFields: ["title", "moTa"],
  },
  {
    key: "projects",
    label: "Dự án",
    description: "Dự án tiêu biểu đã triển khai (collection project).",
    icon: FolderKanban,
    source: "cms",
    collectionId: "project",
    status: "live",
    fields: {
      title: "title",
      subtitle: ["shortDescription", "applicationPro"],
      image: "image",
      url: "link-copy-of-project-title",
    },
    columns: [
      { field: "location", label: "Địa điểm" },
      { field: "solution", label: "Giải pháp" },
    ],
    sort: { field: "stt", order: "ASC" },
    searchFields: ["title", "location"],
    sitePath: "/du-an/",
  },
  {
    key: "events",
    label: "Sự kiện",
    description: "Sự kiện trên Wix Events.",
    icon: CalendarDays,
    source: "events",
    collectionId: "Events/Events",
    status: "live",
    fields: {
      title: "title",
      subtitle: ["locationName", "locationAddress"],
      image: "mainImage",
      date: "start",
      url: "siteEventPageUrl",
      status: "status",
    },
    sort: { field: "start", order: "DESC" },
    searchFields: ["title"],
  },
];

/**
 * Tools that work across several content areas (they let the user pick the
 * collection), so they belong to no single area.
 */
export const SHARED_TOOLS: ContentTool[] = [
  { href: "/admin/chat", label: "Tin nhắn website", icon: MessagesSquare },
  { href: "/admin/wix-translations", label: "Dịch đa ngôn ngữ", icon: Languages },
  { href: "/admin/tools/cms-translate", label: "Dịch CMS Anh → Việt", icon: Languages },
  { href: "/admin/tools/wix-translation-sync", label: "Wix Translation Sync", icon: RefreshCw },
  { href: "/admin/media", label: "Quản lý Media", icon: HardDrive },
];

export function getContentModule(key: string): ContentModule | undefined {
  return CONTENT_MODULES.find((m) => m.key === key);
}

export function contentModuleHref(key: ContentModuleKey): string {
  return `/content/${key}`;
}
