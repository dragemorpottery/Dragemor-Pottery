// Stable, individually crawlable image URLs; the first image keeps its existing URL.
export function productPhotoUrls(base, productId, imageCount, legacyPhoto = '') {
  const count = Math.min(1000, Math.max(0, Math.floor(Number(imageCount) || 0)));
  if (!count) return legacyPhoto ? [base + '/' + (legacyPhoto.startsWith('/') ? legacyPhoto.slice(1) : legacyPhoto)] : [];
  const first = base + '/api/products?image=1&id=' + encodeURIComponent(productId);
  return Array.from({length: count}, (_, i) => i === 0 ? first : first + '&photo=' + (i + 1));
}

// Photo numbering is one-based in URLs. No arbitrary SQL indexes or malformed input.
export function photoIndexFromQuery(value) {
  if (value === undefined) return 0;
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,3}$/.test(value) || Number(value) > 1000) return null;
  return Number(value) - 1;
}
