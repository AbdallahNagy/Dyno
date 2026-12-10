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

  it('adds one dot per changed field and removes them all', () => {
    const dom = createPageDom(document)
    expect(dom.addDot('telephone1')).toBe(true)
    expect(dom.addDot('telephone1')).toBe(true)
    expect(document.querySelectorAll('[data-dyno-lens-dot]')).toHaveLength(1)
    expect(document.querySelector('label')!.firstElementChild?.hasAttribute('data-dyno-lens-dot')).toBe(true)

    dom.removeDots()
    expect(document.querySelectorAll('[data-dyno-lens-dot]')).toHaveLength(0)
    expect(document.querySelector('label')!.textContent).toBe('Phone')
  })

  it('copes with a field that is not in the page', () => {
    const dom = createPageDom(document)
    expect(dom.addDot('missing')).toBe(false)
    expect(dom.scrollToField('missing')).toBe(false)
    expect(() => dom.removeDots()).not.toThrow()
  })

  it('scrolls a field into view', () => {
    const scrollIntoView = vi.fn()
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    expect(createPageDom(document).scrollToField('telephone1')).toBe(true)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
  })
})
