# Early Bound Generator

Built directly from the owner's request, not through the full research pipeline. Comparable tools: Daryl LaBar's Early Bound Generator for XrmToolBox and `pac modelbuilder build`. This tool keeps only the part the owner uses: logical names to reference from plug-ins, custom workflow activities, and other Dataverse SDK code, in a file kept in source control.

An earlier draft (pull request #67, on ModelBuilderLib with a settings file) was dropped as too complex. A second draft generated typed `Entity` classes; the owner chose constants only.

An earlier version wrote all tables into one file and re-read its header to regenerate; the owner asked for one file per table in a project folder instead.

### What it does

- Lists the tables in the tab's environment (private tables are hidden).
- The user chooses a **project folder** in their source code (a native folder picker), or picks one from the recent-projects list (up to 8, remembered on this computer in local storage with its namespace).
- The folder is the project; there is no settings file. Each generated file's header has `// Table: <logical name>` and `// Namespace: <namespace>`. Opening a folder scans its `.cs` files (not subfolders), ticks the tables that already have a file, marks them **In folder**, and takes the namespace most files use. Tables in the folder that the environment lacks are named in a warning and left alone.
- The user ticks more tables, sets the namespace (default `Dataverse.Model`), and chooses **Generate**. The toolbar says beforehand how many files are new and how many are regenerated.
- **Generate** writes one file per table, named from the table class (`Account.cs`, `new_Project.cs`):
  - one `public static partial class` named from the schema name, with `EntityLogicalName`
  - a nested `Fields` class with one `const string` per column, named from the schema name, with the display name as a doc comment
  - a nested enum per choice, status, status reason, and multi-select choice column, with members named from the option labels
- A table that already has a generated file keeps that file name. A file whose content did not change is not rewritten, and a file with CRLF line endings keeps them.
- Generate never deletes a file. Unticking a table only means it is not regenerated; its file stays until the user deletes it.
- Generate never overwrites a file it did not write: if `Contact.cs` exists without the generator header, it stops before writing anything and says so.
- The result pane lists each file with **New**, **Updated**, or **No changes**.
- The files have no `using` lines, SDK types, or assembly attributes. They compile as C# 7.3, and two folders with different namespaces can sit in one project.

Not built, on purpose: typed entity classes, a LINQ service context, settings files, option filtering, Web API names (entity set names, `_x_value` lookups), relationship names, deleting files, and subfolders.

### Backend

`api/Dyno/Dyno.Api/Tools/EarlyBound/`

- `GET /api/early-bound/tables`: one `RetrieveMetadataChangesRequest` with entity properties only.
- `POST /api/early-bound/folder` with `{ folder }`: scans the folder's generated files and returns `{ folder, namespace, files: [{ table, fileName }] }`. Needs no environment.
- `POST /api/early-bound/generate` with `{ folder, namespace, tables }`: one `RetrieveMetadataChangesRequest` filtered to the chosen logical names, reading `LogicalName`, `SchemaName`, `DisplayName`, `AttributeOf`, and `OptionSet` of each column, then writes the files. Up to 500 tables. Returns `{ folder, files: [{ table, fileName, status }], missingTables }` with status `created`, `updated`, or `unchanged`.
- The folder must be a full path that exists. The desktop gets it from the Electron `dialog-choose-folder` IPC (main window only); the sidecar reads and writes only `*.cs` files directly in it.
- Every column gets a constant, file and image columns included. Only helper columns with `AttributeOf` set (such as `*name` and `*yominame`) are left out.
- Labels come only from English (1033), never another language, so every developer generates the same files. Without an English label, an enum member becomes `Value<n>` and a doc comment uses the schema name.
- Output is sorted by schema name with LF line endings for new files, so regenerating gives clean diffs.
- Names that would not compile are renamed: keywords get a `_` suffix, a leading digit gets a `_` prefix, and clashes with `Fields`, `EntityLogicalName`, or the enclosing type get a number suffix. A table class named `Fields` or `EntityLogicalName` gets a `Table` suffix. Class names depend only on the table's schema name, so a table's file name never changes with the selection.

### Test evidence

- Sidecar: `dotnet test api/Dyno/Dyno.Api.Tests` passed (1127 tests, 38 for this tool, including folder scan and write against a temporary folder).
- Generated files for realistic metadata (every column type, helper columns, party list, file and image columns, clashing names) were written into two folders with different namespaces, compiled with no warnings in a `net462` project with `LangVersion 7.3` against `Microsoft.CrmSdk.CoreAssemblies`, and ran. A second run reported every file unchanged.
- Desktop: typecheck, lint, `npm test`, and `build:renderer` passed.
