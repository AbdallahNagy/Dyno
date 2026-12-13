import { useState, type ReactNode } from "react";
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  MousePointerClick,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { Alert, Badge, Button, Field, Input, Menu, Select, cn } from "../../../../shared/ui";
import type { BarNode } from "../../model/commandBar";
import { describeAction, describeRule, displayLabel, sentence } from "../../model/describe";
import { ruleReferences, withCommandList } from "../../model/edits";
import { attr, child, el, elements, withAttr } from "../../model/node";
import { move } from "../../model/rows";
import type { RibbonNode, RuleType } from "../../model/types";
import { controlIcon } from "../controlIcon";
import { ActionEditor } from "./CommandEditor";
import { TextOrLabel } from "./EditorParts";
import { Steps } from "./RuleEditor";

const KIND_NAMES: Record<BarNode["type"], string> = {
  tab: "Tab",
  group: "Group",
  button: "Button",
  flyout: "Dropdown",
  splitButton: "Split button",
  menuSection: "Menu section",
  control: "Control",
};

export interface RuleLookup {
  /** The rule, from the solution or the published ribbon, or null when it is not defined anywhere. */
  find: (kind: "enableRule" | "displayRule", id: string) => { node: RibbonNode; own: boolean } | null;
  /** Ids of every rule that can be added. */
  available: (kind: "enableRule" | "displayRule") => string[];
}

export interface ButtonInspectorProps {
  node: BarNode;
  /** The solution's own definition for a custom control, the published one otherwise. */
  element: RibbonNode;
  labels: ReadonlyMap<string, string>;
  canEdit: boolean;
  readOnlyReason: string | null;
  /** The control's command and whether the solution defines it. */
  command: { node: RibbonNode; own: boolean } | null;
  commandIds: readonly string[];
  labelIds: readonly string[];
  rules: RuleLookup;
  ruleTypes: readonly RuleType[];
  onChangeControl: (element: RibbonNode) => void;
  onSetCommand: (commandId: string | null) => void;
  onCreateCommand: () => void;
  onCustomiseCommand: (commandId: string) => void;
  onChangeCommand: (command: RibbonNode) => void;
  onChangeRule: (kind: "enableRule" | "displayRule", id: string, rule: RibbonNode) => void;
  onLinkRule: (kind: "enableRule" | "displayRule", ruleId: string | null) => void;
  onUnlinkRule: (kind: "enableRule" | "displayRule", ruleId: string) => void;
  onHide: () => void;
  onShow: () => void;
  onDelete: () => void;
}

function Section({ icon: Icon, title, children, aside }: { icon: LucideIcon; title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2 border-t border-line pt-3">
      <div className="flex items-center gap-1.5">
        <Icon size={14} aria-hidden="true" className="text-fg-muted" />
        <h4 className="flex-1 text-xs font-semibold uppercase tracking-wide text-fg-muted">{title}</h4>
        {aside}
      </div>
      {children}
    </section>
  );
}

function ReadOnlyValue({ label, value, mono = false }: { label: string; value: string | null; mono?: boolean }) {
  return (
    <div className="flex items-baseline gap-2 text-xs">
      <span className="w-20 shrink-0 text-fg-muted">{label}</span>
      <span className={cn("min-w-0 break-all text-fg", mono && "font-mono")}>{value || "—"}</span>
    </div>
  );
}

export function ButtonInspector(props: ButtonInspectorProps) {
  const { node, element, command } = props;
  const custom = node.source === "custom";
  const editable = props.canEdit && custom;
  const Icon = controlIcon(node);
  const label = displayLabel(element, props.labels);
  const set = (name: string, value: string | null) => props.onChangeControl(withAttr(element, name, value));
  const commandId = attr(element, "Command");
  const [showIcons, setShowIcons] = useState(false);

  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start gap-3">
        <span
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-md border",
            custom ? "border-accent-text/50 bg-accent-soft text-accent-text" : "border-line bg-raised text-fg",
          )}
        >
          <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className={cn("truncate text-base font-semibold text-fg-strong", node.hidden && "line-through")}>{label.text}</h3>
          <div className="flex flex-wrap items-center gap-1">
            <Badge>{KIND_NAMES[node.type]}</Badge>
            <Badge tone={custom ? "accent" : "neutral"}>{custom ? "Added by this solution" : "Built-in"}</Badge>
            {node.hidden ? <Badge tone="warn">Hidden</Badge> : null}
            {node.commandCustomised ? <Badge tone="accent">Command changed</Badge> : null}
          </div>
          <span className="truncate font-mono text-2xs text-fg-muted" title={node.id}>
            {node.id}
          </span>
        </div>
      </header>

      <div className="flex flex-wrap gap-2">
        {!custom ? (
          node.hidden ? (
            <Button variant="secondary" size="sm" disabled={!props.canEdit} onClick={props.onShow}>
              <Eye size={14} aria-hidden="true" /> Show again
            </Button>
          ) : (
            <Button variant="secondary" size="sm" disabled={!props.canEdit} onClick={props.onHide}>
              <EyeOff size={14} aria-hidden="true" /> Hide this button
            </Button>
          )
        ) : (
          <Button variant="danger" size="sm" disabled={!props.canEdit} onClick={props.onDelete}>
            <Trash2 size={14} aria-hidden="true" /> Delete
          </Button>
        )}
      </div>

      {!props.canEdit && props.readOnlyReason ? <Alert tone="info">{props.readOnlyReason}</Alert> : null}

      <Section icon={Pencil} title="Appearance">
        {editable ? (
          <>
            <TextOrLabel label="Label" value={attr(element, "LabelText")} labelIds={props.labelIds} disabled={false} onChange={(value) => set("LabelText", value)} />
            <TextOrLabel label="Tooltip" value={attr(element, "ToolTipTitle")} labelIds={props.labelIds} disabled={false} onChange={(value) => set("ToolTipTitle", value)} />
            <Field label="Position" hint="Buttons are ordered by this number, lowest first.">
              <Input type="number" value={attr(element, "Sequence") ?? ""} onChange={(event) => set("Sequence", event.target.value || null)} />
            </Field>
            <button
              type="button"
              aria-expanded={showIcons}
              onClick={() => setShowIcons((value) => !value)}
              className="flex items-center gap-1 self-start text-xs text-fg-muted hover:text-fg"
            >
              {showIcons ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
              Icons
            </button>
            {showIcons ? (
              <>
                <Field label="Modern icon" hint="A Fluent icon name or $webresource:… SVG.">
                  <Input className="font-mono" value={attr(element, "ModernImage") ?? ""} onChange={(event) => set("ModernImage", event.target.value)} />
                </Field>
                <Field label="Image 16×16">
                  <Input className="font-mono" value={attr(element, "Image16by16") ?? ""} onChange={(event) => set("Image16by16", event.target.value)} />
                </Field>
                <Field label="Image 32×32">
                  <Input className="font-mono" value={attr(element, "Image32by32") ?? ""} onChange={(event) => set("Image32by32", event.target.value)} />
                </Field>
              </>
            ) : null}
          </>
        ) : (
          <>
            <ReadOnlyValue label="Label" value={label.guessed ? `${label.text} (named from its id)` : label.text} />
            <ReadOnlyValue label="Tooltip" value={displayLabelOf(element, "ToolTipTitle", props.labels)} />
            <ReadOnlyValue label="Position" value={attr(element, "Sequence")} />
            <ReadOnlyValue label="Icon" value={attr(element, "ModernImage") ?? attr(element, "Image16by16")} mono />
          </>
        )}
      </Section>

      <Section icon={MousePointerClick} title="When clicked">
        <CommandSection {...props} commandId={commandId} editable={editable} />
      </Section>

      {command ? (
        <>
          <RulesSection {...props} kind="displayRule" title="Shows when" icon={Eye} empty="Always shown." />
          <RulesSection {...props} kind="enableRule" title="Enabled when" icon={ShieldCheck} empty="Always enabled." />
        </>
      ) : null}
    </div>
  );
}

function displayLabelOf(element: RibbonNode, name: string, labels: ReadonlyMap<string, string>): string | null {
  const value = attr(element, name);
  if (!value) return null;
  return displayLabel({ ...element, attributes: { LabelText: value } }, labels).text;
}

function CommandSection(props: ButtonInspectorProps & { commandId: string | null; editable: boolean }) {
  const { command, commandId } = props;
  const [editing, setEditing] = useState(false);
  const commandEditable = props.canEdit && !!command?.own;

  const picker = props.editable ? (
    <Field label="Command">
      <Select
        className="font-mono"
        value={commandId ?? ""}
        onChange={(event) => props.onSetCommand(event.target.value || null)}
      >
        <option value="">None</option>
        {commandId && !props.commandIds.includes(commandId) ? <option value={commandId}>{commandId}</option> : null}
        {props.commandIds.map((id) => (
          <option key={id} value={id}>
            {id}
          </option>
        ))}
      </Select>
    </Field>
  ) : null;

  if (!commandId) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-fg-muted">This button does not do anything yet.</p>
        {props.editable ? (
          <div>
            <Button size="sm" onClick={props.onCreateCommand}>
              <Plus size={14} aria-hidden="true" /> Give it a command
            </Button>
          </div>
        ) : null}
        {picker}
      </div>
    );
  }
  if (!command) {
    return (
      <div className="flex flex-col gap-2">
        <Alert tone="danger">{`The command ${commandId} is not defined.`}</Alert>
        {picker}
      </div>
    );
  }

  const actions = elements(child(command.node, "Actions"));
  const setActions = (list: RibbonNode[]) => props.onChangeCommand(withCommandList(command.node, "Actions", list));

  return (
    <div className="flex flex-col gap-2">
      {actions.length === 0 ? (
        <p className="text-sm text-fg-muted">The command has no actions, so clicking does nothing.</p>
      ) : (
        <ol className="flex flex-col gap-1">
          {actions.map((action, index) => (
            <li key={index} className="rounded-sm bg-canvas px-2 py-1.5 text-sm text-fg">
              {actions.length > 1 ? <span className="mr-1 text-fg-muted">{`${index + 1}.`}</span> : null}
              {describeAction(action)}
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
        <span>Command</span>
        <span className="font-mono text-fg">{commandId}</span>
        <Badge tone={command.own ? "accent" : "neutral"}>{command.own ? "In this solution" : "Built-in"}</Badge>
      </div>
      {!command.own ? (
        <Alert
          tone="info"
          action={
            props.canEdit ? (
              <Button variant="secondary" size="sm" onClick={() => props.onCustomiseCommand(commandId)}>
                Customise
              </Button>
            ) : undefined
          }
        >
          This command is built in. Customise copies it into the solution so you can change what it does and when it shows.
        </Alert>
      ) : null}
      {commandEditable ? (
        <div>
          <Button variant="ghost" size="sm" aria-expanded={editing} onClick={() => setEditing((value) => !value)}>
            {editing ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
            Edit actions
          </Button>
        </div>
      ) : null}
      {commandEditable && editing ? (
        <div className="flex flex-col gap-2">
          {actions.map((action, index) => (
            <ActionEditor
              key={index}
              action={action}
              index={index}
              count={actions.length}
              readOnly={false}
              onChange={(next) => setActions(actions.map((item, i) => (i === index ? next : item)))}
              onMove={(from, to) => setActions(move(actions, from, to))}
              onRemove={(at) => setActions(actions.filter((_, i) => i !== at))}
            />
          ))}
          <div>
            <Button variant="secondary" size="sm" onClick={() => setActions([...actions, el("JavaScriptFunction", { Library: "", FunctionName: "" })])}>
              <Plus size={14} aria-hidden="true" /> Add action
            </Button>
          </div>
        </div>
      ) : null}
      {picker}
    </div>
  );
}

interface RulesSectionProps extends ButtonInspectorProps {
  kind: "enableRule" | "displayRule";
  title: string;
  icon: LucideIcon;
  empty: string;
}

function RulesSection(props: RulesSectionProps) {
  const command = props.command!;
  const ids = ruleReferences(command.node)[props.kind === "enableRule" ? "enable" : "display"];
  const editable = props.canEdit && command.own;
  const available = props.rules.available(props.kind).filter((id) => !ids.includes(id));
  const noun = props.kind === "enableRule" ? "enable rule" : "display rule";

  return (
    <Section
      icon={props.icon}
      title={props.title}
      aside={
        editable ? (
          <Menu
            align="end"
            items={[
              { label: `New ${noun}`, icon: Plus, onSelect: () => props.onLinkRule(props.kind, null) },
              ...(available.length > 0 ? [null] : []),
              ...available.slice(0, 40).map((id) => ({ label: <span className="font-mono text-xs">{id}</span>, onSelect: () => props.onLinkRule(props.kind, id) })),
            ]}
            trigger={
              <Button variant="ghost" size="sm" aria-label={`Add ${noun}`}>
                <Plus size={14} aria-hidden="true" /> Add
              </Button>
            }
          />
        ) : null
      }
    >
      {ids.length === 0 ? <p className="text-sm text-fg-muted">{props.empty}</p> : null}
      {ids.map((id, index) => (
        <div key={id} className="flex flex-col gap-1">
          {index > 0 ? <span className="self-start rounded-sm bg-raised px-1.5 text-2xs font-medium uppercase text-fg-muted">and</span> : null}
          <RuleCard {...props} id={id} commandEditable={editable} />
        </div>
      ))}
    </Section>
  );
}

function RuleCard(props: RulesSectionProps & { id: string; commandEditable: boolean }) {
  const [editing, setEditing] = useState(false);
  const found = props.rules.find(props.kind, props.id);
  const usage = props.kind === "enableRule" ? "enable" : "display";
  const types = props.ruleTypes.filter((type) => type.usage.includes(usage));
  const conditions = found ? describeRule(found.node) : [];
  const ruleEditable = props.canEdit && !!found?.own;

  return (
    <div className={cn("flex flex-col gap-1 rounded-sm border px-2 py-1.5", found ? "border-line bg-canvas" : "border-danger bg-danger-soft")}>
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate font-mono text-2xs text-fg-muted" title={props.id}>
          {props.id}
        </span>
        {ruleEditable ? (
          <Button variant="ghost" size="sm" className="px-1" aria-label={`Edit ${props.id}`} aria-expanded={editing} onClick={() => setEditing((value) => !value)}>
            <Pencil size={13} aria-hidden="true" />
          </Button>
        ) : null}
        {props.commandEditable ? (
          <Button variant="ghost" size="sm" className="px-1" aria-label={`Remove ${props.id}`} onClick={() => props.onUnlinkRule(props.kind, props.id)}>
            <X size={13} aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      {!found ? (
        <p className="text-xs text-danger">Not defined in this solution or the published ribbon.</p>
      ) : conditions.length === 0 ? (
        <p className="text-sm text-fg-muted">No conditions yet, so this rule always passes.</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {conditions.map((text, index) => (
            <li key={index} className="text-sm text-fg">
              {sentence(text)}
            </li>
          ))}
        </ul>
      )}
      {ruleEditable && editing && found ? (
        <div className="mt-1 border-t border-line pt-2">
          <Steps
            steps={elements(found.node)}
            types={types}
            readOnly={false}
            path="Condition"
            onChange={(steps) => props.onChangeRule(props.kind, props.id, { ...found.node, children: steps })}
          />
        </div>
      ) : null}
    </div>
  );
}
