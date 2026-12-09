---
seoTitle: "Bulk Data Updater for Dataverse and Dynamics 365 | Dyno"
seoDescription: "Update columns or set status on many Dataverse records at once. Load a view or FetchXML, pick records, and run paced batches you can cancel."
xrmToolBoxEquivalent: "Bulk Data Updater"
features:
  - Load records from a system view, a personal view, pasted FetchXML, or a FetchXML file
  - Pick some or all of the returned records in a sortable grid
  - Set, clear, or copy column values, or fill text columns from a {column} template
  - Skip records that already hold the new value
  - Change status and status reason together
  - Pace batches, stop at the first error, and cancel at any time
---

## Change many records without a script

Bulk Data Updater changes column values on every record you pick from a query. It is for the jobs that are too big to do by hand in a model-driven app and too small to justify writing a console app: fixing a wrong choice value, filling a new column, clearing stale data, or closing out old records.

Start with a table and one of its system or personal views, paste your own FetchXML, or open a FetchXML file. Dyno reads every page of the result into a grid. Pick the records you want, one at a time, with Shift for a range, or all at once.

## Column changes and status changes

Add one or more column changes. Each one sets a fixed value with an editor that fits the column type, clears the column, copies the value from another column on the same record, or, for text columns, builds the text from a template such as `{firstname} {lastname}`. Turn on **Only if changed** to skip records that already hold the value, so plug-ins and audit history only see real changes.

Or switch to **Set status** to move the picked records to a status and one of its status reasons. Statuses that need their own close or qualify action, such as winning an opportunity or resolving a case, are not offered in bulk.

Before anything is written, Dyno shows the environment, the table, the number of records and every change, and reminds you that plug-ins and flows run for each record.

## Paced, visible and stoppable

Updates go out in batches with Execute Multiple, or with Update Multiple on tables that support it. You choose the batch size, a pause between batches, and whether to stop at the first error. The run view shows progress, time left, and a log of every record with its result, and failed records open in the browser. Dataverse throttling is waited out and the batch is sent again. **Cancel** finishes the current batch and stops.

## When to use it

- Correcting a choice or lookup value on every record a view returns after a data import.
- Filling a new column from an existing one, or building a display name from two text columns.
- Clearing a column on records that match a filter before you remove the column.
- Deactivating old records in one go with the right status reason.

Each tab keeps its own query and run, so you can update two record sets at the same time.
