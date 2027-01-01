"use client";

import { richHtml } from "@app/core";
import { useEffect, useImperativeHandle, useRef, useState, type ClipboardEvent, type ReactNode, type Ref } from "react";
import { MicButton } from "@/components/voice/MicButton";
import { Button, Dialog, Field, IconButton, Input, Tooltip, useDisclosure, type IconName } from "@/components/ui";

export type RichFieldHandle = { focusStart: () => void; /** Puts text where the cursor is. */ insert: (text: string) => void };

/** The marks of packages/core/src/rich-text.ts, read back from what is in the field. */
function inlineText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").replace(/\u00a0/g, " ");
  if (!(node instanceof HTMLElement)) return "";
  if (node.tagName === "BR") return "\n";
  const inner = [...node.childNodes].map(inlineText).join("");
  const wrap = (mark: string) => {
    const [, before, text, after] = /^(\s*)([^]*?)(\s*)$/.exec(inner)!;
    return text ? `${before}${text.split("\n").map((line) => (line.trim() ? `${mark}${line}${mark}` : line)).join("\n")}${after}` : inner;
  };
  if (node.tagName === "B" || node.tagName === "STRONG") return wrap("**");
  if (node.tagName === "I" || node.tagName === "EM") return wrap("*");
  if (node.tagName === "A") {
    const href = node.getAttribute("href") ?? "";
    return inner && /^(https?:|mailto:)/.test(href) ? `[${inner}](${href})` : inner;
  }
  return inner;
}
function fieldText(root: HTMLElement): string {
  const lines: string[] = [];
  let loose = "";
  const flush = () => {
    if (loose) lines.push(loose.replace(/\n$/, ""));
    loose = "";
  };
  const walk = (node: Node) => {
    if (node instanceof HTMLElement && /^(UL|OL)$/.test(node.tagName)) {
      flush();
      [...node.children].forEach((item, index) => lines.push(`${node.tagName === "OL" ? `${index + 1}.` : "-"} ${inlineText(item).replace(/\n/g, " ").trim()}`));
    } else if (node instanceof HTMLElement && /^(DIV|P)$/.test(node.tagName)) {
      flush();
      // A list the browser put inside a line stands on its own.
      if (node.querySelector("ul, ol")) return void [...node.childNodes].forEach(walk), flush();
      lines.push(inlineText(node).replace(/\n$/, ""));
    } else loose += inlineText(node);
  };
  root.childNodes.forEach(walk);
  flush();
  return lines.join("\n");
}

type Props = { value: string; onChange: (value: string) => void; label: string; rows: number; maxLength: number; disabled?: boolean; tools?: ReactNode; ref?: Ref<RichFieldHandle> };

/**
 * The text of an email, with bold, italic, links and lists. What it holds
 * and gives is plain text with light marks, so a draft is stored and checked
 * like any other text. Anything pasted comes in as text.
 */
export function RichField({ value, onChange, label, rows, maxLength, disabled, tools, ref }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef<string | null>(null);
  const link = useDisclosure();
  const [address, setAddress] = useState("");
  const selection = useRef<Range | null>(null);

  // Only a change from outside (a signature, a snippet, another draft) is drawn: drawing what was just typed would move the cursor.
  useEffect(() => {
    if (!box.current || shown.current === value) return;
    box.current.innerHTML = richHtml(value);
    shown.current = value;
  }, [value]);

  const read = () => {
    const text = box.current ? fieldText(box.current) : "";
    shown.current = text;
    onChange(text);
  };
  const run = (command: string, argument?: string) => {
    box.current?.focus();
    document.execCommand(command, false, argument);
    read();
  };
  useImperativeHandle(ref, () => ({
    focusStart: () => {
      const element = box.current;
      if (!element) return;
      element.focus();
      getSelection()?.setPosition(element.firstChild ?? element, 0);
      element.scrollTop = 0;
    },
    insert: (text) => run("insertText", text),
  }));
  const onPaste = (event: ClipboardEvent) => {
    const text = event.clipboardData.getData("text/plain");
    if (!text) return;
    event.preventDefault();
    run("insertText", text.replace(/\r\n?/g, "\n"));
  };
  const askLink = () => {
    const now = getSelection();
    selection.current = now && now.rangeCount > 0 && box.current?.contains(now.anchorNode) ? now.getRangeAt(0).cloneRange() : null;
    setAddress("");
    link.onOpen();
  };
  const addLink = () => {
    const typed = address.trim();
    if (!typed) return;
    const href = /^(https?:\/\/|mailto:)/i.test(typed) ? typed : typed.includes("@") && !typed.includes("/") ? `mailto:${typed}` : `https://${typed}`;
    link.onClose();
    // After the dialog has given the focus back.
    setTimeout(() => {
      box.current?.focus();
      const now = getSelection();
      if (selection.current && now) {
        now.removeAllRanges();
        now.addRange(selection.current);
      }
      const safe = encodeURI(decodeURI(href)).replace(/[()]/g, (sign) => (sign === "(" ? "%28" : "%29"));
      if (now?.isCollapsed) document.execCommand("insertText", false, `[${typed}](${safe})`);
      else document.execCommand("createLink", false, safe);
      read();
      if (now?.isCollapsed) { shown.current = null; if (box.current) { box.current.innerHTML = richHtml(fieldText(box.current)); shown.current = fieldText(box.current); } }
    }, 60);
  };
  const tool = (icon: IconName | string, name: string, keys: string, act: () => void, look: ReactNode) => (
    <Tooltip content={keys ? `${name} (${keys})` : name} decorative>
      <button type="button" className="rich-tool" aria-label={name} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={act} data-icon={icon}>{look}</button>
    </Tooltip>
  );
  const over = value.length > maxLength;
  return (
    <div className="rich-field" data-disabled={disabled || undefined}>
      <div
        ref={box} className="rich-text" role="textbox" aria-multiline="true" aria-label={label} contentEditable={!disabled} suppressContentEditableWarning spellCheck
        style={{ minHeight: `calc(${rows} * 1.55em + 2 * var(--s-3))` }} data-empty={value.trim() === "" || undefined}
        onInput={read} onPaste={onPaste} onDrop={(event) => event.preventDefault()}
      />
      <div className="rich-tools" role="toolbar" aria-label="Formatting">
        {tool("bold", "Bold", "Ctrl B", () => run("bold"), <strong>B</strong>)}
        {tool("italic", "Italic", "Ctrl I", () => run("italic"), <em>I</em>)}
        <IconButton size="sm" icon="link" label="Link" disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={askLink} />
        <IconButton size="sm" icon="list" label="Bulleted list" disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => run("insertUnorderedList")} />
        {tool("numbers", "Numbered list", "", () => run("insertOrderedList"), <span>1.</span>)}
        <MicButton box={box} disabled={disabled} />
        {tools}
        {over && <span className="ui-compose-over" role="alert">{(value.length - maxLength).toLocaleString("en")} characters too long</span>}
      </div>
      <Dialog open={link.open} onClose={link.onClose} title="Add a link" size="sm" footer={<><Button onClick={link.onClose}>Cancel</Button><Button variant="primary" onClick={addLink}>Add link</Button></>}>
        <form onSubmit={(event) => { event.preventDefault(); addLink(); }}>
          <Field label="Address"><Input data-autofocus value={address} onChange={(event) => setAddress(event.target.value)} placeholder="example.com/page" autoComplete="off" /></Field>
        </form>
      </Dialog>
    </div>
  );
}
