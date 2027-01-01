"use client";

import { useRef, useState } from "react";
import { Card, Field, Row, Textarea } from "@/components/ui";
import { MicButton } from "./MicButton";

/** A place to try the microphone where nothing can happen. */
export function Trial() {
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  return (
    <Card title="Try it" description="Press the microphone, say a sentence, press again.">
      <Row gap={2} nowrap align="start">
        <div style={{ flex: 1 }}><Field label="What was heard"><Textarea ref={box} rows={2} value={text} onChange={(event) => setText(event.target.value)} /></Field></div>
        <MicButton box={box} />
      </Row>
    </Card>
  );
}
