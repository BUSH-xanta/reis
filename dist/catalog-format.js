export function parseCatalog(document) {
  if (!Array.isArray(document?.items) || !document.items.length || document.items.length > 10_000) {
    throw new Error('Каталог товаров недоступен.');
  }
  const ids = new Set();
  return document.items.map(item => {
    if (typeof item?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(item.id) || ids.has(item.id) ||
        typeof item.name !== 'string' || !item.name.trim() || item.name.length > 150 ||
        typeof item.category !== 'string' || !item.category.trim() || item.category.length > 60 ||
        !Number.isSafeInteger(item.price_kopecks) || item.price_kopecks < 0 || item.price_kopecks > 100_000_000) {
      throw new Error('Каталог товаров повреждён.');
    }
    ids.add(item.id);
    return { id: item.id, name: item.name, category: item.category, price: item.price_kopecks };
  });
}
