export interface ProductImageFields {
  id: string;
  imageUrl: string;
  imageFallbackUrl?: string;
}

export function applyProductImageManifest<T extends ProductImageFields>(
  product: T,
  manifest: Readonly<Record<string, string>>,
): T {
  const mapped = manifest[product.id];
  if (
    mapped &&
    (!product.imageUrl || !product.imageUrl.trim() || product.imageUrl.startsWith("/api/media/"))
  ) {
    return { ...product, imageUrl: mapped, imageFallbackUrl: product.imageUrl };
  }
  return product;
}
