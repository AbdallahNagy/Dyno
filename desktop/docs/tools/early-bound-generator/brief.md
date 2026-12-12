# Early Bound Generator

Built directly from the owner's request, not through the full research pipeline. Comparable tools: Daryl LaBar's Early Bound Generator for XrmToolBox and `pac modelbuilder build`. This tool keeps only the part the owner uses: logical names to reference from plug-ins, custom workflow activities, and other Dataverse SDK code, in a file kept in source control.

An earlier draft (pull request #67, on ModelBuilderLib with a settings file) was dropped as too complex. A second draft generated typed `Entity` classes; the owner chose constants only.

### What it does

- Lists the tables in the tab's environment (private tables are hidden).
- The user ticks tables, enters a C# namespace (default `Dataverse.Model`), and chooses **Generate**.
- Returns one file, `DataverseNames.cs`, to copy or save:
  - one `public static partial class` per table, named from the schema name, with `EntityLogicalName`
  - a nested `Fields` class with one `const string` per column, named from the schema name, with the display name as a doc comment
  - a nested enum per choice, status, status reason, and multi-select choice column, with members named from the option labels
- The file has no `using` lines, SDK types, or assembly attributes. It compiles as C# 7.3, and two generated files can sit in one project under different namespaces.
- The file header records `// Namespace:` and `// Tables:`. **Open file…** reads them back, selects those tables, and sets the namespace, so regenerating a committed file is Open file, Generate, Save. Tables the environment no longer has are named in a warning.

Not built, on purpose: typed entity classes, a LINQ service context, settings files, option filtering, Web API names (entity set names, `_x_value` lookups), relationship names, and writing into a project folder.

### Backend

`api/Dyno/Dyno.Api/Tools/EarlyBound/`

- `GET /api/early-bound/tables`: one `RetrieveMetadataChangesRequest` with entity properties only.
- `POST /api/early-bound/generate` with `{ namespace, tables }`: one `RetrieveMetadataChangesRequest` filtered to the chosen logical names, reading `LogicalName`, `SchemaName`, `DisplayName`, `AttributeOf`, and `OptionSet` of each column. Up to 500 tables. The response lists `missingTables`.
- Every column gets a constant, file and image columns included. Only helper columns with `AttributeOf` set (such as `*name` and `*yominame`) are left out.
- Labels in the file come from English (1033) when the environment has it, otherwise from the lowest language code, never from the caller's user language, so every developer generates the same file. Labels with no ASCII letters or digits become `Value<n>`.
- Output is sorted by schema name with `\n` line endings, so regenerating gives clean diffs.
- Names that would not compile are renamed: keywords get a `_` suffix, a leading digit gets a `_` prefix, and clashes with `Fields`, `EntityLogicalName`, or the enclosing type get a number suffix.

### Test evidence

- Sidecar: `dotnet test api/Dyno/Dyno.Api.Tests` passed (1110 tests, 21 for this tool).
- Generated output for realistic metadata (every column type, helper columns, party list, file and image columns, clashing names) compiled with no warnings in a `net462` project with `LangVersion 7.3` against `Microsoft.CrmSdk.CoreAssemblies`, next to a second generated file, and ran.
- Desktop: typecheck, lint, `npm test`, and `build:renderer` passed. The smoke test "a community tool stuck in an infinite loop leaves the shell responsive" is flaky on this machine and unrelated.
