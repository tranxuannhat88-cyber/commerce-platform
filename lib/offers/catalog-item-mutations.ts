import type { OfferAttachment } from "@/types";

export interface CatalogVariantLike {
  id: string;
  product_variant_id?: string;
  name: string;
  price: string;
  compare_price: string;
}

export interface CatalogItemLike {
  id: string;
  price: string;
  enable_variants: boolean;
  variants: CatalogVariantLike[];
  enable_gallery: boolean;
  gallery: string[];
  enable_attachments: boolean;
  attachments: OfferAttachment[];
}

export function addCatalogItemVariantRow<T extends CatalogItemLike>(
  prev: readonly T[],
  itemIndex: number,
  newVariantId: string
): T[] {
  const target = prev[itemIndex];
  if (!target) return [...prev];
  if (target.variants.some((v) => v.id === newVariantId)) return [...prev];
  const nextNum = target.variants.length + 1;
  const nextItem: T = {
    ...target,
    variants: [
      ...target.variants,
      {
        id: newVariantId,
        name: `Phiên bản ${nextNum}`,
        price: target.price || "",
        compare_price: "",
      },
    ],
  };
  return prev.map((item, idx) => (idx === itemIndex ? nextItem : item));
}

export function updateCatalogItemVariantField<T extends CatalogItemLike>(
  prev: readonly T[],
  itemIndex: number,
  varIndex: number,
  field: keyof CatalogVariantLike,
  formattedValue: string
): T[] {
  const target = prev[itemIndex];
  if (!target || !target.variants[varIndex]) return [...prev];
  const nextVariants = target.variants.map((variant, idx) =>
    idx === varIndex ? { ...variant, [field]: formattedValue } : variant
  );
  const nextItem: T = { ...target, variants: nextVariants };
  return prev.map((item, idx) => (idx === itemIndex ? nextItem : item));
}

export function removeCatalogItemVariantRow<T extends CatalogItemLike>(
  prev: readonly T[],
  itemIndex: number,
  varIndex: number
): T[] {
  const target = prev[itemIndex];
  if (!target || target.variants.length <= 1) return [...prev];
  const nextItem: T = {
    ...target,
    variants: target.variants.filter((_, idx) => idx !== varIndex),
  };
  return prev.map((item, idx) => (idx === itemIndex ? nextItem : item));
}

export function addCatalogItemGalleryPhotos<T extends CatalogItemLike>(
  prev: readonly T[],
  itemIndex: number,
  base64List: readonly string[]
): T[] {
  const target = prev[itemIndex];
  if (!target) return [...prev];
  const existing = target.gallery || [];
  const uniqueNew = base64List.filter((img) => !existing.includes(img));
  const combined = [...existing, ...uniqueNew].slice(0, 5);
  const nextItem: T = {
    ...target,
    enable_gallery: true,
    gallery: combined,
  };
  return prev.map((item, idx) => (idx === itemIndex ? nextItem : item));
}

export function removeCatalogItemGalleryPhoto<T extends CatalogItemLike>(
  prev: readonly T[],
  itemIndex: number,
  photoIndex: number
): T[] {
  const target = prev[itemIndex];
  if (!target) return [...prev];
  const filtered = (target.gallery || []).filter((_, idx) => idx !== photoIndex);
  const nextItem: T = {
    ...target,
    gallery: filtered,
    enable_gallery: filtered.length > 0,
  };
  return prev.map((item, idx) => (idx === itemIndex ? nextItem : item));
}

export function addCatalogItemAttachment<T extends CatalogItemLike>(
  prev: readonly T[],
  itemIndex: number,
  newAttachment: OfferAttachment
): T[] {
  const target = prev[itemIndex];
  if (!target) return [...prev];
  const existingAtts = target.attachments || [];
  const nextAtts = existingAtts.some((a) => a.id === newAttachment.id || a.name === newAttachment.name)
    ? existingAtts
    : [...existingAtts, newAttachment];
  const nextItem: T = {
    ...target,
    enable_attachments: true,
    attachments: nextAtts,
  };
  return prev.map((item, idx) => (idx === itemIndex ? nextItem : item));
}

export function removeCatalogItemAttachment<T extends CatalogItemLike>(
  prev: readonly T[],
  itemIndex: number,
  attId: string
): T[] {
  const target = prev[itemIndex];
  if (!target) return [...prev];
  const filtered = (target.attachments || []).filter((a) => a.id !== attId);
  const nextItem: T = {
    ...target,
    attachments: filtered,
    enable_attachments: filtered.length > 0,
  };
  return prev.map((item, idx) => (idx === itemIndex ? nextItem : item));
}
