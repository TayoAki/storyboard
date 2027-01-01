"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Icon, IconButton, LinkButton, type IconName } from "@/components/ui";

/** What a screen is for, at its top until the person closes it. Kept in this browser. */
export function IntroCard({ id, icon, title, href, children }: { id: string; icon: IconName; title: string; /** The help article. */ href: string; children: ReactNode }) {
  const [shown, setShown] = useState(false);
  const key = `intro-closed:${id}`;
  useEffect(() => setShown(!localStorage.getItem(key)), [key]);
  if (!shown) return null;
  return (
    <section className="ui-intro" aria-label={title}>
      <Icon name={icon} size={20} />
      <div>
        <h2>{title}</h2>
        <p>{children}</p>
        <LinkButton size="sm" href={href}>How it works</LinkButton>
      </div>
      <IconButton size="sm" icon="close" label="Close this introduction" onClick={() => { localStorage.setItem(key, "1"); setShown(false); }} />
    </section>
  );
}
