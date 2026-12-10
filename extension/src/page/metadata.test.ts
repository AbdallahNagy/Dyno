import { describe, expect, it, vi } from 'vitest'
import { fetchTableMetadataId } from './metadata'

const org = 'https://contoso.crm4.dynamics.com'
const id = '5DE4CDC8-3FF4-421F-AD8F-4419B0F2BFB7'

function fakeWindow(respond: () => Promise<Response> | Response, origin = org) {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => respond())
  return { win: { location: { origin }, fetch } as unknown as Window, fetch }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe('fetchTableMetadataId', () => {
  it('asks the org Web API for the id only, with the page session', async () => {
    const { win, fetch } = fakeWindow(() => json({ MetadataId: id }))
    expect(await fetchTableMetadataId(win, org, 'dyt_rental')).toBe(id.toLowerCase())

    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe(`${org}/api/data/v9.2/EntityDefinitions(LogicalName='dyt_rental')?$select=MetadataId`)
    expect(init?.credentials).toBe('same-origin')
    expect(init?.method).toBeUndefined()
  })

  it('keeps an on-premises org path', async () => {
    const { win, fetch } = fakeWindow(() => json({ MetadataId: id }), 'https://crm.contoso.com')
    await fetchTableMetadataId(win, 'https://crm.contoso.com/sales/', 'account')
    expect(fetch.mock.calls[0][0]).toBe("https://crm.contoso.com/sales/api/data/v9.2/EntityDefinitions(LogicalName='account')?$select=MetadataId")
  })

  it('never calls another origin or sends an unsafe table name', async () => {
    const { win, fetch } = fakeWindow(() => json({ MetadataId: id }))
    expect(await fetchTableMetadataId(win, 'https://other.crm.dynamics.com', 'account')).toBeNull()
    expect(await fetchTableMetadataId(win, org, "account')/x")).toBeNull()
    expect(await fetchTableMetadataId(win, 'not a url', 'account')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['an error status', () => json({ error: { message: 'Not found' } }, 404)],
    ['a body without an id', () => json({})],
    ['a malformed id', () => json({ MetadataId: 'x' })],
    ['a body that is not JSON', () => new Response('<html>', { status: 200 })],
    ['a network failure', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('returns null for %s', async (_name, respond) => {
    const { win } = fakeWindow(respond)
    expect(await fetchTableMetadataId(win, org, 'account')).toBeNull()
  })
})
