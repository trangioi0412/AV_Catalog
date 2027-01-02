/**
 * contentForms.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Edit forms of the website content areas (see contentModules.ts): which
 * fields each form shows, how they are edited, and what each area allows
 * (create / update / delete / publish).
 *
 * Client-safe. The editor UI renders these definitions; the server write
 * service (wixContentWrite.ts) validates and converts values with the same
 * definitions, so a field added here is editable end to end.
 *
 * For CMS collections `key` is the Wix field key. Blog and Events forms use
 * their own keys, which wixContentWrite.ts maps onto the Blog / Events APIs.
 */

import { SERVICE_REF, SERVICE_SECTIONS, type ContentModuleKey, type ContentReference } from "./contentModules";

export type FormFieldType =
  /** Single-line text. */
  | "text"
  /** Multi-line plain text. */
  | "textarea"
  /** Wix RICH_TEXT (HTML): edited as plain paragraphs, saved as <p>…</p>. */
  | "richtext"
  | "number"
  | "boolean"
  /** Wix image: wix:image://… or an https URL; the editor can upload a file. */
  | "image"
  | "url"
  /** Reference to an item of the brand collection (stores the brand _id). */
  | "brand"
  /**
   * Dropdown: fixed `options`, or the items of `reference` (stores the
   * referenced item's _id). A value not in the list is kept and shown as is.
   */
  | "select"
  /** Array of { label, value } (technicalSpecifications / specEN). */
  | "specs"
  /** Array of { question, answer }. */
  | "faq"
  /** Same as "faq" but stored as a JSON string (faqEN). */
  | "faqJson"
  /** Date + time, edited in Vietnam time, stored as an ISO string. */
  | "datetime"
  /**
   * Blog post body (Ricos): edited as blocks of paragraphs, headings, images
   * and spacers. Blocks the app cannot edit (video, lists, tables…) are kept.
   */
  | "blocks";

export interface FormField {
  key: string;
  label: string;
  type: FormFieldType;
  required?: boolean;
  maxLength?: number;
  placeholder?: string;
  help?: string;
  /** Span both columns of the form grid. */
  wide?: boolean;
  /** Boolean fields: initial state of a new item. */
  defaultOn?: boolean;
  /** "select": fixed choices. */
  options?: string[];
  /** "select": choices are the items of this collection. */
  reference?: ContentReference;
  /** "select": label of the empty choice; omitted on a required field. */
  noneLabel?: string;
}

export interface FormSection {
  title: string;
  fields: FormField[];
  /** Consecutive `pair` sections sit side by side on wide screens (e.g. Vietnamese | English). */
  pair?: boolean;
  /** Offers "translate from Vietnamese": target field key → source field key (same type). */
  translateFrom?: Record<string, string>;
}

/** Blog: form key of each language's own cover image. */
export const BLOG_COVER_KEYS = { vi: "coverImage", en: "coverImageEn" } as const;
/** Blog: form keys of the English post of a vi/en pair → the post field they hold. */
export const BLOG_EN_KEYS = { titleEn: "title", excerptEn: "excerpt", contentEn: "content" } as const;
/** Blog: form keys of the Vietnamese post. */
export const BLOG_VI_KEYS = { title: "title", excerpt: "excerpt", content: "content" } as const;

export interface ContentCapabilities {
  create: boolean;
  update: boolean;
  delete: boolean;
  /** Draft → live and back (Blog: publish / revert to draft; Events: publish / cancel). */
  publish: boolean;
}

export interface ContentForm {
  capabilities: ContentCapabilities;
  sections: FormSection[];
  /** Shown above the form, e.g. "saving publishes immediately". */
  note?: string;
  /**
   * CMS collections with Wix Multilingual: form keys saved as a translation
   * (Translation Content API, published at once) instead of on the item.
   * `keys`: form key → collection field key. Wix rejects writing these
   * through the Data API in a secondary locale (WDE0175).
   */
  translations?: { locale: string; keys: Record<string, string> };
  /** Two "datetime" fields where `end` must not be before `start`. */
  dateRange?: { start: string; end: string };
}

/** Form keys of the form that are saved as translations, not on the item itself. */
export function translationKeys(form: ContentForm): Set<string> {
  return new Set(Object.keys(form.translations?.keys ?? {}));
}

/** linh_vuc: the four title/content boxes of a field's page. */
const LINH_VUC_BOXES = [1, 2, 3, 4] as const;
/** linh_vuc: translated fields (Vietnamese field keys). */
const LINH_VUC_TEXT_FIELDS = ["title", "moTa", ...LINH_VUC_BOXES.flatMap((n) => [`tieuDe${n}`, `noiDung${n}`])];
/** linh_vuc: English form key → collection field (e.g. moTaEn → moTa). */
const LINH_VUC_EN: Record<string, string> = Object.fromEntries(LINH_VUC_TEXT_FIELDS.map((f) => [`${f}En`, f]));
/** "Dịch từ tiếng Việt": English form key → Vietnamese form key (same names as the fields). */
const LINH_VUC_EN_FROM: Record<string, string> = LINH_VUC_EN;

/** dich_vu: translated text fields, in form order (Vietnamese key, labels, editor, max length). */
const SERVICE_TEXT: { key: string; vi: string; en: string; type: "text" | "textarea"; max: number; help?: string }[] = [
  { key: "title", vi: "Tên dịch vụ", en: "Service name", type: "text", max: 200 },
  { key: "tenTiengAnh", vi: "Dòng nhỏ trên tiêu đề", en: "Small line above the title", type: "text", max: 200 },
  { key: "nhom", vi: "Nhóm dịch vụ", en: "Service group", type: "text", max: 200 },
  { key: "tieuDeChinh", vi: "Tiêu đề chính (banner)", en: "Main heading (banner)", type: "text", max: 300 },
  { key: "moTa", vi: "Mô tả (banner)", en: "Description (banner)", type: "textarea", max: 1000 },
  { key: "moTaNgan", vi: "Mô tả ngắn (thẻ)", en: "Short description (card)", type: "textarea", max: 500 },
  { key: "tongQuan", vi: "Tổng quan", en: "Overview", type: "textarea", max: 3000 },
  { key: "nutTuVan", vi: "Chữ nút tư vấn", en: "Consult button text", type: "text", max: 200 },
  { key: "goiNhan", vi: "Gói – Nhãn", en: "Packages – Label", type: "text", max: 200 },
  { key: "goiTieuDe", vi: "Gói – Tiêu đề", en: "Packages – Title", type: "text", max: 300 },
  { key: "goiGioiThieu", vi: "Gói – Giới thiệu", en: "Packages – Intro", type: "textarea", max: 1000 },
  { key: "baoGia", vi: "Báo giá", en: "Pricing note", type: "textarea", max: 1000 },
  { key: "metaTitle", vi: "Meta title (SEO)", en: "Meta title (SEO)", type: "text", max: 70, help: "Nên dưới 60 ký tự." },
  {
    key: "metaDescription",
    vi: "Meta description (SEO)",
    en: "Meta description (SEO)",
    type: "textarea",
    max: 320,
    help: "Nên 120–160 ký tự.",
  },
];
/** dich_vu: English form key → collection field (title → titleEn …); also the "Dịch từ tiếng Việt" map. */
const SERVICE_EN: Record<string, string> = Object.fromEntries(SERVICE_TEXT.map((f) => [`${f.key}En`, f.key]));

const CMS_LIVE_NOTE = "Collection này không có chế độ nháp: lưu xong là nội dung hiện ngay trên website.";
const CMS_CAPS: ContentCapabilities = { create: true, update: true, delete: true, publish: false };

export const CONTENT_FORMS: Partial<Record<ContentModuleKey, ContentForm>> = {
  products: {
    capabilities: CMS_CAPS,
    note: CMS_LIVE_NOTE,
    sections: [
      {
        title: "Thông tin chung",
        fields: [
          { key: "title", label: "Tên sản phẩm", type: "text", required: true, maxLength: 300, wide: true },
          { key: "product", label: "Model / Mã sản phẩm", type: "text", maxLength: 200 },
          { key: "brand", label: "Brand", type: "brand" },
          { key: "series", label: "Series", type: "text", maxLength: 200 },
          { key: "category", label: "Danh mục", type: "text", maxLength: 300 },
        ],
      },
      {
        title: "Nội dung",
        fields: [
          { key: "shortDescription", label: "Mô tả ngắn", type: "textarea", wide: true },
          { key: "productOverview", label: "Tổng quan sản phẩm", type: "textarea", wide: true },
          { key: "mainFeature", label: "Tính năng chính", type: "textarea", wide: true, help: "Mỗi tính năng một dòng." },
        ],
      },
      {
        title: "Hình ảnh & tài liệu",
        fields: [
          { key: "image", label: "Ảnh chính", type: "image" },
          { key: "altText", label: "Alt text ảnh", type: "text", maxLength: 300 },
          { key: "datasheet", label: "Link datasheet", type: "url", wide: true },
        ],
      },
      {
        title: "Thông số kỹ thuật",
        fields: [
          { key: "technicalSpecifications", label: "Thông số (Tiếng Việt)", type: "specs", wide: true },
          { key: "specEN", label: "Thông số (English)", type: "specs", wide: true },
        ],
      },
      {
        title: "FAQ",
        fields: [
          { key: "faq", label: "FAQ (Tiếng Việt)", type: "faq", wide: true },
          { key: "faqEN", label: "FAQ (English)", type: "faqJson", wide: true },
        ],
      },
      {
        title: "SEO",
        fields: [
          { key: "metaTitle", label: "Meta title", type: "text", maxLength: 70, help: "Nên dưới 60 ký tự." },
          { key: "metaDescription", label: "Meta description", type: "textarea", maxLength: 320, help: "Nên 120–160 ký tự." },
        ],
      },
    ],
  },

  brands: {
    capabilities: CMS_CAPS,
    note: CMS_LIVE_NOTE,
    sections: [
      {
        title: "Thông tin brand",
        fields: [
          { key: "title", label: "Tên hiển thị", type: "text", required: true, maxLength: 120 },
          { key: "name", label: "Tên viết hoa", type: "text", maxLength: 120, placeholder: "VD: SHURE" },
          { key: "id", label: "Mã brand", type: "text", maxLength: 120, help: "Dùng để khớp brand với sản phẩm." },
          { key: "logo", label: "Logo", type: "image" },
        ],
      },
    ],
  },

  solutions: {
    capabilities: CMS_CAPS,
    note: CMS_LIVE_NOTE,
    sections: [
      {
        title: "Thông tin giải pháp",
        fields: [
          { key: "stackName", label: "Tên giải pháp", type: "text", required: true, maxLength: 200, wide: true },
          { key: "vertical", label: "Lĩnh vực", type: "text", maxLength: 200 },
          { key: "targetCustomer", label: "Khách hàng mục tiêu", type: "text", maxLength: 300 },
          { key: "valueRange", label: "Ngân sách (USD)", type: "text", maxLength: 100 },
          { key: "displayOrder", label: "Thứ tự hiển thị", type: "number" },
          { key: "isActive", label: "Đang hiển thị", type: "boolean", defaultOn: true },
          { key: "ctaText", label: "Nút kêu gọi (CTA)", type: "text", maxLength: 200 },
        ],
      },
      {
        title: "Nội dung",
        fields: [
          { key: "shortDescription", label: "Mô tả ngắn", type: "textarea", wide: true },
          { key: "problemSolved", label: "Vấn đề giải quyết", type: "richtext", wide: true },
          { key: "componentsList", label: "Thiết bị đa hãng", type: "richtext", wide: true },
          { key: "keyOutcomes", label: "Kết quả chính", type: "richtext", wide: true },
        ],
      },
    ],
  },

  fields: {
    capabilities: CMS_CAPS,
    note:
      "Lưu xong là nội dung hiện ngay trên website. Phần English được ghi vào Wix Multilingual (trang /en); để trống thì trang tiếng Anh hiện nội dung tiếng Việt.",
    translations: { locale: "en", keys: LINH_VUC_EN },
    sections: [
      {
        title: "Chung",
        fields: [
          {
            key: "icon",
            label: "Icon",
            type: "image",
            help: "Dùng cho cả tiếng Việt và tiếng Anh. Icon SVG: dán link wix:vector://… từ Wix Media.",
          },
          { key: "thuTu", label: "Thứ tự hiển thị", type: "number", help: "Số nhỏ hiện trước." },
        ],
      },
      {
        title: "Tiếng Việt",
        pair: true,
        fields: [
          { key: "title", label: "Tên lĩnh vực", type: "text", required: true, maxLength: 300, wide: true },
          { key: "moTa", label: "Mô tả", type: "textarea", maxLength: 3000, wide: true },
          ...LINH_VUC_BOXES.flatMap((n) => [
            { key: `tieuDe${n}`, label: `Ô ${n} – Tiêu đề`, type: "text" as const, maxLength: 300, wide: true },
            { key: `noiDung${n}`, label: `Ô ${n} – Nội dung`, type: "textarea" as const, maxLength: 3000, wide: true },
          ]),
        ],
      },
      {
        title: "English",
        pair: true,
        translateFrom: LINH_VUC_EN_FROM,
        fields: [
          { key: "titleEn", label: "Name", type: "text", maxLength: 300, wide: true },
          { key: "moTaEn", label: "Description", type: "textarea", maxLength: 3000, wide: true },
          ...LINH_VUC_BOXES.flatMap((n) => [
            { key: `tieuDe${n}En`, label: `Box ${n} – Title`, type: "text" as const, maxLength: 300, wide: true },
            { key: `noiDung${n}En`, label: `Box ${n} – Content`, type: "textarea" as const, maxLength: 3000, wide: true },
          ]),
        ],
      },
    ],
  },

  services: {
    capabilities: CMS_CAPS,
    note:
      "Lưu xong là nội dung hiện ngay trên website. Phần English ghi vào Wix Multilingual (trang /en); để trống thì trang tiếng Anh hiện nội dung tiếng Việt. Quy trình, gói, FAQ… sửa ở mục Nội dung dịch vụ.",
    translations: { locale: "en", keys: SERVICE_EN },
    sections: [
      {
        title: "Chung",
        fields: [
          {
            key: "slug",
            label: "Slug (đường dẫn)",
            type: "text",
            required: true,
            maxLength: 120,
            placeholder: "tu-van-thiet-ke-he-thong-av",
            help: "Trang dịch vụ nằm ở /dich-vu/<slug>. Đổi slug là đổi link trang: link cũ sẽ không còn mở được.",
          },
          { key: "thuTu", label: "Thứ tự hiển thị", type: "number", help: "Số nhỏ hiện trước." },
          { key: "anhThe", label: "Ảnh thẻ (trang chính)", type: "image" },
          { key: "anhBanner", label: "Ảnh banner", type: "image" },
          { key: "anhNangLuc", label: "Ảnh dự án / năng lực", type: "image", help: "Các ảnh dùng cho cả tiếng Việt và tiếng Anh." },
        ],
      },
      {
        title: "Tiếng Việt",
        pair: true,
        fields: SERVICE_TEXT.map((f) => ({
          key: f.key,
          label: f.vi,
          type: f.type,
          maxLength: f.max,
          wide: true,
          ...(f.key === "title" ? { required: true } : {}),
          ...(f.help ? { help: f.help } : {}),
        })),
      },
      {
        title: "English",
        pair: true,
        translateFrom: SERVICE_EN,
        fields: SERVICE_TEXT.map((f) => ({ key: `${f.key}En`, label: f.en, type: f.type, maxLength: f.max, wide: true })),
      },
    ],
  },

  serviceContent: {
    capabilities: CMS_CAPS,
    note:
      "Mỗi mục là một dòng nội dung trên trang dịch vụ (một bước quy trình, một gói, một câu FAQ…). Lưu xong là hiện ngay trên website; phần English ghi vào Wix Multilingual (trang /en), để trống thì trang tiếng Anh hiện nội dung tiếng Việt.",
    translations: { locale: "en", keys: { tieuDeEn: "tieuDe", noiDungEn: "noiDung", nhanEn: "nhan" } },
    sections: [
      {
        title: "Vị trí trên website",
        fields: [
          {
            key: "dichVu",
            label: "Dịch vụ",
            type: "select",
            reference: SERVICE_REF,
            noneLabel: "(Trang chính dịch vụ)",
            help: "Để trống cho nội dung của trang chính /dich-vu.",
          },
          { key: "phan", label: "Phần", type: "select", options: SERVICE_SECTIONS, required: true },
          { key: "thuTu", label: "Thứ tự trong phần", type: "number", help: "Số nhỏ hiện trước." },
        ],
      },
      {
        title: "Tiếng Việt",
        pair: true,
        fields: [
          { key: "tieuDe", label: "Tiêu đề", type: "text", required: true, maxLength: 300, wide: true },
          { key: "noiDung", label: "Nội dung", type: "textarea", maxLength: 3000, wide: true },
          {
            key: "nhan",
            label: "Nhãn nhỏ",
            type: "text",
            maxLength: 100,
            wide: true,
            placeholder: "VD: BƯỚC 01, 10–20 người",
            help: "Dòng nhỏ trên tiêu đề (bước / số người), nếu phần đó có.",
          },
        ],
      },
      {
        title: "English",
        pair: true,
        translateFrom: { tieuDeEn: "tieuDe", noiDungEn: "noiDung", nhanEn: "nhan" },
        fields: [
          { key: "tieuDeEn", label: "Title", type: "text", maxLength: 300, wide: true },
          { key: "noiDungEn", label: "Content", type: "textarea", maxLength: 3000, wide: true },
          { key: "nhanEn", label: "Label", type: "text", maxLength: 100, wide: true, placeholder: "E.g. STEP 01, 10–20 people" },
        ],
      },
    ],
  },

  projects: {
    capabilities: CMS_CAPS,
    note: CMS_LIVE_NOTE,
    sections: [
      {
        title: "Thông tin dự án",
        fields: [
          { key: "title", label: "Tên dự án", type: "text", required: true, maxLength: 300, wide: true },
          { key: "location", label: "Địa điểm", type: "text", maxLength: 200 },
          { key: "solution", label: "Giải pháp", type: "text", maxLength: 200 },
          { key: "brand", label: "Thương hiệu thiết bị", type: "text", maxLength: 500, wide: true, help: "Phân cách bằng dấu phẩy." },
          { key: "stt", label: "Số thứ tự", type: "number" },
          { key: "image", label: "Ảnh đại diện", type: "image" },
        ],
      },
      {
        title: "Nội dung",
        fields: [
          { key: "shortDescription", label: "Mô tả ngắn", type: "textarea", wide: true },
          { key: "application", label: "Thông tin khách hàng", type: "textarea", wide: true },
          { key: "applicationPro", label: "Ứng dụng", type: "textarea", wide: true },
          { key: "describe", label: "Mô tả chi tiết", type: "textarea", wide: true },
        ],
      },
    ],
  },

  news: {
    capabilities: { create: true, update: true, delete: true, publish: true },
    note: "Mỗi tin tức gồm 2 bài trên Wix Blog: tiếng Việt và tiếng Anh. Lưu, public và xoá áp dụng cho cả hai.",
    sections: [
      {
        title: "Tiếng Việt",
        pair: true,
        fields: [
          { key: "coverImage", label: "Ảnh bìa", type: "image", wide: true, help: "Ảnh bìa của bài tiếng Việt." },
          { key: "title", label: "Tiêu đề", type: "text", required: true, maxLength: 200, wide: true },
          { key: "excerpt", label: "Đoạn trích", type: "textarea", maxLength: 500, wide: true, help: "Để trống: Wix tự tạo từ nội dung." },
          {
            key: "content",
            label: "Nội dung",
            type: "blocks",
            wide: true,
            help: "Thêm đoạn văn, tiêu đề, ảnh và khoảng trống; dùng mũi tên để đổi thứ tự. Video, danh sách, bảng… được giữ nguyên, sửa trên Wix.",
          },
        ],
      },
      {
        title: "English",
        pair: true,
        translateFrom: { titleEn: "title", excerptEn: "excerpt", contentEn: "content" },
        fields: [
          {
            key: "coverImageEn",
            label: "Cover image",
            type: "image",
            wide: true,
            help: "Ảnh bìa của bài tiếng Anh. Để trống khi tạo bài mới: dùng ảnh bìa tiếng Việt.",
          },
          { key: "titleEn", label: "Title", type: "text", required: true, maxLength: 200, wide: true },
          { key: "excerptEn", label: "Excerpt", type: "textarea", maxLength: 500, wide: true, help: "Để trống: Wix tự tạo từ nội dung." },
          { key: "contentEn", label: "Content", type: "blocks", wide: true },
        ],
      },
    ],
  },

  events: {
    capabilities: { create: true, update: true, delete: true, publish: true },
    note: "Sự kiện tạo mới ở trạng thái Nháp; bấm Public để hiện trên website. Đã public thì không quay lại nháp được, chỉ có thể huỷ sự kiện.",
    sections: [
      {
        title: "Sự kiện",
        fields: [
          { key: "title", label: "Tên sự kiện", type: "text", required: true, maxLength: 120, wide: true },
          { key: "shortDescription", label: "Mô tả ngắn", type: "textarea", maxLength: 500, wide: true },
          { key: "startDate", label: "Bắt đầu", type: "datetime", required: true },
          { key: "endDate", label: "Kết thúc", type: "datetime", required: true },
          { key: "locationName", label: "Tên địa điểm", type: "text", required: true, maxLength: 200 },
          { key: "address", label: "Địa chỉ", type: "text", maxLength: 500 },
          { key: "mainImage", label: "Ảnh sự kiện", type: "image" },
        ],
      },
    ],
  },

  popups: {
    capabilities: CMS_CAPS,
    note:
      "Website hiện MỘT popup: popup đang bật, đang trong khoảng Bắt đầu – Kết thúc, có ngày bắt đầu mới nhất. Lưu xong là áp dụng ngay (website có thể chậm tối đa 1 phút). Trang /en dùng phần English; trường English để trống thì dùng bản tiếng Việt.",
    dateRange: { start: "batDau", end: "ketThuc" },
    sections: [
      {
        title: "Chung",
        fields: [
          {
            key: "title",
            label: "Tiêu đề (nội bộ)",
            type: "text",
            required: true,
            maxLength: 200,
            wide: true,
            help: "Chỉ để nhận biết trong danh sách, không hiện trên website.",
          },
          { key: "batTat", label: "Bật popup", type: "boolean", defaultOn: true },
          { key: "batDau", label: "Bắt đầu hiện", type: "datetime", help: "Để trống: hiện ngay." },
          { key: "ketThuc", label: "Kết thúc hiện", type: "datetime", help: "Để trống: không tự tắt." },
        ],
      },
      {
        title: "Tiếng Việt",
        pair: true,
        fields: [
          { key: "anhVi", label: "Ảnh", type: "image", required: true, wide: true },
          { key: "linkVi", label: "Link khi bấm ảnh", type: "url", wide: true, help: "VD: trang sự kiện. Để trống: bấm ảnh không mở trang nào." },
          { key: "moTaVi", label: "Mô tả ảnh", type: "textarea", maxLength: 500, wide: true, help: "Văn bản thay thế (alt) cho ảnh." },
        ],
      },
      {
        title: "English",
        pair: true,
        translateFrom: { moTaEn: "moTaVi" },
        fields: [
          { key: "anhEn", label: "Image", type: "image", wide: true, help: "Để trống: trang /en dùng ảnh tiếng Việt." },
          { key: "linkEn", label: "Link", type: "url", wide: true, help: "Để trống: dùng link tiếng Việt." },
          { key: "moTaEn", label: "Image description", type: "textarea", maxLength: 500, wide: true },
        ],
      },
    ],
  },
};

export function getContentForm(key: ContentModuleKey): ContentForm | undefined {
  return CONTENT_FORMS[key];
}

export function formFields(form: ContentForm): FormField[] {
  return form.sections.flatMap((s) => s.fields);
}

/**
 * Areas whose editor offers "Viết bằng AI" for the item's text fields (Tin tức
 * and Sự kiện have their own AI modes: article body, poster reading).
 */
export const AI_FILL_MODULES = ["solutions", "services", "serviceContent", "projects"] as const;
export type AiFillModule = (typeof AI_FILL_MODULES)[number];

export function isAiFillModule(key: string): key is AiFillModule {
  return (AI_FILL_MODULES as readonly string[]).includes(key);
}

/** Never written by AI: page addresses. */
const AI_SKIP_KEYS = new Set(["slug"]);

/**
 * Vietnamese text fields the AI may write: text / textarea / richtext, not
 * the English translation fields (those have "Dịch từ tiếng Việt") and not
 * `exclude` (e.g. locked fields).
 */
export function aiFillFields(form: ContentForm, exclude: readonly string[] = []): FormField[] {
  const english = translationKeys(form);
  return formFields(form).filter(
    (f) =>
      (f.type === "text" || f.type === "textarea" || f.type === "richtext") &&
      !english.has(f.key) &&
      !AI_SKIP_KEYS.has(f.key) &&
      !exclude.includes(f.key)
  );
}
