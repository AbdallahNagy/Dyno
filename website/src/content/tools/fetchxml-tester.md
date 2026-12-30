---
seoTitle: "FetchXML Tester: Run FetchXML Queries in Dataverse | Dyno"
seoDescription: "Paste a FetchXML query, format it, run it against Dataverse, and keep named queries in ordered, shareable collections. Free, open-source tool."
xrmToolBoxEquivalent: "FetchXml Tester"
features:
  - Paste or type raw FetchXML
  - Format the XML, comments included
  - Run the query's filters, joins, and order exactly as written
  - See each record's primary column, ID, and created date
  - See how many records were fetched and how many match in total
  - See dates, choices, and lookups the way Dynamics shows them
  - Click a result row to open the record in the browser
  - Save named queries to a local library and search it later
  - Group queries into ordered collections, such as deployment steps
  - Export a collection to a file and import it on another machine
---

## Run FetchXML and see the records it finds

FetchXML Tester is a fast way to run a FetchXML query against Dataverse or Dynamics 365. Paste the query, format it, and run it. The results appear in a grid, with the number of records fetched and the total number that match, such as "50 records fetched - 1,246 total matching records".

Your filters, joins, order, and paging run exactly as you wrote them, which makes it ideal for checking FetchXML copied from code, a view, a report, or a flow. For each record, the grid shows the primary column, the ID, and when it was created, under their display names. Totals and distinct values keep the columns your query defines.

## Values you can read

Results show formatted dates and currency, option labels, and lookup names, the way Dynamics 365 shows them, instead of raw values.

## A library of your queries

Save a query with a name and a description and it goes into a local library on your machine. Search the library by name, table, description, query text, or environment, and click a saved query to load it. You can see the queries for the current environment or for all of them.

## Ordered collections you can share

Group related queries into collections, such as the steps of a deployment or a data migration. Inside a collection, queries keep the order you give them, with a step number on each, so you run them in the same order every time. Drag a query to move it, or use the keyboard.

Export a collection to a JSON file and send it to your team. The file holds the names, descriptions, order, and FetchXML, but no connection details, so it imports on any machine and runs against any environment. Importing shows what will be added first and asks what to do when a collection with the same name already exists.

## When to use it

- Debugging FetchXML from a plug-in or a Power Automate flow.
- Keeping a personal set of diagnostic queries for each environment.
- Preparing the queries for a deployment in order and sharing them with your team.
- Running a query you built in [FetchXML Builder](/tools/fetchxml-builder/) with hand edits.
