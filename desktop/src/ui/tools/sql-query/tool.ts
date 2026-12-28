import { defineTool } from "../defineTool";
import SqlQueryIcon from "./sql-query-icon.svg";
import SqlQuery from "./SqlQuery";

export const sqlQueryTool = defineTool({
  id: "sql-query",
  title: "SQL Query",
  tooltip: "Query Dataverse with SQL",
  icon: SqlQueryIcon,
  showInActivityBar: true,
  component: SqlQuery,
  allowMultipleInstances: true,
});
