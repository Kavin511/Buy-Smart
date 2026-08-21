import type { Attributes, ProductCategory } from '@buy-smart/core';
import { extractAttributes } from '@buy-smart/core';

/** Merge a marketplace's own attribute map with what we can read off the title. */
export function extractAttributesFor(
  title: string,
  category: ProductCategory,
  provided?: Readonly<Record<string, string>>,
): Attributes {
  return extractAttributes(title, { category, ...(provided ? { provided } : {}) });
}
