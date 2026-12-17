"use client";

/**
 * Picks which of a product row's image URLs are uploaded to Wix Media / CMS,
 * and which one is the main image. The result keeps the main image first.
 */
import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ImageOff, Star } from "lucide-react";

/** Render only while open, with `key` = row key, so state starts from `picked`. */
interface Props {
  title: string;
  images: string[];
  /** Current pick (main first); undefined = no pick yet (all images). */
  picked: string[] | undefined;
  onClose: () => void;
  onSave: (picked: string[]) => void;
}

export function ImagePickerDialog({ title, images, picked, onClose, onSave }: Props) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(picked ?? images));
  const [main, setMain] = useState<string | null>(() => (picked ?? images)[0] ?? null);
  const [broken, setBroken] = useState<Set<string>>(new Set());

  const toggle = (url: string) => {
    const next = new Set(selected);
    if (next.has(url)) {
      next.delete(url);
      if (main === url) setMain(images.find((u) => next.has(u)) ?? null);
    } else {
      next.add(url);
      if (!main) setMain(url);
    }
    setSelected(next);
  };

  const setAsMain = (url: string) => {
    setSelected((prev) => new Set(prev).add(url));
    setMain(url);
  };

  function save() {
    const ordered = images.filter((u) => selected.has(u));
    const result = main && selected.has(main) ? [main, ...ordered.filter((u) => u !== main)] : ordered;
    onSave(result);
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Chọn ảnh upload lên CMS</DialogTitle>
          <DialogDescription className="break-words">
            {title} · Đã chọn {selected.size}/{images.length} ảnh. Ảnh có ngôi sao là ảnh chính.
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setSelected(new Set(images));
              if (!main) setMain(images[0] ?? null);
            }}
          >
            Chọn tất cả
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setSelected(new Set());
              setMain(null);
            }}
          >
            Bỏ chọn tất cả
          </Button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-[60vh] overflow-y-auto p-1">
          {images.map((url, i) => {
            const isSelected = selected.has(url);
            const isMain = main === url && isSelected;
            return (
              <div
                key={url}
                className={`relative rounded-lg border-2 overflow-hidden cursor-pointer transition ${
                  isSelected ? "border-primary" : "border-border/60 opacity-60"
                }`}
                onClick={() => toggle(url)}
              >
                <div className="aspect-square bg-muted flex items-center justify-center">
                  {broken.has(url) ? (
                    <ImageOff className="w-6 h-6 text-muted-foreground" />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element -- external crawler URLs, preview only
                    <img
                      src={url}
                      alt={`Ảnh ${i + 1}`}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                      onError={() => setBroken((prev) => new Set(prev).add(url))}
                    />
                  )}
                </div>
                <div className="absolute top-1.5 left-1.5" onClick={(e) => e.stopPropagation()}>
                  <Checkbox checked={isSelected} onCheckedChange={() => toggle(url)} aria-label={`Chọn ảnh ${i + 1}`} />
                </div>
                <button
                  type="button"
                  className={`absolute top-1 right-1 rounded-full p-1 bg-background/80 ${
                    isMain ? "text-amber-500" : "text-muted-foreground hover:text-amber-500"
                  }`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setAsMain(url);
                  }}
                  title="Đặt làm ảnh chính"
                  aria-label={`Đặt ảnh ${i + 1} làm ảnh chính`}
                >
                  <Star className="w-4 h-4" fill={isMain ? "currentColor" : "none"} />
                </button>
                <p className="px-1.5 py-1 text-[10px] text-muted-foreground truncate" title={url}>
                  {i + 1}. {url.split("/").pop()}
                </p>
              </div>
            );
          })}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Huỷ
          </Button>
          <Button onClick={save}>Lưu ({selected.size} ảnh)</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
