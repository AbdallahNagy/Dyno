---
seoTitle: "Early Bound Generator: Dataverse Logical Names in C# | Dyno"
seoDescription: "Generate one C# file per Dataverse table with its column and choice logical names, straight into your source folder. No settings files, no SDK types. Free and open source."
xrmToolBoxEquivalent: "Early Bound Generator"
features:
  - One C# file per table, written straight into a folder in your source code
  - A constant for every column logical name, file and image columns included
  - An enum for every choice, status, and multi-select choice column
  - No SDK types or assembly attributes, so it compiles in any project, C# 7.3 and later
  - Pick the folder again and the tables it holds are already ticked
  - The same files for every developer, whatever their Dataverse language
---

## Logical names you can commit

Early Bound Generator writes one C# file per table into a folder you choose, such as `Model` in your plug-in project. Each table gets a static class with its logical name, a `Fields` class with one constant per column, and an enum per choice column:

```csharp
var query = new QueryExpression(Account.EntityLogicalName)
{
    ColumnSet = new ColumnSet(Account.Fields.Name, Account.Fields.IndustryCode),
};
target[Account.Fields.IndustryCode] = new OptionSetValue((int)Account.IndustryCode.Accounting);
```

A typo in a logical name becomes a compile error instead of a run-time fault, and a new or removed column shows up as a diff in source control.

## The folder is the project

There is no settings file. Each generated file is marked with a `GeneratedCode` attribute and an auto-generated comment, and its `EntityLogicalName` constant says which table it holds, so when you choose the folder again, or pick it from the recent list, the tables it already holds are ticked. Tick more tables if you need them and choose **Generate**: existing files are regenerated with the environment's current columns and choices, and new tables get new files. Files that did not change are left untouched.

Early Bound Generator never deletes a file, and never overwrites a file it did not write.

## When to use it

- Writing plug-ins, custom workflow activities, or console tools with the Dataverse SDK.
- Keeping table, column, and choice names in source control next to the code that uses them.

Early Bound Generator only reads metadata, so it is safe to use against production.
