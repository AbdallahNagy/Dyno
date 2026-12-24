import { RELEASED_TOOLS, type PublicTool } from "../../../desktop/src/ui/tools/publicCatalog";

export { RELEASED_TOOLS, type PublicTool };

/** Site-relative path of a tool page, in the trailing-slash form the site serves. */
export const toolPath = (id: string) => `/tools/${id}/`;
