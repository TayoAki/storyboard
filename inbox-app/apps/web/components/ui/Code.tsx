"use client";

import { useMemo, useState, type ReactNode } from "react";
import { CopyButton } from "./Client";
import { cx } from "./cx";
import { Button } from "./Button";
import { toCodeText, tokenizeJson } from "./list-logic";
import { diffLines, diffStats, diffWords, type DiffPart } from "./text-diff";

export type CodeViewProps = {
  /** Text to show as is, or any value to show as indented JSON. */
  value: unknown;
  /** "json" colours keys, strings and numbers. Default: json for non-strings, text for strings. */
  language?: "json" | "text";
  /** Shown above the code: a file name or what the data is. Also names the block for screen readers. */
  title?: ReactNode;
  /** Wrap long lines (default) or scroll sideways. A button lets the reader switch. */
  wrap?: boolean;
  lineNumbers?: boolean;
  /** Tallest the block grows before it scrolls. Default 420. */
  maxHeight?: number;
  /** Extra buttons beside Copy, for example a DownloadButton. */
  actions?: ReactNode;
  className?: string;
};

/**
 * Code or data to read and copy: a webhook payload, an API response, a
 * request example. Read-only. For an email body or other prose use CodeBlock.
 */
export function CodeView({ value, language, title, wrap = true, lineNumbers = false, maxHeight = 420, actions, className }: CodeViewProps) {
  const text = useMemo(() => toCodeText(value), [value]);
  const lang = language ?? (typeof value === "string" ? "text" : "json");
  const [wrapped, setWrapped] = useState(wrap);
  const lines = useMemo(() => text.split("\n"), [text]);
  return (
    <figure className={cx("ui-codeview", className)}>
      <figcaption className="ui-codeview-head">
        <span className="ui-codeview-title">{title ?? (lang === "json" ? "JSON" : "Text")}</span>
        <span className="ui-muted">{lines.length.toLocaleString("en")} {lines.length === 1 ? "line" : "lines"}</span>
        <span className="ui-codeview-actions">
          <Button size="sm" variant="ghost" aria-pressed={wrapped} onClick={() => setWrapped(!wrapped)}>
            Wrap
          </Button>
          {actions}
          <CopyButton text={text} variant="ghost" />
        </span>
      </figcaption>
      {/* Focusable so the keyboard can scroll it. */}
      <pre className={cx("ui-codeview-body", wrapped && "ui-codeview-wrap", lineNumbers && "ui-codeview-numbered")} style={{ maxHeight }} tabIndex={0} aria-label={typeof title === "string" ? title : lang === "json" ? "JSON" : "Text"}>
        <code>
          {lines.map((line, index) => (
            <span key={index} className="ui-codeview-line">
              {lang === "json" ? tokenizeJson(line).map((token, at) => (token.kind === "text" || token.kind === "punct" ? token.text : <span key={at} className={`ui-tok-${token.kind}`}>{token.text}</span>)) : line}
              {"\n"}
            </span>
          ))}
        </code>
      </pre>
    </figure>
  );
}

export type DiffViewProps = {
  before: string;
  after: string;
  /**
   * "lines" (default) stacks removed and added lines with line numbers: for multi-line text.
   * "words" marks changed words inside one flowing text: for a sentence or a short value.
   */
  mode?: "lines" | "words";
  /** Names of the two sides, used in the summary and for screen readers. Defaults "Before" and "After". */
  beforeLabel?: string;
  afterLabel?: string;
  /** Lines of unchanged text kept around each change in "lines" mode; longer runs fold into "… 12 unchanged lines". Default 3. */
  context?: number;
  /** Shown when both sides are the same. */
  same?: ReactNode;
  className?: string;
};

function Words({ parts }: { parts: DiffPart[] }) {
  return (
    <>
      {parts.map((part, index) =>
        part.op === "same" ? (
          <span key={index}>{part.text}</span>
        ) : part.op === "add" ? (
          <ins key={index} className="ui-diff-add">
            <span className="ui-sr-only"> added: </span>
            {part.text}
          </ins>
        ) : (
          <del key={index} className="ui-diff-del">
            <span className="ui-sr-only"> removed: </span>
            {part.text}
          </del>
        ),
      )}
    </>
  );
}

/**
 * Shows what changed between two pieces of text. Changes are marked with
 * + / − and with <ins>/<del>, never by colour alone.
 */
export function DiffView({ before, after, mode = "lines", beforeLabel = "Before", afterLabel = "After", context = 3, same = "No changes.", className }: DiffViewProps) {
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const words = useMemo(() => (mode === "words" ? diffWords(before, after) : []), [mode, before, after]);
  const rows = useMemo(() => (mode === "lines" ? diffLines(before, after) : []), [mode, before, after]);
  const stats = diffStats(mode === "words" ? words : rows);
  if (!stats.changed) return <p className={cx("ui-diff ui-diff-same ui-muted", className)}>{same}</p>;

  if (mode === "words") {
    return (
      <div className={cx("ui-diff ui-diff-words", className)} role="group" aria-label={`Changes from ${beforeLabel} to ${afterLabel}`}>
        <Words parts={words} />
      </div>
    );
  }

  // Fold long runs of unchanged lines, keeping `context` lines beside each change.
  const keep = rows.map((row, index) => row.op !== "same" || rows.slice(Math.max(0, index - context), index + context + 1).some((near) => near.op !== "same"));
  const blocks: ({ kind: "row"; index: number } | { kind: "fold"; start: number; count: number })[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    if (keep[index]) blocks.push({ kind: "row", index });
    else {
      let end = index;
      while (end < rows.length && !keep[end]) end += 1;
      if (expanded.has(index) || end - index <= 1) for (let at = index; at < end; at += 1) blocks.push({ kind: "row", index: at });
      else blocks.push({ kind: "fold", start: index, count: end - index });
      index = end - 1;
    }
  }
  return (
    <div className={cx("ui-diff ui-diff-lines", className)}>
      <div className="ui-diff-summary ui-muted">
        {beforeLabel} → {afterLabel}: {stats.added} {stats.added === 1 ? "line" : "lines"} added, {stats.removed} removed
      </div>
      <table className="ui-diff-table">
        <caption className="ui-sr-only">{`Changes from ${beforeLabel} to ${afterLabel}`}</caption>
        <colgroup>
          <col className="ui-diff-col-num" />
          <col className="ui-diff-col-num" />
          <col className="ui-diff-col-sign" />
          <col />
        </colgroup>
        <tbody>
          {blocks.map((block) => {
            if (block.kind === "fold") {
              return (
                <tr key={`fold-${block.start}`} className="ui-diff-fold">
                  <td colSpan={4}>
                    <button type="button" onClick={() => setExpanded(new Set(expanded).add(block.start))}>
                      Show {block.count} unchanged lines
                    </button>
                  </td>
                </tr>
              );
            }
            const row = rows[block.index]!;
            return (
              <tr key={block.index} className={`ui-diff-row ui-diff-row-${row.op}`}>
                <td className="ui-diff-num">{row.before !== null && <><span className="ui-sr-only">{beforeLabel} line </span>{row.before}</>}</td>
                <td className="ui-diff-num">{row.after !== null && <><span className="ui-sr-only">{afterLabel} line </span>{row.after}</>}</td>
                <td className="ui-diff-sign">
                  <span aria-hidden="true">{row.op === "add" ? "+" : row.op === "remove" ? "−" : ""}</span>
                  <span className="ui-sr-only">{row.op === "add" ? "added" : row.op === "remove" ? "removed" : "unchanged"}</span>
                </td>
                <td className="ui-diff-text">{row.text || " "}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
