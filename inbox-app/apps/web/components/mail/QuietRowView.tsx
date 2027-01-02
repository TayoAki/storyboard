"use client";

import { Icon, IconButton, Tooltip } from "@/components/ui";
import { useMailRights } from "./Rights";
import { shortDate, useHydrated } from "./ThreadRowView";
import { type MailAction, type ThreadRow } from "./types";

/** The one row for newsletters and notices. A click opens it in place; its buttons work on everything inside. */
export function QuietRowView({ row, members, open, lines, onAct }: { row: ThreadRow; members: ThreadRow[]; open: boolean; /** Two lines: the roomy narrow list. */ lines: boolean; onAct: (action: MailAction) => void }) {
  const { act } = useMailRights();
  const hydrated = useHydrated();
  const unread = members.filter((member) => member.unread).length;
  const title = <span className="mail-row-who">{row.subject}{!lines && <span className="mail-row-count"> {members.length}</span>}<span className="ui-sr-only">{open ? ", open" : ", closed"}</span></span>;
  const people = <span className="mail-row-text"><span className="mail-row-snippet">{lines ? `${members.length} emails · ` : ""}{unread > 0 ? `${unread} unread · ` : ""}{row.participants.map((person) => person.name ?? person.email).join(", ")}</span></span>;
  const when = <span className="mail-row-when">{shortDate(row.latestAt, hydrated ? new Date() : new Date(row.latestAt), hydrated ? undefined : "UTC")}</span>;
  return (
    <span className="mail-row mail-row-one" data-unread={row.unread || undefined}>
      <span className="mail-row-fold"><Icon name={open ? "chevron-down" : "chevron-right"} size={16} /></span>
      {lines ? <span className="mail-row-lines"><span className="mail-row-line">{title}</span><span className="mail-row-line">{people}</span></span> : <>{title}<span className="mail-row-what">{people}</span></>}
      {act && (
        <span className="mail-row-all" onClick={(event) => event.stopPropagation()}>
          {unread > 0 && <Tooltip content="Mark all read" decorative><IconButton tabIndex={-1} size="sm" icon="eye" label={`Mark all ${members.length} read`} onClick={() => onAct({ op: "mark_read" })} /></Tooltip>}
          <Tooltip content="Archive all" decorative><IconButton tabIndex={-1} size="sm" icon="archive" label={`Archive all ${members.length}`} onClick={() => onAct({ op: "archive" })} /></Tooltip>
        </span>
      )}
      <span className="mail-row-end">{when}</span>
    </span>
  );
}
