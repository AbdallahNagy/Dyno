---
seoTitle: "Classic Workflows Viewer for Dynamics 365 | Dyno"
seoDescription: "Find any classic workflow or action in Dataverse and read its trigger, conditions, steps and the values each step sets, without the classic designer."
xrmToolBoxEquivalent: "Dataverse Process Mapper"
features:
  - Find classic workflows and actions by name, table, status or source
  - Read every step in order, with its conditions and branches
  - See the values each step sets, and where they come from
  - See when a process runs, how it runs, and as whom
  - See an action's input and output arguments
  - Open the child workflows that a process starts
---

## Read a process without the classic designer

Many Dynamics 365 and Dataverse environments still depend on classic workflows and actions. To learn what one does, you normally open the classic designer in a browser and click through its steps one window at a time. Classic Workflows Viewer reads the process from your environment and shows all of it in one place.

Search by name, or filter by kind, table, status, and custom or managed. For an action, the search also covers its message name.

## Every step, with its values

The steps are an indented list that reads from top to bottom. Conditions are written out with their branches below them, and each step shows what it sets: columns, email recipients and text, inputs of custom steps and actions, and the message of a stop step. Values that are filled in when the process runs show the table and column they come from. When a step starts a child workflow, you can open it and go back.

If the tool cannot read a value or a step, it says so in its place and still shows everything around it.

## Settings, arguments and definition

Next to the steps you see when the process starts, which columns it watches, whether it runs in the background or in real time, its scope, and as whom it runs. Actions also list their input and output arguments. The Definition tab shows the original XAML, ready to copy.

## When to use it

- Finding out what an inherited workflow does before you change or replace it.
- Rebuilding a classic workflow as a cloud flow or plug-in, with every condition and value in view.
- Checking why a column changes when a record is saved.
- Comparing two processes, each open in its own tab.

The tool is read-only. It does not change, start, or turn off any process.
