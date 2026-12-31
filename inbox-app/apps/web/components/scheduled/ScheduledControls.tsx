"use client";

import { useState } from "react";
import { Button, Row } from "@/components/ui";
import { ChangeTimeDialog } from "./ChangeTimeDialog";
import { useSchedule, type Schedulable } from "./useSchedule";

/** Run now, change the time, or cancel one scheduled action. */
export function ScheduledControls({ action, disabled }: { action: Schedulable; disabled?: boolean }) {
  const schedule = useSchedule();
  const [moving, setMoving] = useState(false);
  const off = disabled || schedule.busy;
  return (
    <Row gap={2}>
      <Button size="sm" icon="zap" disabled={off} onClick={() => void schedule.runNow([action])}>
        Run now
      </Button>
      <Button size="sm" icon="clock" disabled={off} onClick={() => setMoving(true)}>
        Change time
      </Button>
      <Button size="sm" variant="danger" disabled={off} onClick={() => void schedule.cancel([action])}>
        Cancel
      </Button>
      {moving && (
        <ChangeTimeDialog
          actions={[action]}
          busy={schedule.busy}
          onClose={() => setMoving(false)}
          onMove={async (to) => {
            if ((await schedule.move([action], to))?.length === 0) setMoving(false);
          }}
        />
      )}
    </Row>
  );
}
