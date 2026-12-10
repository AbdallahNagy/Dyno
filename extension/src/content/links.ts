import type { FormInfo } from '../bridge/protocol'

/** The Dyno download page, for when the dyno:// link doesn't open Dyno. */
export const DOWNLOAD_URL = 'https://dyno.abdallahnagy.com/download'

// Every solution holds the Default Solution's tables, so it opens any table.
const DEFAULT_SOLUTION_ID = 'fd140aaf-4df4-11dd-bd17-0019b9312238'

// Maker portal host for each cloud, by the org host's suffix. The first match wins.
const MAKER_HOSTS: ReadonlyArray<[suffix: string, host: string]> = [
  ['.crm9.dynamics.com', 'make.gov.powerapps.us'],
  ['.crm.microsoftdynamics.us', 'make.high.powerapps.us'],
  ['.crm.appsplatform.us', 'make.apps.appsplatform.us'],
  ['.crm.dynamics.cn', 'make.powerapps.cn'],
  ['.dynamics.com', 'make.powerapps.com'],
]

function makerHost(orgUrl: string): string | null {
  const host = new URL(orgUrl).hostname.toLowerCase()
  return MAKER_HOSTS.find(([suffix]) => host.endsWith(suffix))?.[1] ?? null
}

/** The table in the maker portal, or null when the org has no environment id (on-premises). */
export function makerPortalUrl(form: FormInfo): string | null {
  const org = form.org
  if (!org?.environmentId) return null
  const host = makerHost(org.url)
  if (!host) return null
  const env = encodeURIComponent(org.environmentId)
  return `https://${host}/e/${env}/s/${DEFAULT_SOLUTION_ID}/entity/${encodeURIComponent(form.entityName)}`
}

/** The link that opens the table in Dyno's Attribute Explorer. Mirrors parseDeepLink in desktop/src/electron/deepLink.ts. */
export function dynoUrl(form: FormInfo): string | null {
  if (!form.org) return null
  const query = new URLSearchParams({ org: form.org.url, table: form.entityName })
  return `dyno://open?${query.toString()}`
}
