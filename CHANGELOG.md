# Changelog

All notable changes to the Power Tools desktop app are recorded in this file. The local API ships inside the app, so its user-visible changes are listed here too.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Each release section becomes the GitHub release notes and the notes in the in-app update dialog. See [docs/releasing.md](docs/releasing.md).

## [Unreleased]

### Added

- **SQL Query: a new tool that queries and changes Dataverse data with SQL.** Write a SELECT with joins, grouping, subqueries or temporary tables and press **Execute**, F5 or Ctrl+Enter, or select part of the SQL to execute only that. The **Object Explorer** lists the tables and columns of the environment, the tables in its recycle bin, the metadata tables, and the filter functions of Dataverse. Double-click a name to put it into the query, or click the green arrow on a table to see its first 1,000 rows. Names are also suggested while you type. Keep several queries open, rename one with a double-click, save them as `.sql` files, open them again, and lay them out with **Format**. Dyno keeps your open queries on your computer, also the unsaved ones, so they are there again when you reopen the tool or Dyno. Results are not kept. Results show the first 1,000 rows, or any other number up to 100,000 that you type as the row limit. They keep the order and column names of the query, copy to the clipboard, and export to CSV, and a record's ID opens the record in your browser. **Convert** turns the SQL into FetchXML without executing it, and FetchXML into SQL. A query only reads until you turn on **Allow changes** for it. Then INSERT, UPDATE and DELETE work too, and Dyno asks once each time you execute the query, with the number of rows, the table and the environment. For a script with several changes, the question lists them all and names the rows of the first one. On production you also type the number of rows. UPDATE and DELETE need a WHERE clause, one statement changes at most 10,000 rows, and plug-ins and flows run as usual. When a change fails or you stop it, Dyno tells you how many rows were changed and how many were not. Closing a tab or Dyno during a change asks first. EXEC is refused. Dyno also stops a query that reads more than about 100,000 records or reads for longer than 5 minutes. SQL Query is powered by [SQL 4 CDS](https://github.com/MarkMpn/Sql4Cds) by Mark Carrington. The licenses of its components are in `THIRD-PARTY-NOTICES.txt`, which is installed with Dyno.

- **MCP: `bpf_apply` branches on amounts and runs workflows from a stage.** A business process flow can send a record down another path by comparing a whole number, decimal, float or currency column with a value, for example an amount above 100,000. A stage can also run classic workflows when a record enters or leaves it. The workflow must be activated, available on demand and on the same table.

### Changed

- **Dyno takes less space.** The installer no longer includes files that Dyno never uses, so the installed app is about 120 MB smaller.

### Fixed

- **The separator between panes shows one line.** After you clicked it or moved to it with the keyboard, it had a blue line on each side.
- **Selected text is readable in the dark theme.** In the FetchXML, SQL and JSON editors, selected text was almost white on a light violet background.
- **MCP: `table_apply` accepts what `inspect_schema` returns for exchange rate columns.** `inspect_schema` returned their precision of 12, which `table_apply` refuses because it takes at most 10 for a decimal column. A precision that `table_apply` cannot set is now left out.
- **A stray click no longer denies an agent's request.** When an agent asks for approval, clicking outside the dialog used to close it and count as **Deny**. The dialog now stays until you choose **Allow** or **Deny**, close it with **X** or Esc, or the request expires.

### Security

- **Dyno now runs on .NET 10.** Microsoft stopped releasing security fixes for .NET 9 in November 2026. .NET 10 gets them until November 2028. It comes with Dyno, so there is nothing to install.

## [2.5.1] - 2026-12-27

### Fixed

- **The loading screen no longer gets stuck.** If you switched to another window while Dyno was starting, the loading screen could stay on top until you clicked the Dyno window behind it.
- **Dyno starts quickly when an on-premises server is unreachable.** Dyno signed in to every saved on-premises connection before opening, which added over 20 seconds for each one that did not answer, for example with the VPN off. It now signs in when you use the connection.
- **The sidebar keeps its width when the window changes size.** It used to grow and shrink with the window.

## [2.5.0] - 2026-12-27

### Added

- **FetchXML Tester: named queries in ordered collections you can share.** Saved queries now have a name, shown first and searchable. Group them into collections, such as the steps of a deployment, and keep each collection in a deliberate run order: drag a query, or press Alt+Up and Alt+Down. Each query shows its step number. Select a query to edit it: **Update** saves your changes to it, and **Save as new** adds a copy. Click an empty part of the library, or **New query**, to clear the selection and start with an empty editor; Dyno asks first when you have unsaved changes. Export a collection, or the whole library, to a JSON file and import it on another machine with the order intact. The file holds no connection details, so imported queries show for every environment. Importing previews what will be added, skips invalid FetchXML with the reason, and asks whether to merge, keep both, or replace a collection whose name is taken. The library starts empty: queries saved in earlier versions are not carried over.

### Changed

- **FetchXML Tester shows how many records match.** The line above the results reads, for example, "50 records fetched - 1,246 total matching records", also when the query has a `top` or returns one page. The rows appear first and the total follows. Counting stops at 50,000 records.
- **A simpler FetchXML Tester toolbar.** **Execute** is at the top right, **Format** is a small button above the editor, and the query library is always shown. The library's **Reload** button is gone because the library updates by itself.
- **FetchXML Tester always shows formatted values.** Dates, choices, lookups, and money appear the way Dynamics 365 shows them, so the **Show formatted values** checkbox is gone.
- **FetchXML Tester shows three columns per record.** The results list the table's primary column, the record's ID, and Created On, whichever columns the query asks for, and the headers are display names such as "Created On" instead of `createdon`. The query's filters, joins, order, and paging run as you wrote them. Totals and distinct values that are not records keep their own columns.

## [2.4.0] - 2026-12-27

### Added

- **Beta updates.** Turn on **Get beta updates** in **Settings > Updates & About** to try new features before they are released. It is off by default. When you turn it off, Dyno keeps your version until a newer stable release is out.
- **A dino lives above your active connection.** It walks, naps, chases its tail, and puts on a hard hat when the active connection is production. Click it to play **Dino Run**, a small game about a migration going wrong, in a window of its own: four levels, each with its own best score. If it is in your way, throw it out of the window, or right-click it and choose **Send away**. It stays away, also after a restart, and leaves a small egg above the connection; click the egg to bring it back. It settles down while you type or work in another app, and with reduced motion turned on in Windows it only sleeps. The game never touches your connections or data.
- **Text search in classic workflow conditions.** `process_apply` writes and reads contains, begins with, ends with and their negative forms.
- **What a delete does to related rows.** `inspect_schema` kind relationship says whether deleting a row also deletes the rows that point to it, clears their lookup, or is refused.
- **Answer agent approvals from the notification.** When an agent asks for approval while Dyno is in the background, the Windows notification now says what the agent wants to do, on which connection and with which tool, and warns when the change removes data and cannot be undone. **Allow** and **Deny** buttons answer the request without opening Dyno, and clicking the notification still opens the full dialog. The notification closes when the request is answered in Dyno, times out, or is cancelled. A link from a web page or another app cannot answer a request: each button carries a one-time secret that only that notification knows.

### Changed

- **Dyno opens to a quiet start view.** The welcome page is gone. When no tab is open, you see the Dyno mark and the shortcuts for searching tools, showing or hiding the sidebar, and opening Settings. Each shortcut is also a button. Until you save a connection, **Add connection** is there too.
- **`plugin_step_apply` keeps what you leave out of an existing step.** The MCP tool used to reset every property the spec did not mention: changing only `enabled` cleared the filtering columns, configuration, and description, and set the mode and rank back to their defaults. Now it changes only what you send. Send an empty list or empty text to clear a property.

### Fixed

- **Dyno MCP on Dynamics 365 on-premises (9.1).** Several tools assumed an online environment and failed on-premises:
  - `process_apply` saves classic workflows and actions. The server refused them as "generated on Microsoft Dynamics 365 Online".
  - Background workflows no longer end with "the environment still differs from the spec", online or on-premises, after they were saved correctly.
  - `solution_export` exports solutions. It failed with "ExportSolutionAsync is not enabled for this org". Large solutions now get up to 30 minutes.
  - `form_apply` creates and updates dashboards, which the server refused because of an `IsUserDefined` attribute.
  - `role_apply` skips a role's description with a warning on versions whose roles have none, instead of failing.
  - `customapi_apply`, `flow_apply`, and connection references in `config_apply` say in the plan that they are online only and name what to use instead. They used to plan normally, and Custom APIs then failed while saving.
- **Add connection checks required fields.** The window requires a server URL, and a username and password for on-premises connections, before it connects. An on-premises connection also needs a domain, unless you sign in as `DOMAIN\user` or `user@domain`. Each empty field shows its own error.
- **Dyno MCP warns before it cuts data.** `table_apply` planned a shorter maximum length for a text column as an ordinary change, which a connection can allow without asking. It now counts as destructive, so Dyno always asks and the plan says that longer values can be cut.
- **Dyno MCP makes an existing column required.** Online, `table_apply` ended with "the environment still differs from the spec" and the required level never changed.
- **Dyno MCP waits for long solution imports.** After 5 minutes `solution_import` answered "The Dyno sidecar could not be reached", while the import went on and finished.
- **Dyno MCP can work on two environments at once.** A change to a table no longer waits for a change to the table with the same name in another environment.
- `table_apply` creates duplicate detection rules together with a new table on-premises, and says how to turn duplicate detection on for a table that has it off.
- `customapi_apply` creates a Custom API without a description. It gets the display name, since Dataverse requires one.
- `inspect_ui` describes the main form when several forms share a name, and lists the others. A new table has three forms called Information, and it could return any of them.

## [2.3.1] - 2026-12-21

### Added

- **Many-to-Many Migration.** A new tool that copies N:N associations, such as user role assignments or custom intersect links, from one environment to several others. Pick a relationship, optionally filter either side with FetchXML, preview the pairs, then associate missing links. Disassociate is off by default; turning it on explains that extra target links in scope will be removed, and each target's count is confirmed before the run. Records must already exist in the target with the same IDs.
- **Click the title to open the command palette.** The "Dyno" label sits in the center of the title bar and opens a wider command palette attached below it, the same as Ctrl+P.
- **Early Bound Generator.** A new tool that writes Dataverse logical names into a folder in your source code, one C# file per table: a static class with the table's logical name, a `Fields` class with a constant for every column (file and image columns included), and an enum for every choice, status, and multi-select choice column. The files have no SDK types or `using` lines, so they compile in any plug-in, custom workflow, or console project (C# 7.3 and later). The folder is the project: choose it again, or pick it from the recent list, and the tables that already have a file are ticked. **Generate** regenerates them with any new columns and choices, adds files for newly ticked tables, and never deletes or overwrites a file it did not write. Names and choice labels come only from English, so every developer generates the same files.
- **Find in tab (Ctrl+F).** Ctrl+F opens a find bar under the tabs. As you type, Dyno highlights every match in the active tab, ignoring case, and shows how many it found ("2 of 7"). Enter or F3 goes to the next match and Shift+Enter or Shift+F3 to the previous one. Typing never takes focus away from the find box. Escape closes the bar and clears the highlights. Switching tabs searches the new tab, and the count follows content that changes while the bar is open. Ctrl+F also opens the bar from inside a community tool, but text inside community tools and inside input boxes is not searched. Rows that a long table has not drawn yet are not searched either; use the tool's own filter for those.
- **Custom controls on form fields.** The `form_apply` MCP tool can show a field with a custom control, such as the toggle or a code component (PCF), on the web, tablet and phone, and can put it back to its default control. Dyno reads the control's manifest to bind the field and check its properties. `inspect_ui` shows the custom control on each form field.
- FetchXML Tester: click a result row to open the record in the browser, like FetchXML Builder.
- **Open a view in FetchXML Builder or FetchXML Tester from a link.** Dyno handles `dyno://open` links that name a table, a FetchXML tool, and a view. FetchXML Builder selects the table and loads the view's columns and filters. FetchXML Tester puts the view's FetchXML in the editor. Neither tool runs the query until you ask. Today's `dyno://open?org=…&table=…` link still opens Attribute Explorer.

### Fixed

- **Fewer antivirus false alarms at startup.** Dyno no longer looks up your installed browsers and their profiles as soon as it starts. Antivirus behavior detection, such as Kaspersky's, can mistake reading browser files and starting `reg.exe` right after launch for malware ([#221](https://github.com/AbdallahNagy/Dyno/issues/221)). Dyno now looks them up the first time you open a record in a chosen browser or open the browser picker in a connection, which can take a moment longer that first time.
- **Sign-in works behind antivirus and corporate proxies that inspect HTTPS.** On PCs where software such as Kaspersky, Zscaler, or Netskope checks encrypted traffic, every new connection and every tool failed with "network_error: Network request failed", even though browsers worked. Dyno now trusts the certificates installed in Windows, as browsers do.
- **Clearing a search box keeps the cursor in it.** Clicking the **×** in any search box used to leave the cursor nowhere, so you had to click the box again before typing. Now you can type the next search right away.
- **Workflow Activities Viewer lists only the processes that call the selected activity.** It no longer lists processes that use a different activity with the same class name from another assembly, or one whose class name only starts with the same text. Processes still match after the activity's assembly version changes.

### Changed

- **FetchXML Builder keeps your query when you change the tab's connection.** The table, columns, and filters stay, so you can run the same query against another environment. Results, the FetchXML view, and the selected view are cleared, and nothing runs until you press Run. If the table isn't in the new environment, the query is cleared and a message says why. Columns the new environment doesn't have are removed, and a message names them.

### Fixed

- **Data Migration: the Preview dialog shows full record names.** Long names were cut off with "…". They now show at full length, and the records table scrolls sideways (Shift + mouse wheel, trackpad, or the scrollbar) when a name is wider than the dialog. Hovering a name shows it in full if a resized column clips it.

### Changed

- **Translator: search for a solution when you apply.** In the Apply dialog, the "Unmanaged solution" picker is now a searchable list. Type part of a solution's display name or unique name to narrow it, use the arrow keys and Enter to choose one, and Escape to close the list.
- **Notifications wait while you read them.** A notification no longer disappears while the mouse is over it or keyboard focus is inside it. When you move away, it stays for the rest of its time, and at least 2 more seconds.

## [2.3.0] - 2026-12-11

### Added

- **Bulk Data Updater.** A new tool that loads records from a view or FetchXML query, lets you pick some or all of them, and sets, clears or copies column values (or fills text columns from a `{column}` template), or changes their status and status reason. Runs go out in batches with Execute Multiple or Update Multiple, can skip records that already hold the new value, pause between batches, stop at the first error, and be cancelled. A log lists every record's result. Statuses that need a close or qualify action are not offered in bulk.
- **Open a table in Dyno from a link.** Dyno handles `dyno://open?org=<org url>&table=<logical name>` links, which the Dyno Lens browser extension will use. Dyno starts, or comes to the front if it's running, switches to the saved connection for that org and opens Attribute Explorer on the table. If no saved connection matches, Add connection opens with the URL filled in. Any other `dyno://` link is ignored.

### Changed

- **Dyno runs once.** Starting Dyno while it's already running brings the open window to the front instead of starting a second copy.

### Fixed

- **MCP: apply tools retry SQL deadlocks.** A Dataverse write that failed with a generic SQL error for deadlock 1205 (0x80044150) stopped the call partway, for example on a status option update right after a table was created. SQL Server rolled that request back, so Dyno now waits and tries it again, as it does for the customization lock. SQL timeouts are still not retried.
- **MCP: `view_apply` keeps one default public view per table.** Dataverse leaves the old default in place when a view is created or updated with `isDefault: true`, so a table ended up with two defaults and apps kept opening the old one. The plan now clears the default on the table's other public views. `isDefault: false` now clears the flag on a default view instead of being ignored, and the plan warns that the table then has no default view. Leaving `isDefault` out still keeps the view as it is.
- **MCP: `table_apply` refuses choice operators in duplicate rules before writing.** Dataverse rejects a duplicate rule condition with `match` `choiceValue` or `choiceLabel` (0x80048415), which left a rule with no conditions behind. The plan now refuses them up front and says to use `exact`, which compares choice columns.
- **MCP: `execute_message` can send Int64 parameters.** A plain number is sent as a 32-bit integer, so messages that take a 64-bit value, such as `SetAutoNumberSeed`, were refused. Parameters can now be tagged `{"$type":"Int64","value":1}`; values too large for JavaScript can be given as a string.
- **MCP: `solution_apply` adds components to a patch.** Giving `patch` with `components` now adds the components to that patch, whether it is created in the same call or already exists for that version, instead of to the parent solution. A patch's unique name can also be given as the solution when the spec holds only components. The "already in the solution" checks read the patch, so a view or column goes into a patch even when the parent solution holds its whole table.
- **MCP: sending a spec again after a failed publish publishes it.** When the publish after an apply failed or timed out, the result said to send the spec again, but the next call found nothing to change and published nothing. Dyno now remembers changes it made but could not publish, and the next apply on the same components runs a publish step first. The failed result names that publish step under remaining.

## [2.2.0] - 2026-12-09

### Changed

- **Dyno is blue instead of lime.** The logo, app icon, buttons, links, focus rings, switches and the startup screen use VS Code's blue. The status bar is now a quiet gray bar instead of a bright strip. The Dark Orange theme keeps its orange buttons and shows the blue logo.
- **Rounded tabs that show the whole connection.** Tabs have rounded tops, and the active tab joins the tool below it with no seam. The connection name sits in a chip next to the title instead of being cut short, and production tabs keep a red chip and fill. Hovering a tab shows a small card with the tool and its connection.
- **Every tool's body matches its tab.** The toolbar and body under the active tab now use the tab's color in every tool, so there is no color jump between the tab and the tool. Solution Components Mover's top row is now a standard toolbar.
- **FetchXML Builder shows columns in one line.** The list of column chips is replaced by a single Columns control that shows how many columns are chosen. Click it to open the column picker, where you add or remove columns. Hover it to see the column names. You can still remove a column from the results grid header.

## [2.1.1] - 2026-11-30

### Fixed

- **MCP: `table_apply` publishes duplicate detection rules.** Dataverse refused to add a rule to the solution with component type 44, so each rule was created but stayed unpublished. Rules are now published first and added to the solution with the component type the environment gives for duplicate rules.
- **MCP: business rules from `table_apply` run real-time.** They were saved as background workflows, so an entity-scope rule ran as a system job and failed. New rules are real-time, and applying a spec again switches rules Dyno saved as background.
- **MCP: a failed first step that already created something is reported as partly applied.** The result no longer says nothing changed, and the failed step lists the ids it created.

## [2.1.0] - 2026-11-30

### Added

- Dyno MCP: `table_apply` creates and changes business rules, and `inspect_schema` lists them. Branches combine conditions with and/or on text, choice, yes/no, whole number and lookup columns (including greater and less than), and actions show, hide, lock, unlock, require, set or default a value, copy another column, show an error or make a recommendation.
- Dyno MCP: `table_apply` creates, changes and publishes duplicate detection rules for a table, and `inspect_schema` lists them.
- Dyno MCP: `table_apply` turns access teams, quick create, duplicate detection, mail merge, connections and queues on or off for a table.
- Dyno MCP: `table_apply` adds and relabels status reasons, sets which status reasons each one may move to, and turns transition enforcement on or off. `inspect_schema` shows them.
- Dyno MCP: `inspect_schema` marks formula, calculated, rollup and prompt columns, and `table_apply` explains that their definition changes only in the Power Apps editor instead of trying to change it.
- **MCP: `table_apply` makes more kinds of columns and sets relationship behavior.** Agents can create customer columns (account or contact), lookups to several tables, and autonumber text columns such as `INV-{SEQNUM:5}`. A lookup's `relationshipBehavior` sets what deleting, assigning or sharing the row it points to does: referential (the default), restrictDelete, or parental. Existing lookups can change behavior, and a multi-table lookup can get more tables. A second parental lookup on one table is refused with the reason.
- **MCP: `bpf_apply` sets the order of business process flows.** `order` puts a flow at a place among its table's flows, which decides the flow new records get, as Order Process Flow does in the designer.
- **MCP: `bpf_apply` writes business process flows with branches.** A stage can send a record to another stage depending on a choice column the stage asks for; other records go on to the stage given as `next`, or the flow ends. Flows built this way in the designer now read back and can be changed. Loops, unreachable stages and paths that branch more than five times are refused before saving.
- **MCP: agents can look up Power Automate connectors.** A new read tool, `connector_inspect`, finds connectors by name, lists a connector's actions and triggers, and gives one operation's exact parameter keys, required flags and allowed values, with a ready action block for `flow_apply`. Agents no longer have to know operation ids by heart. It is online only, and the first call may ask the user to sign in once more for the Power Automate API.
- **MCP: `flow_apply` checks a flow before saving it.** It refuses a definition with more than one trigger, duplicate action names, `runAfter` that names a missing action, uses a wrong status or makes a cycle, or expressions that name missing actions, loops or variables. It also checks each connector action and trigger against the live connector: that the operation exists and is of the right kind, that required parameters are given, and that no unknown parameter is. Every problem is listed at once with what to change, and nothing is saved. What cannot be checked is reported as a warning.
- **MCP: `flow_apply` says whether a flow can be turned on.** When a spec turns a flow on, the plan checks each connection reference's connection with Power Apps and warns before saving if one is not Connected (for example, expired). A connection reference the flow uses that is outside the solution is added to it, so the flow exports whole.
- **MCP: agents can create connector connections.** A new tool, `connection_apply`, lists Power Platform connections with their status, creates a connection for a connector signed in as the user, and signs a broken one in again. Microsoft connectors such as Office 365 Outlook sign in without a window; for others the agent gets a link for the user to sign in. Creating or signing in always asks, even on a connection that allows changes without asking. Online only.
- **MCP: agents can see why something failed.** `inspect_solution` has three new kinds for debugging: `plugintrace` (plug-in trace logs), `systemjob` (system jobs that failed or are waiting after an error) and `flowrun` (cloud flow run history, online). Each lists the newest first, narrowed by plug-in type, job or flow name and by table, and describes one row by id with its full error text. When trace logging is off, the result says so and where to turn it on.

### Fixed

- **MCP: `app_apply` adds the tables you name.** Every table in `tables` was added to the app as Dataverse's built-in Entity table, so the app had none of its own tables and each retry failed verification. For an app made before this fix, apply the same spec again to add your tables, then remove Entity in the app designer or with `execute_message` `RemoveAppComponents`.
- **MCP: `app_apply` takes a form by id.** `forms`, `views` and `charts` accept an id as well as a name. A name that a new table's main, quick view and card forms share ("Information") now picks the main form, and a name that is still ambiguous lists each form's id and type.
- **MCP: `execute_message` can send a list of references.** Messages such as `AddAppComponents` and `RemoveAppComponents` take `{"$type":"EntityReferenceCollection","references":[...]}`. An unknown `$type` now lists the ones there are.
- **MCP: no false alarm for columns of a table added with its subcomponents.** `solution_apply` no longer reports `VerificationFailed` for a column, key, form or view whose table is in the solution with all its subcomponents, or is added in the same call. It skips them, since they are in the solution already.

## [2.0.1] - 2026-11-29

### Added

- **Business process flows for agents.** The MCP server has a new tool, `bpf_apply`, that creates and updates a business process flow on one table: its stages in order and the columns each stage asks for, required or not. It activates the flow, or leaves it in draft, and adds the table that keeps each record's progress to the solution so the flow exports whole. A stage that keeps its name keeps the records at it. Agents read a flow with `inspect_solution` kind `bpf`, and a guide explains the format. It works online and on-premises. Flows with branches or stage workflows can be read but not rewritten yet.

### Fixed

- **MCP: `process_apply` creates classic workflows and actions again.** Every new workflow or custom action failed with "Data at the root level is invalid. Line 1, position 1". Dyno now writes the workflow file without a byte order mark, as the classic designer's exports do.
- **MCP: date-only columns keep the day.** A `dateonly` column that `table_apply` creates without a `behavior` is now Date only instead of User local, so its dates no longer shift across time zones. Existing columns are not changed.
- **MCP: list totals are the real totals.** `inspect_solution` and `inspect_ui` lists cut by `top` now report how many components match in all, not how many were returned.
- **MCP: form tabs keep their names.** When `form_apply` matches a tab or section that has no name (such as the first tab of a new table's main form), it gives it the name from the layout, so `inspect_ui` reads it back by that name. Form fields read back with lower-case logical names, and a field without its own label shows no empty label.
- **MCP: clearer dependency messages.** When `remove` is blocked because other components depend on the target, the message names them (for example form "Information" on account) instead of showing type numbers and ids, and the blocked step is marked destructive.
- **MCP: clearer message when an agent cannot reach Dyno.** When the connector finds a discovery file left by a Dyno that is no longer running (often a development build), or reads a different file than the installed app writes, the message the agent gets says so and names the installed app's file. The message now points to Settings > Agents (MCP).
- **MCP: connection names without the middle dot.** An agent can name a connection as "PL400 dev", "pl400-dev" or "PL400 / dev" for "PL400 · dev". An exact name still wins, and a name that fits two connections is refused with the list of names.

## [2.0.0] - 2026-11-27

### Added

- Community tools: load a tool from a local folder (File > Community tools).
- **Dark Orange theme.** A second dark theme with warm charcoal surfaces and an orange accent, based on Claude's dark mode. Pick it under View > Theme or Settings > Appearance.
- **Settings.** One place to manage the app. Open it from the gear at the bottom of the sidebar, File > Settings…, the command palette, or Ctrl+,. It has the theme, the MCP server with each of its tools listed and switchable one by one, the "changes without asking" switch for every connection, usage stats and crash reports, the version and update status, the data and agent activity folders, and the keyboard shortcuts. Sections are grouped in a side list with a search box, the theme is picked from previews, and each agent client (Claude Code, Claude Desktop, VS Code) shows its own setup.
- **Reorder tabs.** Drag a tab along the strip to move it, or press Ctrl+Shift+PageUp and Ctrl+Shift+PageDown to move the active tab. Each tab shows its tool's icon, a middle click closes a tab, and the arrow keys move between tabs when one has focus.
- **MCP server for AI agents.** An optional server (off by default; turn it on under Settings > Agents (MCP)) that lets agents such as Claude Code, Claude Desktop and VS Code work on your Dataverse environments with your own sign-in. It offers 25 tools that work the same on Dataverse online and on-premises. Agents read with `inspect_schema`, `inspect_ui` (forms, views, apps, site maps, commands, web resources), `inspect_solution` (solutions, layers, publishers, environment variables, connection references, plug-ins, Custom APIs, processes, flows) and `records_query`. They change things by sending the desired state to an apply tool: `table_apply`, `choice_apply`, `form_apply` (including whole layouts, form scripts and system dashboards), `view_apply`, `webresource_apply` (web resources from files or a folder), `app_apply` (model-driven apps with their site map, roles and, online, modern commands), `solution_apply`, `config_apply`, `plugin_deploy`, `plugin_step_apply`, `customapi_apply`, `role_apply` (security roles, who has them, and field security profiles), `flow_apply` (cloud flows with their connection references, online only; a guide explains the format), `process_apply` (classic workflows and custom process actions from typed steps such as update, create, send email, assign, conditions and child workflows, online and on-premises; a guide explains the format) and `records_write`; deletes go through `records_delete` (records) and `remove` (components), and `solution_export`, `solution_import` and `execute_message` cover the rest. Dyno plans each change first and only what differs runs, so sending the same spec again changes nothing. The approval dialog shows the planned steps in the order they run. Dyno decides what needs your approval, not the agent: reads run, changes ask unless you allow changes for that connection (Manage connections), and deletions and other destructive changes always ask. A feature an environment lacks, such as connection references on-premises, shows as an unsupported step that names what to do instead. Clients connect through a small command that the app sets up for them. You can switch each group of tools off (Read, Records, Record deletes, Schema, Apps, forms and views, Plug-ins, APIs and processes, Security, Solutions, Remove components) or each tool on its own. Settings sorts the tools into Read, Change and Destructive by the effect each one's description states, and a local activity log shows what agents did. See [the MCP server guide](desktop/docs/mcp-server.md).

### Changed

- **Simpler Data Migration filter.** The FetchXML Filter dialog no longer shows the composed FetchXML preview; the filter editor now fills the dialog.
- **New look.** Dyno has a new logo, a ring with a lime piece that completes it, in the title bar, the window and taskbar icon and the installer. The accent color is now that lime in the Dark and Light themes: buttons, the status bar, selections and links. Switches stay blue (see Cleaner Settings). Dark Orange keeps its orange accent.
- **New welcome page.** The welcome tab now tells what Dyno does in two parts: modern tools for everyday Dataverse work, and the MCP server for working with an AI agent. It shows the new Dyno logo, whether the MCP server is running (with a button to turn it on), the setup command for Claude Code, Claude Desktop or VS Code on this computer, and how agent changes are approved. Clicking a tool on the welcome page now opens it, and every tool tile is the same size, with a short summary of the tool.
- **Cleaner Settings.** Every setting is now a plain row: its name, one line of explanation, and its control on the right, with thin lines between rows instead of cards. Agent tools and Agent activity drop the colored icon on each row; a small tag marks tools and calls that change or delete things. The sidebar separates its groups with thin lines, and a title bar runs across the top of the dialog. Switches everywhere in the app are now a plain blue in every theme. The theme previews in Appearance stay as they were.
- **Data Migration: select all fields from the table header.** A checkbox in the field table's header replaces the Select all and Select none links. It checks or clears every field shown (only the matching ones while searching) and shows a partial state when some are checked. The primary id stays selected.
- **Power Tools is now Dyno.** The app's name, title bar, shortcuts and messages say Dyno. Your connections, sign-ins and settings stay where they are: an install from before the rename keeps its `Power Tools` folders. Connection exports are now `dyno-connections` files, and exports from Power Tools still import. Community tools use a `dyno-tool.json` manifest. The MCP server is named `dyno` and its guides are `dyno://guides/…`. The local API and the MCP connector run as `Dyno.Api.exe` and `Dyno.McpConnector.exe`, and solutions that agents export go to `Documents\Dyno\Solutions`. The installer is now `Dyno-Setup.exe`, the website moved to [dyno.abdallahnagy.com](https://dyno.abdallahnagy.com/), and the GitHub repository is [AbdallahNagy/Dyno](https://github.com/AbdallahNagy/Dyno). Community tools build on `@dynoapp/sdk` and `@dynoapp/ui`.
- **Animated startup screen.** While Dyno starts, the new Dyno logo plays once: the ring draws itself, its green arc lands and it spins, then it settles in as the "o" of "dyno" while the other letters fade in. The app opens after the animation has played, even when startup is quick. If startup takes longer, the finished wordmark stays with a moving bar under "Starting local services". With reduced motion turned on in Windows, the finished logo shows right away and only the bar moves.
- **The sidebar collapses to icons.** Hiding the sidebar (Ctrl+B or the title bar button) now leaves a narrow strip with every tool's icon, the connection dot, and Settings. Point at an icon to see its name at once. The tool of the active tab is marked in the sidebar.

### Fixed

- An agent connected to Dyno never blocks app updates. Agents start a small connector that Dyno copies to `%LOCALAPPDATA%\Dyno\mcp`, outside the install folder.
- A tool opened right as Dyno starts gets the active connection. It could open with no connection if you clicked it in the moment the connection appeared in the sidebar.
- The minimize, maximize, and close buttons keep the normal arrow cursor instead of the hand.
- Opening a record or solution in the browser (for example from FetchXML Builder results) no longer stalls the first time. Dyno finds the installed browsers when it starts instead of on the first click, and shows "Opening in your browser…" right away.

## [1.3.0] - 2026-11-03

### Added

- **Environment Variables Manager.** A new tool that lists every environment variable in an environment with its type, default value, and current value. Edit current values in the list and save them together, with each value checked against its type first and each row marked as saved or failed. Create a variable, optionally in an unmanaged solution, with its schema name filled in from the display name and an optional current value. Update its display name, description, and default value, and delete a variable or only its current value. Values and definitions that came from a managed solution are marked, and cannot be deleted.
- **Solution Components Mover: search component types.** The component type list has a search box. The header checkbox selects or clears the types the search shows, and a count shows how many types are selected.
- **Solution Components Mover: From and To.** Before you confirm a copy, a diagram above the component type list connects each source solution, through a copy node, to each target solution the copy goes to.

### Changed

- **Solution Components Mover: targets clear after a copy.** When a copy finishes, the target solutions are cleared and the sources stay checked. Choose a target again for the next copy, so it no longer also goes to the previous target. A refused copy keeps your selection.
- **Solution Components Mover: Refresh solutions.** The refresh button shows its icon and label, spins while the list reloads, and confirms with **Solutions refreshed** when it finishes.

### Fixed

- **Plugin Registration: updating a custom workflow assembly.** Updating an assembly no longer fails with "Plug-in assembly fullnames must be unique (0x8004417B)". The update now sends the assembly's full identity with the new file, as the Microsoft Plug-in Registration Tool and XrmToolBox do. Workflow activities in the default "Name (version)" group move to the new version.
- **Plugin Registration: match the Microsoft and XrmToolBox tools.** New assemblies store the public key token in uppercase, steps link to their plug-in type through the current event handler column, and images can be added to ExecuteWorkflow and Route steps.
- **Data Migration: filters on related tables.** A filter can now include `<link-entity>` joins, entered on their own or as full FetchXML, as in XrmToolBox Data Transporter. Before, such a filter failed with “Request failed with status code 400”.
- **Solution Components Mover:** the component type list no longer shifts left and right while you scroll it.

## [1.2.0] - 2026-10-30

### Added

- **Data Migration: several targets.** Add more than one target environment, such as QC, UAT, and production. After each migration, Data Migration shows where the data went, and the main button moves on to the next target with the same table, columns, filter, and options. Each target shows whether it is migrated, has errors, or is still to do, and you can migrate any target again.
- **Data Migration: record count in Preview.** Preview shows how many records the migration will send and, across all of them, how many will be created and how many updated in the target you compare with.
- **Data Migration: Delete.** Tick **Delete** to remove target records that are not among the source records you migrate, as in XrmToolBox Data Transporter. The filter only chooses source records, so target records outside it are deleted too, even when the source has them. Turning it on explains what it does, and a warning stays visible while it is on. Before each target runs, Data Migration lists the records it will delete and asks you to confirm that number. The run deletes nothing if it then finds more records to delete than you confirmed, or if the source returns no records. Deletions happen last, so a run that fails earlier deletes nothing.
- **Data Migration: created and updated counts.** The status bar, the run banner, and each target's details show how many records were created and how many were updated.
- FetchXML Builder: choose the columns to return, add or remove a column from the results grid, and start from any system or personal view of the table: its columns and its filters load into the builder, where you can edit them.

### Changed

- **Data Migration: skip instead of fail.** With only **Create** on, records that already exist in the target are skipped. With only **Update** on, records that are not in the target are skipped. Preview shows these records as Skip, and the run reports how many were skipped.
- **Data Migration: simpler Preview.** Preview shows three columns: Action, ID, and Name. Action says whether each record will be created, updated, or skipped in the target you compare with.
- Resize table columns. Drag the right edge of a column header to make the column wider or narrower, and double-click the edge to put that column back to its automatic width. This applies to the tables in every tool, including the FetchXML Builder results grid and the Data Migration field list and preview.
- Table, column, message, and user pickers filter as you type. Type any words from the display name or logical name, in any order, to narrow the list. This applies to the table, field, and choice value pickers in **FetchXML Builder**, the message, entity, and impersonating user pickers when registering a plugin step, and the table picker in **Solution Layers Explorer**.

### Fixed

- **Data Migration: inactive records.** Creating a record that is inactive in the source no longer fails on its status reason. The record is created, then moved to its source status in the same transaction.

## [1.1.0] - 2026-10-20

### Added

- **Solution Layers Explorer.** See every solution layer of a Dataverse component, compare any two layers side by side, and remove the unmanaged Active layer.
- Close actions in the tab menu.
- Right-click a tool in the sidebar to open it with the active connection or pick another connection for the new tab.
- Crash reporting. Errors and crashes are reported so they can be fixed. Reports leave out request data, headers, and local variables. Turn it off from **Help > Send Crash Reports**.
- **Manage connections.** Edit a connection's organization, environment, browser, and profile from **File > Manage Connections…**, the connection menu, or the command palette.
- Each connection can open links in a chosen browser and profile (Edge, Chrome, Brave, or Firefox). Records and solutions that tools open use it.
- Import and export connections from **File**. Imports accept Power Tools exports and XrmToolBox connection files, show a preview first, and never include passwords.
- Connections in the command palette: switch connection, open the current environment in its browser, and manage, import, or export connections.
- Anonymous usage stats. Once a day the app sends a random install ID, the app version, the OS, and the CPU architecture, with no user names, connection details, or Dataverse data. Turn it off from **Help > Send Anonymous Usage Stats**.

### Changed

- Connections are named by organization and environment, such as "Contoso · Dev", and grouped by organization. The name is unique. Connections added before this version keep their name under **Other** until you add an organization and environment.
- Production environments show a red **prod** badge, and tabs working against production have a red header.
- Only the tab strip scrolls when many tabs are open, so the rest of the title bar stays in place.
- The status bar shows the status of the active tab's tool only.

## [1.0.1] - 2026-10-09

### Added

- **Translator.** Edit the display names and descriptions of tables, columns, choices, views, and charts side by side in every installed language. Load labels from a solution and add changes to a target solution.
- **Attribute Explorer.** Browse every table in an environment and inspect its fields, types, and lookups.
- **Bulk Workflow Execution.** Run an on-demand workflow against every record a view or FetchXML query returns, in batches you can pace and stop.

### Changed

- Updates are easier to spot. An **Update** button appears in the title bar, and a dialog shows the release notes with **Later** and **Update now**.
- Refreshed look with a teal accent, light and dark themes, IBM Plex type, and Lucide icons.
- Large tables scroll faster, and FetchXML is edited in a full code editor.
- New app icon.

## [1.0.0] - 2026-10-04

The first stable release.

### Added

- **FetchXML Tester.** Run FetchXML as written and keep a query library, in a split layout with a row count.
- **Plugin Registration.** Browse and manage plug-in assemblies, types, steps, and images.
- **Polymorphic Lookup Creator.** Create, update, and delete polymorphic lookups.
- **Solution Components Mover.** Copy solution components from selected solutions into unmanaged solutions in the same environment.
- **Workflow Activities Viewer.** See which activated processes reference a custom workflow activity.
- Each tool tab keeps its own connection.
- Keyboard shortcuts for tabs, quick open, and primary actions.
- A searchable tool sidebar and unified title-bar menus.
- Shortcuts in the empty workspace, and a prompt when every tool tab is closed.
- The welcome page and website list every current tool.

## [0.1.0-beta.5] - 2026-08-25

### Changed

- Enhancements and bug fixes.

## [0.1.0-beta.4] - 2026-08-09

No release notes were published for this build.

## [0.1.0-beta.3] - 2026-08-09

No release notes were published for this build.

## [0.1.0-beta.2] - 2026-08-09

No release notes were published for this build.

## [0.1.0-beta.1] - 2026-08-09

No release notes were published for this build.

## [0.1.0-beta.0] - 2026-08-02

The first public beta, built for Windows.

### Added

- A secure local connection flow for Dataverse.
- **Data Migration.** Move data between Dataverse environments with a guided workflow.
- **FetchXML Builder.** Build, run, and refine FetchXML queries.

[Unreleased]: https://github.com/AbdallahNagy/Dyno/compare/v2.5.1...HEAD
[2.5.1]: https://github.com/AbdallahNagy/Dyno/compare/v2.5.0...v2.5.1
[2.5.0]: https://github.com/AbdallahNagy/Dyno/compare/v2.4.0...v2.5.0
[2.4.0]: https://github.com/AbdallahNagy/Dyno/compare/v2.3.1...v2.4.0
[2.3.1]: https://github.com/AbdallahNagy/Dyno/compare/v2.3.0...v2.3.1
[2.3.0]: https://github.com/AbdallahNagy/Dyno/compare/v2.2.0...v2.3.0
[2.2.0]: https://github.com/AbdallahNagy/Dyno/compare/v2.1.1...v2.2.0
[2.1.1]: https://github.com/AbdallahNagy/Dyno/compare/v2.1.0...v2.1.1
[2.1.0]: https://github.com/AbdallahNagy/Dyno/compare/v2.0.1...v2.1.0
[2.0.1]: https://github.com/AbdallahNagy/Dyno/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/AbdallahNagy/Dyno/compare/v1.3.0...v2.0.0
[1.3.0]: https://github.com/AbdallahNagy/Dyno/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/AbdallahNagy/Dyno/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/AbdallahNagy/Dyno/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/AbdallahNagy/Dyno/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/AbdallahNagy/Dyno/compare/v0.1.0-beta.5...v1.0.0
[0.1.0-beta.5]: https://github.com/AbdallahNagy/Dyno/compare/v0.1.0-beta.4...v0.1.0-beta.5
[0.1.0-beta.4]: https://github.com/AbdallahNagy/Dyno/compare/v0.1.0-beta.3...v0.1.0-beta.4
[0.1.0-beta.3]: https://github.com/AbdallahNagy/Dyno/compare/v0.1.0-beta.2...v0.1.0-beta.3
[0.1.0-beta.2]: https://github.com/AbdallahNagy/Dyno/compare/v0.1.0-beta.1...v0.1.0-beta.2
[0.1.0-beta.1]: https://github.com/AbdallahNagy/Dyno/compare/v0.1.0-beta.0...v0.1.0-beta.1
[0.1.0-beta.0]: https://github.com/AbdallahNagy/Dyno/releases/tag/v0.1.0-beta.0
