import { describe, expect, it } from 'vitest'
import { dynoUrl, makerPortalUrl } from './links'

const env = '6f2e1a0b-1c2d-4e5f-8a9b-0c1d2e3f4a5b'
const online = { entityName: 'account', org: { url: 'https://contoso.crm4.dynamics.com', environmentId: env } }

describe('makerPortalUrl', () => {
  it('opens the table in the default solution of the environment', () => {
    expect(makerPortalUrl(online)).toBe(`https://make.powerapps.com/e/${env}/s/fd140aaf-4df4-11dd-bd17-0019b9312238/entity/account`)
  })

  it('uses the maker portal of the org cloud', () => {
    const at = (url: string) => makerPortalUrl({ ...online, org: { url, environmentId: env } })
    expect(at('https://contoso.crm9.dynamics.com')).toMatch(/^https:\/\/make\.gov\.powerapps\.us\//)
    expect(at('https://contoso.crm.microsoftdynamics.us')).toMatch(/^https:\/\/make\.high\.powerapps\.us\//)
    expect(at('https://contoso.crm.dynamics.cn')).toMatch(/^https:\/\/make\.powerapps\.cn\//)
    expect(at('https://crm.contoso.com/sales')).toBeNull()
  })

  it('needs an environment id', () => {
    expect(makerPortalUrl({ ...online, org: { url: online.org.url, environmentId: null } })).toBeNull()
    expect(makerPortalUrl({ entityName: 'account', org: null })).toBeNull()
  })
})

describe('dynoUrl', () => {
  it('builds the link Dyno desktop accepts', () => {
    const url = new URL(dynoUrl(online)!)
    expect(url.protocol).toBe('dyno:')
    expect(url.host).toBe('open')
    expect(Object.fromEntries(url.searchParams)).toEqual({ org: 'https://contoso.crm4.dynamics.com', table: 'account' })
  })

  it('needs the org URL', () => {
    expect(dynoUrl({ entityName: 'account', org: null })).toBeNull()
  })
})
