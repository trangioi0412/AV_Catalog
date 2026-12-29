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

import type { ContentModuleKey } from "./contentModules";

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
}

export interface FormSection {
  title: string;
  fields: FormField[];
  /** Consecutive `pair` sections sit side by side on wide screens (e.g. Vietnamese | English). */
  pair?: boolean;
  /** Offers "translate from Vietnamese": target field key → source field key (same type). */
  translateFrom?: Record<string, string>;
}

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
        title: "Chung",
        fields: [{ key: "coverImage", label: "Ảnh bìa", type: "image", help: "Dùng cho cả bài tiếng Việt và tiếng Anh." }],
      },
      {
        title: "Tiếng Việt",
        pair: true,
        fields: [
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
};

export function getContentForm(key: ContentModuleKey): ContentForm | undefined {
  return CONTENT_FORMS[key];
}

export function formFields(form: ContentForm): FormField[] {
  return form.sections.flatMap((s) => s.fields);
}
