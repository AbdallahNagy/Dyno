import type { ReactNode } from "react";
import { Modal } from "../../../shared/ui";

const Code = ({ children }: { children: string }) => <code className="rounded-sm bg-raised px-1 font-mono text-xs">{children}</code>;

const ACTIONS: [string, ReactNode][] = [
  ["Double-click a name", "Puts it into your query where the cursor is. Enter does the same."],
  ["Click the arrow", "Opens a folder, or shows the columns of a table."],
  ["Click the green ▶", "Point at a table to see it. It reads the first 1,000 rows in a new query."],
  ["Right-click", "Selects the top 1,000 rows, inserts the name, or copies it."],
  ["Type in the filter", "Finds tables and functions by name or display name."],
];

const FOLDERS: [string, ReactNode][] = [
  ["Tables", <>Every table, with its columns. For a choice or a lookup, the column that ends in <Code>name</Code> holds the text, and the plain column holds the value or the ID.</>],
  ["Recycle Bin", <>Deleted records that can still be restored. Write <Code>bin.</Code> before the table: <Code>SELECT * FROM bin.account</Code>. You see this folder only when the environment keeps deleted records and you may read which tables it covers.</>],
  ["Metadata", <>Tables about your tables. To list all lookup columns: <Code>SELECT entitylogicalname, logicalname FROM metadata.attribute WHERE attributetype = 'Lookup'</Code></>],
  ["Programmability", <>Dataverse filters to use in WHERE, after an equals sign: <Code>WHERE createdon = lastxdays(7)</Code> or <Code>WHERE ownerid = equserid()</Code>. Stored procedures and Dataverse messages are not listed, because they can change data and SQL Query only reads.</>],
];

export function ExplorerHelp({ onClose }: { onClose: () => void }) {
  return (
    <Modal open title="Using the Object Explorer" onClose={onClose}>
      <p className="text-sm text-fg">The Object Explorer lists what you can query, so you do not have to remember or type names.</p>
      <Section title="What you can do" rows={ACTIONS} />
      <Section title="What the folders hold" rows={FOLDERS} />
    </Modal>
  );
}

function Section({ title, rows }: { title: string; rows: [string, ReactNode][] }) {
  return (
    <section className="flex flex-col gap-2">
      <h4 className="text-sm font-semibold text-fg-strong">{title}</h4>
      <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 text-sm">
        {rows.map(([term, text]) => (
          <div key={term} className="contents">
            <dt className="font-medium text-fg-strong">{term}</dt>
            <dd className="text-fg">{text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
