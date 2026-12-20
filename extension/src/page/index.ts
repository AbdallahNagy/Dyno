// Page-world entry (manifest "world": "MAIN"). It can see the page's `Xrm`
// global, which the isolated content script can't.
import { startController } from './controller'
import { createPageDom, readViewFromLocation } from './dom'
import { fetchTableMetadataId } from './metadata'
import { getFormContext, getOrgInfo, getViewFromPageContext } from './xrm'

const flag = '__dynoLensPage'
const host = window as Window & { [flag]?: boolean }

if (!host[flag]) {
  host[flag] = true
  startController({
    win: window,
    getForm: () => getFormContext(window),
    getView: () => readViewFromLocation(window) ?? getViewFromPageContext(window),
    getOrg: () => getOrgInfo(window),
    getTableId: (orgUrl, entityName) => fetchTableMetadataId(window, orgUrl, entityName),
    dom: createPageDom(document),
  })
}
