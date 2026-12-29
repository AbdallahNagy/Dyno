# Saved work

A tool can keep a tab's unfinished work, such as queries nobody saved yet, so that it is there again after the tab or Dyno closed. SQL Query uses this. Use it for any tool where the user writes or sets up something that takes effort to do again.

## Use it in a tool

`useSavedWork` from `src/ui/shared/workspace` does the loading, the timing and the storing. The tool decides what its work is.

```tsx
function Loader() {
  const work = useSavedWork<MyWork>({ restore: parseMyWork, onSaveFailed: showIt });
  return work ? <Page work={work} /> : null; // null only while it loads. Show a spinner if that can take long.
}

function Page({ work }: { work: SavedWork<MyWork> }) {
  const [text, setText] = useState(work.restored?.text ?? "");
  const latest = useRef(text);
  latest.current = text;
  const { changed } = work;
  useEffect(() => changed(() => (latest.current ? { version: 1, text: latest.current } : null)), [changed, text]);
}
```

- **Call `changed` after every change.** It saves at most once a second, and at once when the tab or Dyno closes. The function you pass runs then, so it must read from refs.
- **Return null when there is nothing worth keeping.** That removes the file.
- **Check everything in `restore`.** The data comes from disk, maybe from another version of Dyno. Put a `version` in it. Return null for what you cannot read: the file then stays as it is, and the tab starts fresh. `restore` may be async, but the tab shows nothing until it is done, so give up on something slow, such as a file on a network drive.
- **Say it in `onSaveFailed`.** Dyno closes a tab without asking, so tell the user why their work is not being kept and what they can do instead.
- **Do not run anything because work came back.** The user opened a tab; they did not press Execute.

## What may be in it

Only what the user wrote or chose. It is stored as plain text in the user's profile.

- No passwords, tokens or connection details.
- No Dataverse records or query results. They can be personal data, and they are out of date by the next time.
- At most 20 MB for each tab. Leave out what is there twice, such as a saved text that equals the current one.

Settings that apply to the whole tool, such as a chosen folder, are not saved work.

## Which tab gets what

Each open tab has work of its own. When a tab closes, its work stays behind, and the next tab of that tool takes it over: first work from the same environment, then the newest. A tab never takes work that another open tab has. Work stays with its environment until something changes: opening it from another one does not move it. So after two tabs with work closed, opening the tool twice brings both back.

Dyno does not reopen the tabs themselves at start.

## Where it is

`<data folder>/tool-work/<tool id>/<work id>.json`, one file for each tab. **Settings > Open data folder** leads there. `src/electron/toolWork.ts` is the only code that touches the files. It accepts only built-in tool ids and its own generated work ids, and only from the main window. Writes are synchronous and go through a temporary file, so quitting or crashing leaves either the old or the new version.

Community tools have `storage` in the SDK instead.

## Files the user picked

A tool that opens files through `openTextFile` can put the file's `id` in its saved work and call `reopenTextFile(id)` later. The paths are in `<data folder>/text-files.json` and never reach the tool. Put the file's `version` next to the text it belongs to, and give it to `writeTextFile`, which returns the new one. It refuses when the file is no longer at that version, so a change made elsewhere is never written over. `reopenTextFile` returns null when the file is gone, and fails when it cannot be read now. In that case keep the text and the id.
