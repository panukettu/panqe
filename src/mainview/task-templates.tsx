import { useEffect, useId, useMemo, useState } from "react";
import { isValidTaskSegment, type Task, type TaskList } from "../shared/tasks";
import { filterFiles, usePaletteNavigation } from "./palette";

/** Save `task` as a template, or without one, add a task to `list` from a template. */
export type TemplateRequest = { list: TaskList; task?: Task };

type Props = {
  request: TemplateRequest;
  /** Undefined while loading. */
  templates?: readonly string[];
  onSave: (list: TaskList, task: Task, templateName: string) => void;
  onCreate: (list: TaskList, templateName: string, taskName: string) => void;
  onDelete: (templateName: string) => void;
  onClose: () => void;
};

type DialogProps = {
  label: string;
  placeholder: string;
  query: string;
  setQuery: (query: string) => void;
  nav: ReturnType<typeof usePaletteNavigation>;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  onClose: () => void;
  hintId: string;
  children: React.ReactNode;
};

function Dialog({ label, placeholder, query, setQuery, nav, ...props }: DialogProps) {
  const { inputRef } = nav;
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [inputRef]);
  return (
    <div
      className="palette-backdrop"
      onMouseMove={nav.onMouseMove}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
        else if (e.target instanceof Element && !e.target.matches("input, .palette-list"))
          e.preventDefault();
      }}
    >
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onKeyDown={(e) => {
          props.onKeyDown?.(e);
          if (!e.defaultPrevented) nav.onKeyDown(e);
        }}
      >
        <div className="palette-input-row">
          <input
            ref={inputRef}
            {...nav.inputProps}
            className="palette-input"
            type="text"
            value={query}
            aria-label={placeholder}
            aria-describedby={props.hintId}
            placeholder={placeholder}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              setQuery(e.target.value);
              nav.setSelected(0);
            }}
          />
          <span className="palette-scope">{label}</span>
        </div>
        {props.children}
      </div>
    </div>
  );
}

type NamePromptProps = {
  label: string;
  placeholder: string;
  initial: string;
  taken: readonly string[];
  action: (name: string) => string;
  onSubmit: (name: string) => void;
  onClose: () => void;
};

function NamePrompt({ initial, taken, action, onSubmit, ...props }: NamePromptProps) {
  const [query, setQuery] = useState(initial);
  const name = query.trim();
  const exists = taken.some((other) => other.toLowerCase() === name.toLowerCase());
  const valid = isValidTaskSegment(name) && !exists;
  const submit = () => {
    if (valid) onSubmit(name);
  };
  const nav = usePaletteNavigation(query, 0, props.onClose, submit, true);
  const hintId = useId();
  const problem = !name
    ? "type a name and press enter"
    : exists
      ? `"${name}" already exists`
      : "use a name without slashes or a leading dot";
  return (
    <Dialog {...props} {...{ query, setQuery, nav, hintId }}>
      <div className="palette-prompt-hint" id={hintId}>
        {valid ? (
          <button
            type="button"
            className="palette-item active palette-prompt-action"
            onClick={submit}
          >
            <span className="palette-name">{action(name)}</span>
            <span className="palette-meta">
              <kbd className="palette-kbd">↩</kbd>
            </span>
          </button>
        ) : (
          <div role="status" className={name ? "palette-empty palette-error" : "palette-empty"}>
            {problem}
          </div>
        )}
      </div>
    </Dialog>
  );
}

type PickerProps = Pick<Props, "templates" | "onDelete" | "onClose"> & {
  onPick: (templateName: string) => void;
};

function Picker({ templates, onPick, onDelete, onClose }: PickerProps) {
  const [query, setQuery] = useState("");
  const items = useMemo(() => filterFiles(templates ?? [], query), [templates, query]);
  const nav = usePaletteNavigation(query, items.length, onClose, (i) => onPick(items[i]!));
  const hintId = useId();
  const empty = !templates
    ? "loading templates…"
    : templates.length
      ? "no matching templates"
      : "no templates yet. choose “save as template” in a task's … menu";
  return (
    <Dialog
      label="templates"
      placeholder="choose a task template…"
      onKeyDown={(e) => {
        const template = items[nav.activeIndex];
        if (e.key !== "Backspace" || !e.metaKey || query || !template) return;
        e.preventDefault();
        onDelete(template);
      }}
      {...{ query, setQuery, nav, hintId, onClose }}
    >
      <ul {...nav.listProps} aria-label="task templates">
        {items.map((name, index) => (
          <li key={name} {...nav.optionProps(index)}>
            <span className="palette-name" title={name}>
              {name}
            </span>
          </li>
        ))}
      </ul>
      {!items.length && (
        <div role="status" className="palette-empty">
          {empty}
        </div>
      )}
      <div id={hintId} className="palette-hints">
        {!!items.length && <span>↑↓ move · ↵ choose{!query && " · ⌘⌫ delete"}</span>}
        <span>esc close</span>
      </div>
    </Dialog>
  );
}

/** Name a new template, or pick one and name the task made from it. */
export function TemplatePalette({ request, templates, onSave, onCreate, ...props }: Props) {
  const { list, task } = request;
  const [picked, pick] = useState<string>();
  if (task)
    return (
      <NamePrompt
        label="new template"
        placeholder={`save "${task.name}" as template…`}
        initial={task.name}
        taken={templates ?? []}
        action={(name) => `save template "${name}"`}
        onSubmit={(name) => onSave(list, task, name)}
        onClose={props.onClose}
      />
    );
  if (picked === undefined) return <Picker {...props} templates={templates} onPick={pick} />;
  return (
    <NamePrompt
      label="new task"
      placeholder={`new task in ${list.name} from "${picked}"…`}
      initial={picked}
      taken={list.tasks.map((item) => item.name)}
      action={(name) => `create task "${name}"`}
      onSubmit={(name) => onCreate(list, picked, name)}
      onClose={props.onClose}
    />
  );
}
