---
name: dyno-data
description: Read, create, update, upsert, associate and delete Dataverse records with Dyno. Use for querying data, loading or fixing records, bulk updates, sample data, or deleting records.
---

# Records with Dyno

## Read

- Get exact column names first: `inspect_schema` kind column with `table` and a `filter`.
- `records_query`: always pass `columns`, a `filter`, and a `pageSize` sized to what you need. Use FetchXML for joins and aggregates. Fetch the next page (`page` plus `pagingCookie`) only when you need it.
- Before a bulk change, count the rows with a FetchXML aggregate.

## Write

- `records_write` takes up to 100 operations: batch them instead of one call per record.
- Set `allOrNothing` when partial data would be wrong, for example a header with its lines.
- For loads you may run again, upsert by alternate key so a second run changes nothing. Otherwise create parents first and use the ids the result returns.
- Values: lookups `{"$type":"EntityReference","logicalName":"account","id":"..."}`, choices `{"$type":"OptionSetValue","value":1}`, money with `Money`, dates with `DateTime` in UTC ISO format.
- Sample data: realistic, 5 to 20 rows per table, and marked (for example a "[Sample]" name prefix) so it can be found and deleted later.

## Delete

- `records_delete` always asks. Prefer ids or alternate keys.
- With a `query`, set `maxCount` to the count you just measured, not to the maximum.
- Records only: components are removed with `remove`, and schema changes go through `table_apply`.
