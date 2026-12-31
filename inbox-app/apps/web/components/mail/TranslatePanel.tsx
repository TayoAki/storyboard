"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, apiRequest, Button, Card, Field, Row, Select, Spinner, Stack, useToast } from "@/components/ui";
import { BodyText } from "./MessageBody";
import { useMailRights } from "./Rights";

export type TranslationView = { id: string; language: string; status: "working" | "done" | "failed"; detected: string | null; text: string | null; cut: boolean; error: string | null };

/** Ask for a translation and follow it until it is there. The translation is AI text: it is shown as plain text and nothing acts on it. */
export function TranslatePanel({ messageId, languages, preferred, initial, budget }: { messageId: string; languages: string[]; preferred: string; initial: TranslationView[]; budget: string }) {
  const toast = useToast();
  const { act } = useMailRights();
  const [known, setKnown] = useState(initial);
  const [language, setLanguage] = useState(initial.some((entry) => entry.language === preferred) ? preferred : (initial[0]?.language ?? preferred));
  const [asking, setAsking] = useState(false);
  const current = known.find((entry) => entry.language === language) ?? null;
  const put = (entry: TranslationView) => setKnown((list) => [entry, ...list.filter((other) => other.language !== entry.language)]);
  const waiting = current?.status === "working" ? current.id : null;
  const since = useRef(0);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    since.current = Date.now();
    setSlow(false);
    const timer = setInterval(async () => {
      const result = await apiRequest<{ translation: TranslationView }>(`/api/mail/translations/${encodeURIComponent(waiting)}`, { method: "GET" });
      if (result.ok) put(result.data.translation);
      if (Date.now() - since.current > 60_000) setSlow(true);
    }, 1500);
    return () => clearInterval(timer);
  }, [waiting]);
  const ask = async () => {
    setAsking(true);
    const result = await apiRequest<{ translation: TranslationView }>("/api/mail/translations", { body: { messageId, language } });
    setAsking(false);
    if (result.ok) put(result.data.translation);
    else toast.error("Could not ask for a translation", result.error);
  };
  const drop = async () => {
    const result = await apiRequest(`/api/mail/translations/${encodeURIComponent(current!.id)}`, { method: "DELETE" });
    if (!result.ok) return void toast.error("Could not delete it", result.error);
    setKnown((list) => list.filter((entry) => entry.id !== current!.id));
  };
  return (
    <Card title="Translation" description={current?.status === "done" && current.detected ? `From ${current.detected} to ${current.language}. Made by AI: check anything that matters against the original.` : budget}>
      <Stack gap={4}>
        <Row gap={3} align="end">
          <div style={{ flex: "0 1 260px" }}><Field label="Language"><Select value={language} onChange={(event) => setLanguage(event.target.value)} options={languages.map((name) => ({ value: name, label: known.some((entry) => entry.language === name && entry.status === "done") ? `${name} (ready)` : name }))} /></Field></div>
          {act && current?.status !== "done" && <Button variant="primary" loading={asking} disabled={waiting !== null} onClick={() => void ask()}>{current?.status === "failed" ? "Try again" : "Translate"}</Button>}
          {act && current?.status === "done" && <Button variant="ghost" icon="trash" onClick={() => void drop()}>Delete this translation</Button>}
        </Row>
        <div aria-live="polite">
          {waiting && <Row gap={2}><Spinner /> <span>{slow ? "This is taking longer than usual. You can leave; it will be here when you come back." : "Translating…"}</span></Row>}
          {current?.status === "failed" && <Alert tone="bad" title="It could not be translated">{current.error}</Alert>}
          {current?.status === "done" && <><BodyText text={current.text ?? ""} />{current.cut && <Alert tone="warn">The email is long. Only its first part was translated.</Alert>}</>}
        </div>
      </Stack>
    </Card>
  );
}
