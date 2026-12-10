import type { FormInfo } from '../bridge/protocol'

/** The Dyno download page, for when the dyno:// link doesn't open Dyno. */
export const DOWNLOAD_URL = 'https://dyno.abdallahnagy.com/download'

// The Default Solution holds every table.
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

/**
 * The table in the Default Solution in the maker portal. Null without an
 * environment id (on-premises) or before the table's metadata id is known.
 */
export function makerPortalUrl(form: FormInfo): string | null {
  const org = form.org
  if (!org?.environmentId || !form.tableId) return null
  const host = makerHost(org.url)
  if (!host) return null
  const env = encodeURIComponent(org.environmentId)
  return `https://${host}/environments/${env}/solutions/${DEFAULT_SOLUTION_ID}/entities/${encodeURIComponent(form.tableId)}`
}

/** The link that opens the table in Dyno's Attribute Explorer. Mirrors parseDeepLink in desktop/src/electron/deepLink.ts. */
export function dynoUrl(form: FormInfo): string | null {
  if (!form.org) return null
  const query = new URLSearchParams({ org: form.org.url, table: form.entityName })
  return `dyno://open?${query.toString()}`
}
