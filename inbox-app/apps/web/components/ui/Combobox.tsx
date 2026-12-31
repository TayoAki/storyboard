"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "./cx";
import { useFieldProps } from "./Field";
import { Icon } from "./Icon";
import { Portal, useAnchored, useEscape, useOutsidePress, usePresence } from "./layers";
import { filterOptions, moveIndex, type Option } from "./list-logic";

export type ComboOption = Option;

type ListProps = { id: string; options: ComboOption[]; active: number; selected: (option: ComboOption) => boolean; multi?: boolean; onPick: (option: ComboOption) => void; onHover: (index: number) => void; empty: ReactNode; loading?: boolean; label: string };

/** The dropdown list shared by Combobox and MultiSelect. Focus stays in the text box; the highlighted option is announced through aria-activedescendant. */
function OptionList({ id, options, active, selected, multi, onPick, onHover, empty, loading, label }: ListProps) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [active]);
  return (
    <ul ref={list} id={id} role="listbox" aria-label={label} aria-multiselectable={multi || undefined} className="ui-options">
      {options.map((option, index) => (
        <li
          key={option.value}
          id={`${id}-${index}`}
          role="option"
          aria-selected={selected(option)}
          aria-disabled={option.disabled || undefined}
          data-active={index === active}
          className="ui-option"
          // Keep focus in the text box.
          onPointerDown={(event) => event.preventDefault()}
          onPointerMove={() => index !== active && onHover(index)}
          onClick={() => !option.disabled && onPick(option)}
        >
          {multi ? <span className="ui-option-check" aria-hidden="true">{selected(option) && <Icon name="check" size={12} />}</span> : <Icon name="check" size={14} style={{ visibility: selected(option) ? "visible" : "hidden" }} />}
          <span className="ui-option-text">
            {option.label}
            {option.hint && <span className="ui-hint">{option.hint}</span>}
          </span>
        </li>
      ))}
      {options.length === 0 && <li className="ui-option-empty" role="presentation">{loading ? "Loading…" : empty}</li>}
    </ul>
  );
}

function matchWidth(anchor: HTMLElement | null) {
  return anchor ? { minWidth: anchor.getBoundingClientRect().width } : undefined;
}

export type ComboboxProps = {
  /** The choices. With `onSearch`, pass whatever the server returned for the current text; the component then does not filter. */
  options: ComboOption[];
  /** The chosen option's value, or "" for none. Omit (with defaultValue) to let the component keep it. */
  value?: string;
  defaultValue?: string;
  onChange?: (value: string, option: ComboOption | null) => void;
  /** Called (after a short pause) as the user types: load matching options and pass them back in `options`. */
  onSearch?: (text: string) => void;
  loading?: boolean;
  /** Accept text that is not in the list: Enter then reports it as the value. */
  allowCustom?: boolean;
  placeholder?: string;
  /** Text shown when nothing matches. */
  empty?: ReactNode;
  name?: string;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  className?: string;
};

/**
 * A text box that suggests matching choices as you type (pick a rule, a
 * label, a contact). Down opens the list; Up/Down move; Enter picks; Escape
 * closes the list and puts the chosen value back. Clearing the text clears
 * the choice. Use Select for a short fixed list.
 */
export function Combobox({ options, value, defaultValue, onChange, onSearch, loading, allowCustom, placeholder, empty = "Nothing matches.", name, disabled, className, ...rest }: ComboboxProps) {
  const [inner, setInner] = useState(defaultValue ?? "");
  const chosen = value ?? inner;
  const chosenOption = options.find((option) => option.value === chosen) ?? null;
  const [text, setText] = useState(chosenOption?.label ?? (allowCustom ? chosen : ""));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const anchor = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const field = useFieldProps(rest);
  const style = useAnchored(anchor, popup, open, "bottom-start", 4);
  const presence = usePresence(open);
  // Typing filters; just opening the list on a chosen value shows everything.
  const [dirty, setDirty] = useState(false);
  const shown = useMemo(() => (onSearch || !dirty ? options.slice(0, 200) : filterOptions(options, text)), [options, text, onSearch, dirty]);

  // When the value changes from outside, show its label.
  const label = chosenOption?.label ?? (allowCustom ? chosen : "");
  useEffect(() => {
    if (!open) setText(label);
  }, [label, open]);

  const search = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (search.current && clearTimeout(search.current)), []);

  const close = (restore = true) => {
    setOpen(false);
    setDirty(false);
    if (restore) setText(label);
  };
  const commit = (next: string, option: ComboOption | null, shownText: string) => {
    if (value === undefined) setInner(next);
    if (next !== chosen) onChange?.(next, option);
    setText(shownText);
    setOpen(false);
    setDirty(false);
  };
  const commitCustom = () => commit(text.trim(), null, text.trim());
  /** Leaving the box: typed text is kept when free text is allowed, otherwise the box goes back to the chosen value. */
  const leave = () => (allowCustom && dirty ? commitCustom() : close());
  useOutsidePress(open, [anchor, popup], leave);
  // Escape closes only the list, not a dialog the box sits in.
  useEscape(open, () => close());

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      if (!open) return; // let a form submit
      event.preventDefault();
      const option = shown[active];
      if (option && !option.disabled && (!allowCustom || !dirty || option.label.toLowerCase().startsWith(text.trim().toLowerCase()))) commit(option.value, option, option.label);
      else if (allowCustom) commitCustom();
      return;
    }
    if (event.key === "Tab") {
      if (open) leave();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(Math.max(0, shown.findIndex((option) => option.value === chosen)));
      } else setActive(moveIndex(event.key, active, shown.length) ?? 0);
    } else if (open && (event.key === "PageDown" || event.key === "PageUp")) {
      event.preventDefault();
      setActive(moveIndex(event.key, active, shown.length, 8) ?? 0);
    }
  };

  return (
    <div ref={anchor} className={cx("ui-combo", className)}>
      {name && <input type="hidden" name={name} value={chosen} />}
      <input
        ref={input}
        type="text"
        role="combobox"
        className="ui-input"
        autoComplete="off"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && shown.length ? `${listId}-${Math.min(active, shown.length - 1)}` : undefined}
        placeholder={placeholder}
        disabled={disabled}
        value={text}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          setDirty(true);
          setOpen(true);
          setActive(0);
          if (onSearch) {
            if (search.current) clearTimeout(search.current);
            search.current = setTimeout(() => onSearch(next), 200);
          }
          if (!next && chosen && !allowCustom) commit("", null, "");
        }}
        onClick={() => !disabled && setOpen(true)}
        onKeyDown={onKeyDown}
        {...field}
        aria-label={rest["aria-label"]}
      />
      <button type="button" className="ui-combo-toggle" tabIndex={-1} aria-label={open ? "Hide choices" : "Show choices"} disabled={disabled} onClick={() => { setOpen(!open); input.current?.focus(); }}>
        {loading ? <span className="ui-spinner ui-spinner-sm" /> : <Icon name="chevron-down" size={16} />}
      </button>
      {presence.mounted && (
        <Portal>
          <div ref={popup} className="ui-floating ui-popup" style={{ ...style, ...matchWidth(anchor.current) }} data-state={presence.state}>
            <OptionList id={listId} label="Choices" options={shown} active={Math.min(active, Math.max(0, shown.length - 1))} selected={(option) => option.value === chosen} onPick={(option) => { commit(option.value, option, option.label); input.current?.focus(); }} onHover={setActive} empty={allowCustom && text.trim() ? `Press Enter to use “${text.trim()}”.` : empty} loading={loading} />
          </div>
        </Portal>
      )}
    </div>
  );
}

export type MultiSelectProps = {
  options: ComboOption[];
  value?: string[];
  defaultValue?: string[];
  onChange?: (value: string[]) => void;
  /** Shown on the button when nothing is chosen. */
  placeholder?: string;
  /** Names the list: "Labels", "Rules". Used for the search box and the summary ("3 labels"). */
  label: string;
  /** Most choices allowed. */
  max?: number;
  name?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
};

/**
 * Choose several from a long list, with a search box. The button shows what
 * is chosen. Type to filter; Up/Down move; Enter or Space ticks; Escape
 * closes. The list stays open while ticking.
 */
export function MultiSelect({ options, value, defaultValue, onChange, placeholder = "Choose…", label, max, name, disabled, className, ...rest }: MultiSelectProps) {
  const [inner, setInner] = useState(defaultValue ?? []);
  const chosen = value ?? inner;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const anchor = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const listId = useId();
  const summaryId = `${listId}-summary`;
  const field = useFieldProps(rest);
  const style = useAnchored(anchor, popup, open, "bottom-start", 4);
  const presence = usePresence(open);
  const shown = useMemo(() => filterOptions(options, query), [options, query]);
  const full = max !== undefined && chosen.length >= max;

  const set = (next: string[]) => {
    if (value === undefined) setInner(next);
    onChange?.(next);
  };
  const toggle = (option: ComboOption) => {
    if (option.disabled) return;
    if (chosen.includes(option.value)) set(chosen.filter((entry) => entry !== option.value));
    else if (!full) set([...chosen, option.value]);
  };
  const close = (refocus = true) => {
    setOpen(false);
    setQuery("");
    if (refocus) anchor.current?.focus();
  };
  useOutsidePress(open, [anchor, popup], () => close(false));
  // Escape first clears the search, then closes the list (and never a dialog around it).
  useEscape(open, () => (query ? setQuery("") : close()));
  useEffect(() => {
    if (open) popup.current?.querySelector<HTMLInputElement>("input")?.focus();
  }, [open]);

  const labels = chosen.map((entry) => options.find((option) => option.value === entry)?.label ?? entry);
  const summary = labels.length === 0 ? placeholder : labels.length <= 2 ? labels.join(", ") : `${labels.slice(0, 2).join(", ")} +${labels.length - 2}`;
  const at = Math.min(active, Math.max(0, shown.length - 1));

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || (event.key === " " && !query)) {
      event.preventDefault();
      const option = shown[at];
      if (option) toggle(option);
    } else if (event.key === "Tab") close(false);
    else {
      const next = moveIndex(event.key === "Home" || event.key === "End" ? "" : event.key, at, shown.length, 8);
      if (next === null) return;
      event.preventDefault();
      setActive(next);
    }
  };

  return (
    <>
      {name && <input type="hidden" name={name} value={chosen.join(",")} />}
      <button
        ref={anchor}
        type="button"
        id={field.id}
        className={cx("ui-input ui-multi", chosen.length === 0 && "ui-multi-empty", className)}
        aria-haspopup="listbox"
        aria-expanded={open}
        // Inside a Field the label names the button, so what is chosen is read as its description.
        aria-describedby={[summaryId, field["aria-describedby"]].filter(Boolean).join(" ")}
        aria-invalid={field["aria-invalid"]}
        disabled={disabled}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="ui-multi-text" id={summaryId}>{summary}</span>
        <Icon name="chevron-down" size={16} />
      </button>
      {presence.mounted && (
        <Portal>
          <div key={presence.opening} ref={popup} className="ui-floating ui-popup ui-popup-multi" style={{ ...style, ...matchWidth(anchor.current) }} data-state={presence.state} role="dialog" aria-label={label}>
            <div className="ui-popup-search">
              <Icon name="search" size={14} />
              <input
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={shown.length ? `${listId}-${at}` : undefined}
                aria-label={`Search ${label.toLowerCase()}`}
                placeholder="Search"
                autoComplete="off"
                value={query}
                onChange={(event) => { setQuery(event.target.value); setActive(0); }}
                onKeyDown={onKeyDown}
              />
            </div>
            <OptionList id={listId} label={label} multi options={shown} active={at} selected={(option) => chosen.includes(option.value)} onPick={toggle} onHover={setActive} empty="Nothing matches." />
            <div className="ui-popup-foot">
              <span className="ui-muted" role="status">{chosen.length} chosen{max !== undefined ? ` of ${max} allowed` : ""}</span>
              {chosen.length > 0 && <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => set([])}>Clear</button>}
              <button type="button" className="ui-btn ui-btn-sm" onClick={() => close()}>Done</button>
            </div>
          </div>
        </Portal>
      )}
    </>
  );
}
