---
seoTitle: "Dataverse Ribbon Editor: Edit Classic Command Bars | Dyno"
seoDescription: "Edit the classic Dataverse command bar of the tables in an unmanaged solution: add or hide buttons, change commands and their rules, check them, and publish."
xrmToolBoxEquivalent: "Ribbon Workbench"
features:
  - See a table's command bar as it looks in the app, on the form, the home grid, or a subgrid
  - Click any button to read what it runs and, in plain words, when it shows and when it is enabled
  - Add buttons, dropdowns, and split buttons right where they should appear
  - Hide built-in buttons, or customise a built-in command to change what it does
  - Edit actions and enable and display rules from the button itself
  - Review every pending change in words, with problems checked, before you publish only the changed tables
---

## See the command bar the way users see it

Ribbon Editor reads a table's classic command bar from an unmanaged solution and draws it as it looks in the app, for the form, the home grid, or a subgrid. Buttons the solution adds are outlined, buttons it hides are shown dashed and struck through, and a dot marks a button whose command the solution changes. Pick a solution, load it, and choose the application ribbon or one of its tables.

## Click a button to understand it

Selecting a button shows everything about it in one place. **When clicked** lists what the button runs, such as the JavaScript function, its library, and the parameters it passes. **Shows when** and **Enabled when** turn its display and enable rules into plain sentences, such as "Exactly one record is selected" or "The user has Write privilege on this table".

## Change it in place

Use the **+** at the end of a group to add a button, dropdown, or split button there. New ids start with the solution publisher's prefix. Give a new button a label, an icon, and a command, then add rules to it or edit them right in the panel. A built-in button can be hidden, or its command customised so you can change what it does. The **Commands and rules** view lists everything the solution defines.

## Publish

**Review and publish** lists every pending change in words, such as "Added button “Approve”" or "Hid “Delete”", and checks them for rules or commands that are not defined, ids used twice, ids without the publisher prefix, and web resources that do not exist. Publishing exports the solution again, stops if someone changed the same command bar since you loaded it, writes your changes into the solution, imports it, and publishes only the changed tables. Progress shows in the tab and in the status bar. If the import fails, the reasons from Dataverse are shown and your edits stay so you can fix them. Nothing is installed in your environment.

## When to use it

- Adding a button that calls a JavaScript function to a table's form or home grid.
- Hiding a built-in button for one table.
- Changing when a built-in button shows by copying its command and giving it your own rules.
- Reviewing which commands and rules a solution changes before you ship it.
