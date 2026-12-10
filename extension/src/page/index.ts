// Page-world entry (manifest "world": "MAIN"). It can see the page's `Xrm`
// global, which the isolated content script can't.
import { startController } from './controller'
import { createPageDom } from './dom'
import { getFormContext, getOrgInfo, getTableMetadataId } from './xrm'

const flag = '__dynoLensPage'
const host = window as Window & { [flag]?: boolean }

if (!host[flag]) {
  host[flag] = true
  startController({ win: window, getForm: () => getFormContext(window), getOrg: () => getOrgInfo(window),
    getTableId: (entityName) => getTableMetadataId(window, entityName),
    dom: createPageDom(document) })
}
