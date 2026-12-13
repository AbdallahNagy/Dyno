import { useId, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, EyeOff, FileText, LayoutList, Plus, Rows3, Table2, type LucideIcon } from "lucide-react";
import { Alert, Button, EmptyState, Menu, SearchInput, Spinner, Switch, Tooltip, cn } from "../../../shared/ui";
import type { BarNode } from "../model/commandBar";
import { displayLabel } from "../model/describe";
import type { AddKind } from "../model/edits";
import { attr } from "../model/node";
import { matches } from "../model/rows";
import { APPLICATION_KEY } from "../model/types";
import type { RibbonWorkbenchState } from "../state/useRibbonWorkbench";
import { controlIcon } from "./controlIcon";

const LOCATION_ICONS: Record<string, LucideIcon> = {
  Form: FileText,
  HomepageGrid: LayoutList,
  SubGrid: Table2,
};

/** The tab the Unified Interface command bar is built from: the main tab, or the first one. */
function mainTab(tabs: readonly BarNode[]): BarNode | null {
  return tabs.find((tab) => tab.id.endsWith(".MainTab")) ?? tabs[0] ?? null;
}

/** The flyout or split button whose menu holds the selected control, or the selected control itself. */
function openMenuOwner(tabs: readonly BarNode[], selectedId: string | null): BarNode[] {
  if (!selectedId) return [];
  const walk = (nodes: readonly BarNode[], trail: BarNode[]): BarNode[] | null => {
    for (const node of nodes) {
      const next = node.type === "flyout" || node.type === "splitButton" ? [...trail, node] : trail;
      if (node.id === selectedId) return next;
      const found = walk(node.children, next);
      if (found) return found;
    }
    return null;
  };
  return walk(tabs, []) ?? [];
}

interface ChipContext {
  labels: ReadonlyMap<string, string>;
  selectedId: string | null;
  query: string;
  showHidden: boolean;
  onSelect: (id: string) => void;
}

function visibleChildren(node: BarNode, context: ChipContext): BarNode[] {
  return node.children.filter((child) => context.showHidden || !child.hidden);
}

function ControlChip({ node, context, compact = false }: { node: BarNode; context: ChipContext; compact?: boolean }) {
  const Icon = controlIcon(node);
  const label = displayLabel(node.element, context.labels);
  const selected = context.selectedId === node.id;
  const dimmed = context.query.trim().length > 0 && !matches(context.query, label.text, node.id, node.command);
  const hasMenu = node.type === "flyout" || node.type === "splitButton";
  const marks = [
    node.source === "custom" ? "added by this solution" : null,
    node.hidden ? "hidden by this solution" : null,
    node.commandCustomised ? "its command is changed by this solution" : null,
  ].filter(Boolean);
  return (
    <Tooltip
      content={
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">{label.text}</span>
          <span className="font-mono text-2xs opacity-80">{node.id}</span>
          {marks.length > 0 ? <span className="text-2xs">{`This button is ${marks.join(", ")}.`}</span> : null}
        </span>
      }
    >
      <button
        type="button"
        aria-pressed={selected}
        aria-label={`${label.text}${node.hidden ? " (hidden)" : ""}`}
        data-control-id={node.id}
        onClick={() => context.onSelect(node.id)}
        className={cn(
          "relative inline-flex shrink-0 items-center gap-1.5 rounded-sm border px-2 text-sm transition-colors",
          compact ? "w-full py-1 text-left" : "py-1.5",
          selected
            ? "border-accent-text bg-accent-soft text-fg-strong"
            : node.source === "custom"
              ? "border-accent-text/40 text-fg hover:bg-hover"
              : "border-transparent text-fg hover:bg-hover",
          node.hidden && "border-dashed border-line-strong text-fg-muted",
          dimmed && "opacity-30",
        )}
      >
        {node.hidden ? (
          <EyeOff size={15} strokeWidth={1.8} aria-hidden="true" />
        ) : (
          <Icon size={15} strokeWidth={1.8} aria-hidden="true" className={node.source === "custom" ? "text-accent-text" : undefined} />
        )}
        <span className={cn("truncate", compact ? "flex-1" : "max-w-48", node.hidden && "line-through", label.guessed && "italic")}>
          {label.text}
        </span>
        {hasMenu ? <ChevronDown size={13} aria-hidden="true" className="text-fg-muted" /> : null}
        {node.commandCustomised ? (
          <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-alt" />
        ) : null}
      </button>
    </Tooltip>
  );
}

interface AddMenuProps {
  parent: BarNode;
  canEdit: boolean;
  onAdd: (parent: BarNode, kind: AddKind) => void;
  inMenu?: boolean;
}

function AddMenu({ parent, canEdit, onAdd, inMenu = false }: AddMenuProps) {
  if (!canEdit || !parent.containerId) return null;
  const items = inMenu
    ? [
        { label: "Button", onSelect: () => onAdd(parent, "button") },
        { label: "Dropdown", onSelect: () => onAdd(parent, "flyout") },
      ]
    : [
        { label: "Button", onSelect: () => onAdd(parent, "button") },
        { label: "Dropdown", onSelect: () => onAdd(parent, "flyout") },
        { label: "Split button", onSelect: () => onAdd(parent, "splitButton") },
      ];
  return (
    <Menu
      align="start"
      items={items}
      trigger={
        <button
          type="button"
          aria-label={`Add to ${parent.label ?? parent.id}`}
          title="Add a button here"
          className="inline-flex shrink-0 items-center justify-center rounded-sm border border-dashed border-line-strong px-1.5 py-1.5 text-fg-muted hover:border-accent-text hover:text-accent-text"
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      }
    />
  );
}

/** One tab drawn as a command bar: its groups side by side, separated by dividers. */
function Bar({ tab, state, context }: { tab: BarNode; state: RibbonWorkbenchState; context: ChipContext }) {
  const groups = visibleChildren(tab, context);
  if (groups.length === 0) return <p className="px-3 py-3 text-xs text-fg-muted">This tab has no buttons.</p>;
  return (
    <div className="flex flex-wrap items-stretch gap-y-2 px-2 py-2" role="toolbar" aria-label={`${tab.label ?? tab.id} buttons`}>
      {groups.map((group, index) => {
        const label = displayLabel(group.element, context.labels);
        const controls = visibleChildren(group, context);
        return (
          <div key={group.id} className={cn("flex flex-col gap-1 px-2", index > 0 && "border-l border-line")}>
            <button
              type="button"
              onClick={() => context.onSelect(group.id)}
              className={cn(
                "self-start truncate text-2xs uppercase tracking-wide hover:text-fg",
                context.selectedId === group.id ? "text-accent-text" : "text-fg-muted",
                group.hidden && "line-through",
              )}
            >
              {label.text}
            </button>
            <div className="flex flex-wrap items-center gap-1">
              {controls.map((control) => (
                <ControlChip key={control.id} node={control} context={context} />
              ))}
              {controls.length === 0 ? <span className="px-1 text-xs text-fg-muted">Empty</span> : null}
              {group.type === "group" ? <AddMenu parent={group} canEdit={state.canEdit} onAdd={state.addChild} /> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** The menu of an open dropdown or split button, drawn under the bar like the app's dropdown. */
function MenuPanel({ owner, state, context }: { owner: BarNode; state: RibbonWorkbenchState; context: ChipContext }) {
  const label = displayLabel(owner.element, context.labels).text;
  const sections = visibleChildren(owner, context);
  return (
    <div className="w-72 rounded-sm border border-line bg-raised p-1 shadow-lg" aria-label={`${label} menu`} role="group">
      {sections.length === 0 ? <p className="px-2 py-1.5 text-xs text-fg-muted">This dropdown has no items.</p> : null}
      {sections.map((section, index) => {
        const isSection = section.type === "menuSection";
        const controls = isSection ? visibleChildren(section, context) : [section];
        return (
          <div key={section.id} className={cn("flex flex-col gap-0.5 py-1", index > 0 && "border-t border-line")}>
            {isSection ? (
              <button
                type="button"
                onClick={() => context.onSelect(section.id)}
                className={cn(
                  "px-2 text-left text-2xs uppercase tracking-wide hover:text-fg",
                  context.selectedId === section.id ? "text-accent-text" : "text-fg-muted",
                )}
              >
                {displayLabel(section.element, context.labels).text}
              </button>
            ) : null}
            {controls.map((control) => (
              <ControlChip key={control.id} node={control} context={context} compact />
            ))}
            {isSection ? (
              <div className="px-1">
                <AddMenu parent={section} canEdit={state.canEdit} onAdd={state.addChild} inMenu />
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function OtherTabs({ tabs, state, context }: { tabs: BarNode[]; state: RibbonWorkbenchState; context: ChipContext }) {
  const [open, setOpen] = useState(false);
  if (tabs.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-1 self-start text-xs font-medium text-fg-muted hover:text-fg"
      >
        {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
        {`Other tabs (${tabs.length})`}
        <span className="font-normal">· mostly not shown in Unified Interface</span>
      </button>
      {open
        ? tabs.map((tab) => (
            <div key={tab.id} className="rounded-sm border border-line bg-surface">
              <div className="border-b border-line px-3 py-1 text-xs text-fg-muted">
                {displayLabel(tab.element, context.labels).text}
                <span className="ml-2 font-mono text-2xs">{tab.id}</span>
              </div>
              <Bar tab={tab} state={state} context={context} />
            </div>
          ))
        : null}
    </section>
  );
}

function Legend() {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-muted" aria-label="Legend">
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="size-3 rounded-sm border border-accent-text/60" /> Added by this solution
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="size-3 rounded-sm border border-dashed border-line-strong" /> Hidden by this solution
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2 rounded-full bg-alt" /> Command changed
      </li>
      <li className="italic">Italic: built-in label, named from its id</li>
    </ul>
  );
}

export function CommandBarCanvas({ state }: { state: RibbonWorkbenchState }) {
  const [query, setQuery] = useState("");
  const [showHidden, setShowHidden] = useState(true);
  const switchId = useId();
  const notSupported = state.selectedTable?.ribbonNotSupported ?? false;
  const selectedId = state.selection?.kind === "control" ? state.selection.id : null;
  const tabs = state.commandBar.tabs;
  const main = useMemo(() => mainTab(tabs), [tabs]);
  const others = useMemo(() => tabs.filter((tab) => tab !== main), [main, tabs]);
  const menus = useMemo(() => openMenuOwner(tabs, selectedId), [selectedId, tabs]);
  const context: ChipContext = {
    labels: state.labels,
    selectedId,
    query,
    showHidden,
    onSelect: (id) => state.setSelection({ kind: "control", id }),
  };
  const tableName = state.selectedKey === APPLICATION_KEY ? "Application ribbon" : state.selectedTable?.displayName ?? "";
  const locationLabel = state.locationOptions.find((option) => option.value === state.location)?.label ?? "";

  if (notSupported) return <EmptyState className="flex-1" title="This table does not support a command bar." />;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-3 py-2">
        <div role="radiogroup" aria-label="Where the command bar shows" className="flex rounded-sm border border-line bg-canvas p-0.5">
          {state.locationOptions.map((option) => {
            const Icon = LOCATION_ICONS[option.value] ?? Rows3;
            const active = option.value === state.location;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => state.setLocation(option.value)}
                className={cn(
                  "flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs",
                  active ? "bg-raised text-fg-strong shadow-sm" : "text-fg-muted hover:text-fg",
                )}
              >
                <Icon size={14} aria-hidden="true" />
                {option.label}
              </button>
            );
          })}
        </div>
        <SearchInput className="w-48" value={query} onChange={setQuery} placeholder="Find a button" aria-label="Find a button" />
        <label htmlFor={switchId} className="ml-auto flex items-center gap-2 text-xs text-fg">
          <Switch id={switchId} size="sm" checked={showHidden} onChange={setShowHidden} />
          Show hidden buttons
        </label>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4">
        {state.readOnlyReason ? <Alert tone="info">{state.readOnlyReason}</Alert> : null}
        {state.baseLoading ? (
          <div className="flex items-center justify-center gap-2 p-8 text-sm text-fg-muted" role="status">
            <Spinner /> Loading the command bar…
          </div>
        ) : state.baseError ? (
          <Alert
            tone="danger"
            action={
              <Button variant="secondary" size="sm" onClick={state.retryBase}>
                Retry
              </Button>
            }
          >
            {state.baseError}
          </Alert>
        ) : !main ? (
          <EmptyState title="There are no command bar buttons here." />
        ) : (
          <>
            <section aria-label="Command bar preview" className="overflow-hidden rounded-md border border-line bg-surface shadow-sm">
              <div className="flex items-center gap-2 border-b border-line bg-raised px-3 py-1.5 text-xs text-fg-muted">
                <span className="font-medium text-fg">{tableName}</span>
                <span aria-hidden="true">·</span>
                <span>{locationLabel}</span>
                <span className="ml-auto">Click a button to see what it does</span>
              </div>
              <Bar tab={main} state={state} context={context} />
              {menus.length > 0 ? (
                <div className="flex flex-wrap items-start gap-2 border-t border-line bg-canvas px-4 py-3">
                  {menus.map((owner) => (
                    <MenuPanel key={owner.id} owner={owner} state={state} context={context} />
                  ))}
                </div>
              ) : null}
            </section>
            <Legend />
            <OtherTabs tabs={others} state={state} context={context} />
          </>
        )}
        {state.commandBar.hiddenElsewhere.length > 0 ? (
          <section aria-label="Also hidden by this solution" className="flex flex-col gap-1">
            <h4 className="text-xs font-medium text-fg-muted">Also hidden by this solution (not on this command bar)</h4>
            <ul className="flex flex-wrap gap-2">
              {state.commandBar.hiddenElsewhere.map((hide) => {
                const target = attr(hide, "Location") ?? "";
                return (
                  <li key={attr(hide, "HideActionId") ?? target} className="flex items-center gap-1 rounded-sm border border-dashed border-line-strong px-2 py-1">
                    <span className="font-mono text-xs text-fg-muted">{target}</span>
                    <Button variant="ghost" size="sm" disabled={!state.canEdit} onClick={() => state.showNode(target)}>
                      Show again
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
