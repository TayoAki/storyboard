"use client";

import { useEffect, useState } from "react";
import { Alert, apiRequest, Badge, Button, Collapsible, LinkButton, Row, Skeleton, Stack, useToast } from "@/components/ui";
import { useMailRights } from "./Rights";

type EmailLink = { n: number; kind: "web" | "mail"; text: string; target: string; host: string; warnings: string[] };
type Info = { formatted: false } | {
  formatted: true; links: EmailLink[]; removed: Record<string, number>; cut: boolean; pictures: number; picturesAllowed: boolean; picturesTrusted: boolean; canTrust: boolean; sender: string;
};

/**
 * The HTML version of an email. The server cleans it; the frame around it has
 * an empty `sandbox`, so even if something got through, it could run nothing,
 * send nothing, open nothing and see nothing of this page. Links do not work
 * inside: they are listed below with where they really go.
 */
export function FormattedBody({ messageId, onPlain, height = 420 }: { messageId: string; onPlain: () => void; height?: number }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pictures, setPictures] = useState(false);
  const [tall, setTall] = useState(false);
  const toast = useToast();
  const { mailbox } = useMailRights();
  const base = `/api/mail/messages/${encodeURIComponent(messageId)}`;
  useEffect(() => {
    let alive = true;
    void apiRequest<Info>(`${base}/formatted`, { method: "GET" }).then((result) => {
      if (!alive) return;
      if (result.ok) setInfo(result.data);
      else setError(result.error);
    });
    return () => { alive = false; };
  }, [base]);

  const plain = <Button size="sm" variant="ghost" onClick={onPlain}>Show as plain text</Button>;
  if (error) return <Alert tone="bad" title="The formatted version could not be loaded" actions={plain}>{error}</Alert>;
  if (!info) return <div aria-busy="true"><Skeleton lines={5} /></div>;
  if (!info.formatted) return <Alert tone="info" title="This email has no formatted version" actions={plain}>It was sent as plain text only.</Alert>;

  const showing = info.picturesAllowed && (pictures || info.picturesTrusted);
  const always = async (show: boolean) => {
    const result = await apiRequest("/api/mail/picture-senders", { method: "PUT", body: { email: info.sender, show } });
    if (!result.ok) return toast.error("Could not save that", result.error);
    setPictures(show);
    setInfo({ ...info, picturesTrusted: show });
    toast.success(show ? `Pictures from ${info.sender} are shown from now on` : `You will be asked about pictures from ${info.sender}`);
  };
  const misleading = info.links.filter((link) => link.warnings.length > 0).length;
  return (
    <Stack gap={3}>
      {info.pictures > 0 && (
        <Alert tone="info" title={showing ? "Outside pictures are on" : info.pictures === 1 ? "1 outside picture is not shown" : `${info.pictures} outside pictures are not shown`}
          actions={info.picturesAllowed ? (
            <Row gap={2}>
              {!showing && <Button size="sm" onClick={() => setPictures(true)}>Show pictures</Button>}
              {info.canTrust && mailbox && (info.picturesTrusted ? <Button size="sm" variant="ghost" onClick={() => void always(false)}>Ask me again</Button> : <Button size="sm" variant="ghost" onClick={() => void always(true)}>Always from this sender</Button>)}
            </Row>
          ) : undefined}>
          {showing ? "This app fetched them for you, so the sender did not see your device. A picture it could not get shows its description instead." : info.picturesAllowed ? "Loading them can tell the sender that you opened the email. The app would fetch them for you, so nothing about your device is sent." : "You chose never to load them, in your mail settings."}
        </Alert>
      )}
      {misleading > 0 && <Alert tone="bad" title={misleading === 1 ? "1 link is not what it seems" : `${misleading} links are not what they seem`}>Look at the list of links below before you open anything.</Alert>}
      <iframe
        key={showing ? "with" : "without"} title="Formatted email" sandbox="" referrerPolicy="no-referrer" loading="lazy" src={`${base}/frame${showing ? "?pictures=1" : ""}`}
        style={{ width: "100%", height: tall ? "min(1600px, 200vh)" : height, border: "1px solid var(--line)", borderRadius: "var(--radius-sm)", background: "#fff", display: "block" }}
      />
      <Row gap={2}>
        <Button size="sm" variant="ghost" icon={tall ? "chevron-up" : "chevron-down"} aria-expanded={tall} onClick={() => setTall(!tall)}>{tall ? "Shorter" : "Taller"}</Button>
        {plain}
        <LinkButton size="sm" variant="ghost" href={`/mail/message/${encodeURIComponent(messageId)}/safety`}>What was left out</LinkButton>
        {info.cut && <Badge tone="warn">The email is very long. Its end is not shown.</Badge>}
      </Row>
      {info.links.length > 0 && <Collapsible title="Links in this email" meta={<Badge tone={misleading ? "bad" : "neutral"}>{info.links.length}</Badge>} defaultOpen={misleading > 0}><LinkList links={info.links} /></Collapsible>}
    </Stack>
  );
}

/** Every link with where it really goes. Opening one tells the site nothing about where the click came from. */
export function LinkList({ links }: { links: EmailLink[] }) {
  return (
    <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "var(--s-3)" }}>
      {links.map((link) => (
        <li key={link.n} style={{ overflowWrap: "anywhere" }}>
          <strong>[{link.n}] {link.text || "(no text)"}</strong>
          <div>
            {link.kind === "mail" ? (
              <a href={`/mail/compose?to=${encodeURIComponent(link.target)}`}>Write to {link.target}</a>
            ) : (
              <a href={link.target} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer"><bdi>{link.target.length > 160 ? `${link.target.slice(0, 160)}…` : link.target}</bdi></a>
            )}
          </div>
          <div className="ui-muted">Goes to <strong>{link.host}</strong></div>
          {link.warnings.map((warning) => <Badge key={warning} tone="bad" icon="alert">{warning}</Badge>)}
        </li>
      ))}
    </ol>
  );
}
