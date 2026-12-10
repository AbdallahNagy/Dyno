import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPageDom } from './dom'

beforeEach(() => {
  document.body.innerHTML = `
    <div data-id="telephone1-FieldSectionItemContainer" style="outline: 1px solid red"><label>Phone</label></div>
    <li data-id="tablist-SUMMARY_TAB">Summary</li>`
})

describe('createPageDom', () => {
  it('reports when a target is not in the page', () => {
    const dom = createPageDom(document)
    expect(dom.addBadge({ kind: 'field', name: 'missing' }, 'missing')).toBe(false)
    expect(dom.mark({ kind: 'section', name: 'missing' })).toBe(false)
  })

  it('copies the logical name when a badge is clicked', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    createPageDom(document).addBadge({ kind: 'field', name: 'telephone1' }, 'telephone1')

    document.querySelector<HTMLElement>('[data-dyno-lens-name]')!.click()

    expect(writeText).toHaveBeenCalledWith('telephone1')
  })

  it('restores the original outline when marks are removed', () => {
    const dom = createPageDom(document)
    const field = document.querySelector<HTMLElement>('[data-id="telephone1-FieldSectionItemContainer"]')!

    dom.mark({ kind: 'field', name: 'telephone1' })
    dom.mark({ kind: 'field', name: 'telephone1' })
    expect(field.style.outline).toContain('dashed')

    dom.removeMarks()
    expect(field.style.outline).toBe('1px solid red')
    expect(field.hasAttribute('data-dyno-lens-mark')).toBe(false)
  })
})
