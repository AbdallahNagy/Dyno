import { defineTool } from "../defineTool";
import ClassicWorkflowsIcon from "./classic-workflows-icon.svg";
import ClassicWorkflowsViewer from "./ClassicWorkflowsViewer";

export const classicWorkflowsTool = defineTool({
  id: "classic-workflows-viewer",
  title: "Classic Workflows Viewer",
  tooltip: "Find classic workflows and actions and read their steps",
  icon: ClassicWorkflowsIcon,
  showInActivityBar: true,
  component: ClassicWorkflowsViewer,
  allowMultipleInstances: true,
});
