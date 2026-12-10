import { isMetadataId } from '../bridge/protocol'

// Dataverse logical names: lowercase letters, digits and underscores. Checked
// before the name goes into a URL.
const LOGICAL_NAME = /^[a-z][a-z0-9_]{0,127}$/

/**
 * The table's metadata id, which the maker portal URL needs. `Xrm` doesn't
 * expose it, so this asks the org's Web API. It's the extension's only
 * request: same origin as the page, with the session the page already has,
 * and only the id. Null when the org isn't the page's own or the request fails.
 */
export async function fetchTableMetadataId(win: Window, orgUrl: string, entityName: string): Promise<string | null> {
  if (!LOGICAL_NAME.test(entityName)) return null
  try {
    const org = new URL(orgUrl)
    if (org.origin !== win.location.origin) return null
    const base = `${org.origin}${org.pathname.replace(/\/+$/, '')}`
    const response = await win.fetch(`${base}/api/data/v9.2/EntityDefinitions(LogicalName='${entityName}')?$select=MetadataId`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json', 'OData-MaxVersion': '4.0', 'OData-Version': '4.0' },
    })
    if (!response.ok) return null
    const body: unknown = await response.json()
    const id = typeof body === 'object' && body !== null ? (body as { MetadataId?: unknown }).MetadataId : null
    return isMetadataId(id) ? id.toLowerCase() : null
  } catch {
    return null
  }
}
