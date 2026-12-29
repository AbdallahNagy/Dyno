---
seoTitle: "SQL Query: Query Dataverse and Dynamics 365 with SQL | Dyno"
seoDescription: "Query and update Dataverse and Dynamics 365 with SQL. Join, group, export to CSV, change records safely, and convert SQL to FetchXML. Free and open source."
xrmToolBoxEquivalent: "SQL 4 CDS"
features:
  - Run SELECT statements with joins, grouping, subqueries, and temporary tables
  - Change records with INSERT, UPDATE, and DELETE, after you confirm the exact number of rows
  - Browse tables, columns, the recycle bin, and metadata in the Object Explorer, and double-click to insert a name
  - Get suggestions for tables, columns, joins, and functions as you type
  - Keep several queries open, find them again after a restart, save them as .sql files, and format them
  - Query tables, columns, and relationships through metadata tables
  - Export results to CSV or copy them to a spreadsheet
  - Convert SQL to FetchXML without running it, and FetchXML to SQL
  - Open a record in the browser from its ID
---

## Ask Dataverse questions in SQL

SQL Query lets you query Dataverse and Dynamics 365 with the SQL you already know. Write a SELECT statement, press F5 or Ctrl+Enter, and read the result in a grid. Joins, `GROUP BY`, subqueries, common table expressions, and temporary tables all work, so you can answer in one query what would take several FetchXML queries and a spreadsheet.

A script can hold several statements. Each one gets its own result set, and you can select part of the script to execute only that. An error names the line where the engine found it, or where its statement starts, and one click takes you there. While you type, the editor suggests tables, columns with their display names, and ready-made joins from the relationships in your environment.

## Find your way with the Object Explorer

The Object Explorer lists every table in the environment with its columns and display names. Double-click a name to put it into your query at the cursor, or click the green arrow on a table to see its first 1,000 rows. Three more folders hold what is hard to find elsewhere:

- **Recycle Bin**: deleted records that can still be read, such as `SELECT * FROM bin.account`.
- **Metadata**: tables about your tables, such as `metadata.attribute` for every column.
- **Programmability**: Dataverse filters for the WHERE clause, such as `createdon = lastxdays(7)`.

## Queries are files

Open as many queries as you need, each with its own results. Save one as a `.sql` file and open it again later, here or in another SQL editor. Format lays out a query with one clause per line and keeps your comments.

## SQL and FetchXML, both ways

Convert turns your SQL into FetchXML without executing it, ready for a view, a plug-in, or a flow. When FetchXML can only do part of the work, the tool says so. It also works in the other direction: paste FetchXML and get SQL that is easier to read and change.

## Change data, with a question first

A query only reads until you turn on Allow changes for it. Then INSERT, UPDATE, and DELETE work on your tables too. Each time you execute the query, Dyno shows the environment, the table, and the exact number of rows, and waits for your answer before it changes anything. It asks once per execution: for a script with several changes, the question lists them all and gives the row count of the first one. On a production environment you also type the number of rows.

- UPDATE and DELETE need a WHERE clause.
- One statement changes at most 10,000 rows, one by one. Plug-ins, workflows, and flows run as usual, and there is no way to skip them.
- When a row fails or you stop the change, Dyno says how many rows were changed and how many were not. Rows that were already changed stay changed.
- EXEC and other calls to Dataverse messages are refused.

## Your permissions, with limits

You see and change only what your own security roles allow, as in the app.

Dyno shows the first 1,000 rows of each result and tells you when there are more. Type any other row limit up to 100,000. It stops a query that reads more than about 100,000 records or reads for longer than five minutes, so a missing WHERE clause does not tie up your environment. You can cancel a query at any time.

## When to use it

- Finding duplicates or gaps in your data with `GROUP BY` and `HAVING`.
- Checking a migration by counting and joining records across tables.
- Listing every column of a type, or every table with a certain setting, from the metadata tables.
- Correcting a value on the records that a query finds.
- Writing a query in SQL and taking the FetchXML to [FetchXML Builder](/tools/fetchxml-builder/) or your code.

SQL Query is powered by [SQL 4 CDS](https://github.com/MarkMpn/Sql4Cds) by Mark Carrington.
