---
seoTitle: "Early Bound Generator: Dataverse Logical Names in C# | Dyno"
seoDescription: "Generate one C# file of Dataverse table, column, and choice logical names for plug-ins and custom workflows. No settings files, no SDK types. Free and open source."
xrmToolBoxEquivalent: "Early Bound Generator"
features:
  - One C# file with a static class per table
  - A constant for every column logical name, file and image columns included
  - An enum for every choice, status, and multi-select choice column
  - No SDK types or assembly attributes, so it compiles in any project, C# 7.3 and later
  - Open a file you generated before to pick the same tables again
  - The same file for every developer, whatever their Dataverse language
---

## Logical names you can commit

Early Bound Generator turns the tables you pick into one C# file of constants. Each table gets a static class with its logical name, a `Fields` class with one constant per column, and an enum per choice column:

```csharp
var query = new QueryExpression(Account.EntityLogicalName)
{
    ColumnSet = new ColumnSet(Account.Fields.Name, Account.Fields.IndustryCode),
};
target[Account.Fields.IndustryCode] = new OptionSetValue((int)Account.IndustryCode.Accounting);
```

A typo in a logical name becomes a compile error instead of a run-time fault, and renaming or removing a column shows up as a diff in source control.

## Regenerate in one click

The top of the file records its namespace and tables. Choose **Open file…**, pick the file in your repository, and choose **Generate**. The same tables are selected and the new file replaces the old one. Tables that no longer exist in the environment are named, so nothing drops out unnoticed.

## When to use it

- Writing plug-ins, custom workflow activities, or console tools with the Dataverse SDK.
- Keeping table, column, and choice names in source control next to the code that uses them.

Early Bound Generator only reads metadata, so it is safe to use against production.
