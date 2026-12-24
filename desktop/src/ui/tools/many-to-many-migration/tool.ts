import { defineTool } from "../defineTool";
import ManyToManyMigrationIcon from "./many-to-many-migration-icon.svg";
import ManyToManyMigration from "./ManyToManyMigration";

export const manyToManyMigrationTool = defineTool({
  id: "many-to-many-migration",
  title: "Many-to-Many Migration",
  tooltip: "many-to-many migration",
  icon: ManyToManyMigrationIcon,
  showInActivityBar: true,
  component: ManyToManyMigration,
  allowMultipleInstances: true,
});
