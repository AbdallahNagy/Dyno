import type { TableInfo, ViewInfo } from '../bridge/protocol'

export type DynoTool = 'fetchxml-builder' | 'fetchxml-tester'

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
export function makerPortalUrl(table: TableInfo): string | null {
  const org = table.org
  if (!org?.environmentId || !table.tableId) return null
  const host = makerHost(org.url)
  if (!host) return null
  const env = encodeURIComponent(org.environmentId)
  return `https://${host}/environments/${env}/solutions/${DEFAULT_SOLUTION_ID}/entities/${encodeURIComponent(table.tableId)}`
}

/** The table's Views list in the Default Solution. Null on-premises, like the table link. */
export function makerPortalViewsUrl(table: TableInfo): string | null {
  const base = makerPortalUrl(table)
  return base ? `${base}/views` : null
}

/** The link that opens the table in Dyno's Attribute Explorer. Mirrors parseDeepLink in desktop/src/electron/deepLink.ts. */
export function dynoUrl(table: TableInfo): string | null {
  if (!table.org) return null
  const query = new URLSearchParams({ org: table.org.url, table: table.entityName })
  return `dyno://open?${query.toString()}`
}

/** Opens FetchXML Builder or FetchXML Tester on the view. */
export function dynoViewUrl(view: ViewInfo, tool: DynoTool): string | null {
  if (!view.org) return null
  const query = new URLSearchParams({
    org: view.org.url,
    table: view.entityName,
    tool,
    view: view.viewId,
    viewType: view.viewType,
  })
  return `dyno://open?${query.toString()}`
}
