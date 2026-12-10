import { vi } from 'vitest'
import type { PageDom } from '../page/dom'

/** A PageDom whose labels are never in the page and whose fields always are, with every call recorded. */
export const fakeDom = () =>
  ({
    addBadge: vi.fn<PageDom['addBadge']>(() => false),
    removeBadges: vi.fn<PageDom['removeBadges']>(),
    mark: vi.fn<PageDom['mark']>(() => true),
    removeMarks: vi.fn<PageDom['removeMarks']>(),
    addDot: vi.fn<PageDom['addDot']>(() => true),
    removeDots: vi.fn<PageDom['removeDots']>(),
    scrollToField: vi.fn<PageDom['scrollToField']>(() => true),
  }) satisfies PageDom
