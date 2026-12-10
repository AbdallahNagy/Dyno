import { describe, expect, it } from 'vitest'
import type { FormInfo } from '../bridge/protocol'
import { dynoUrl, makerPortalUrl } from './links'

const env = '69434523-cfd5-ebdb-9400-9950ed8b4841'
const tableId = '5de4cdc8-3ff4-421f-ad8f-4419b0f2bfb7'
const online: FormInfo = { entityName: 'dyt_rental', org: { url: 'https://contoso.crm4.dynamics.com', environmentId: env }, tableId, tableLookup: 'done' }

describe('makerPortalUrl', () => {
  it('opens the table in the Default Solution', () => {
    expect(makerPortalUrl(online)).toBe(
      `https://make.powerapps.com/environments/${env}/solutions/fd140aaf-4df4-11dd-bd17-0019b9312238/entities/${tableId}`,
    )
  })

  it('uses the maker portal of the org cloud', () => {
    const at = (url: string) => makerPortalUrl({ ...online, org: { url, environmentId: env } })
    expect(at('https://contoso.crm9.dynamics.com')).toMatch(/^https:\/\/make\.gov\.powerapps\.us\//)
    expect(at('https://contoso.crm.microsoftdynamics.us')).toMatch(/^https:\/\/make\.high\.powerapps\.us\//)
    expect(at('https://contoso.crm.dynamics.cn')).toMatch(/^https:\/\/make\.powerapps\.cn\//)
    expect(at('https://crm.contoso.com/sales')).toBeNull()
  })

  it('needs the environment id and the table id', () => {
    expect(makerPortalUrl({ ...online, org: { url: 'https://contoso.crm4.dynamics.com', environmentId: null } })).toBeNull()
    expect(makerPortalUrl({ ...online, tableId: null })).toBeNull()
    expect(makerPortalUrl({ ...online, org: null })).toBeNull()
  })
})

describe('dynoUrl', () => {
  it('builds the link Dyno desktop accepts', () => {
    const url = new URL(dynoUrl(online)!)
    expect(url.protocol).toBe('dyno:')
    expect(url.host).toBe('open')
    expect(Object.fromEntries(url.searchParams)).toEqual({ org: 'https://contoso.crm4.dynamics.com', table: 'dyt_rental' })
  })

  it('needs the org URL', () => {
    expect(dynoUrl({ ...online, org: null })).toBeNull()
  })
})
