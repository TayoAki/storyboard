"use client";

import { useState, type ReactNode } from "react";
import { Tabs } from "@/components/ui";

export type SettingsPanel = { id: string; label: string; content: ReactNode };

/** The settings tabs. The open tab is kept in the address (?tab=privacy) so it survives a reload and can be linked to. */
export function SettingsTabs({ panels, initial }: { panels: SettingsPanel[]; initial: string }) {
  const [tab, setTab] = useState(panels.some((panel) => panel.id === initial) ? initial : panels[0]!.id);
  return (
    <Tabs
      label="Settings"
      items={panels}
      value={tab}
      onChange={(id) => {
        setTab(id);
        window.history.replaceState(null, "", `?tab=${id}`);
      }}
    />
  );
}
