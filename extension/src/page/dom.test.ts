import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPageDom, readViewFromLocation } from './dom'

beforeEach(() => {
  document.body.innerHTML = `
    <div data-id="telephone1-FieldSectionItemContainer" style="outline: 1px solid red"><label>Phone</label></div>
    <li data-id="tablist-SUMMARY_TAB">Summary</li>`
})

describe('readViewFromLocation', () => {
  const viewId = 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE'
  const win = (search: string) => ({ location: { search } }) as unknown as Window

  it('reads a system or personal view from the URL and normalizes the id', () => {
    expect(readViewFromLocation(win(`?pagetype=entitylist&etn=account&viewid={${viewId}}&viewtype=1039`))).toEqual({
      entityName: 'account',
      viewId: viewId.toLowerCase(),
      viewType: 'savedquery',
    })
    expect(readViewFromLocation(win(`?pagetype=entitylist&etn=contact&viewid=${viewId}&viewtype=4230`))).toEqual({
      entityName: 'contact',
      viewId: viewId.toLowerCase(),
      viewType: 'userquery',
    })
  })

  it('returns null when the URL is not a view or the id is not a GUID', () => {
    expect(readViewFromLocation(win('?pagetype=entityrecord&etn=account'))).toBeNull()
    expect(readViewFromLocation(win(`?pagetype=entitylist&etn=account&viewid=${viewId}&viewtype=1`))).toBeNull()
    expect(readViewFromLocation(win('?pagetype=entitylist&etn=account&viewid=not-a-guid&viewtype=1039'))).toBeNull()
    expect(readViewFromLocation(win(''))).toBeNull()
  })
})

describe('createPageDom', () => {
  it('reports when a target is not in the page', () => {
    const dom = createPageDom(document)
    expect(dom.addBadge({ kind: 'field', name: 'missing' }, 'missing')).toBe(false)
  })

  it('copies the logical name when a badge is clicked', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    createPageDom(document).addBadge({ kind: 'field', name: 'telephone1' }, 'telephone1')

    document.querySelector<HTMLElement>('[data-dyno-lens-name]')!.click()

    expect(writeText).toHaveBeenCalledWith('telephone1')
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
