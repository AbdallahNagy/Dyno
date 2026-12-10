import { defineTool } from "../defineTool";
import BulkDataUpdaterIcon from "./bulk-data-updater-icon.svg";
import BulkDataUpdater from "./BulkDataUpdater";

export const bulkDataUpdaterTool = defineTool({
  id: "bulk-data-updater",
  title: "Bulk Data Updater",
  tooltip: "Update columns or set status on many records from a view or FetchXML query",
  icon: BulkDataUpdaterIcon,
  showInActivityBar: true,
  component: BulkDataUpdater,
  allowMultipleInstances: true,
});
