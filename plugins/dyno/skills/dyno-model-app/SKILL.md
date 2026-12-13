---
name: dyno-model-app
description: Design and build Dataverse tables, columns, choices, forms, views, security roles and model-driven apps with Dyno's apply tools. Use when asked to create or change a table, column, form, view, dashboard, app, site map or security role.
---

# Model-driven apps with Dyno

## Order

One call per component, in this order: global choices (`choice_apply`), tables (`table_apply`), forms (`form_apply`), views (`view_apply`), web resources if any (`webresource_apply`), roles (`role_apply`), then the app (`app_apply`). A lookup needs its target table first. `app_apply` names forms, views and roles that must already exist.

## Tables

- Schema names are the prefix plus PascalCase, singular: `con_Project`. Set `displayName` in title case and `pluralName`.
- `ownership` user for business records, organization for reference or configuration data. It is fixed once created.
- Turn on notes, activities, queues or connections only when asked: none can be turned off again.
- Name a lookup after what it points to, such as `con_Account` for a lookup to account. Give every column a `description`.
- `requiredLevel` required only when a record means nothing without the value; otherwise recommended or none.
- Options used by one column are a local choice. Options shared by two or more columns are a global choice (`choice_apply`), referenced with `globalChoice`.
- Model a record's lifecycle with `statusReasons` on the built-in status, not a separate "Status" choice column.
- Add an alternate key for every external or integration id.
- Size text `maxLength` to the data instead of the maximum.
- Put show, hide, require and default logic in `businessRules` before reaching for JavaScript.

## Main form

Read the form first (`inspect_ui` kind form). A new custom table's main form is "Information". Send the whole `layout` in one call, with `operations` for subgrids in the same call.

- First tab "General": a "Summary" section with the primary name, owner and the 3 to 6 fields users fill first; then sections grouped by purpose (Details, Dates, Financials).
- At most about 12 fields per section, ordered the way users fill them, not in schema order. A field appears once per form.
- Use a second section column only when a tab has two balanced groups.
- Child records go in a "Related" tab: one `addSubgrid` per child table, with its `relationship` and a public view.
- Leave system columns (created on, modified by) off the main form unless asked.
- A quick create form (`formType` quickCreate) has one section with only the required and key fields, at most 6.
- To show a field with a custom control (toggle, code component), use the `setControl` operation with the control's name and any required `controlParameters`. `removeControl` puts the field back to its default control. Never import a form through a carrier solution for this.

## Views

A new table already has Active and Inactive public views. List them with `inspect_ui` kind view and update them by name instead of creating duplicates.

- Active view, the default: filter statecode eq 0; primary name first, then the 4 to 6 columns users scan for; sort by primary name, or by modifiedon descending for work queues; widths 100 to 300.
- Inactive view: the same columns, statecode eq 1.
- `quickFind`: `findColumns` are the primary name and any business id; columns as in the Active view.
- `lookup`: the primary name and 1 or 2 columns that tell records apart.
- `associated`: the columns that matter from the parent record.

## Roles

- One role per persona. Users get basic or local depths; deep and global only for managers and administrators.
- A role starts empty. Add read on every table your lookups point to, and append on a table plus appendTo on the table it looks up.
- Add users or teams only when the user names them. Setting a depth to none takes a privilege away and always asks.

## App

- `uniqueName` is the prefix plus PascalCase. List each table with only the forms and views users need.
- `siteMap`: one area, groups by business purpose, the tables as subareas. Add dashboards only when you built them.
- `roles`: the roles you created for it.
