import Link from "next/link";
import { Icon } from "@/components/ui";
import "./setup.css";

/** At the top of the assistant's side of the sidebar until everything is set up: how far along, and the way to the rest. */
export function SetupCard({ done, total }: { done: number; total: number }) {
  return (
    <Link href="/setup" className="setup-card">
      <SetupRing done={done} total={total} />
      <span><strong>Finish setting up</strong><small>{done} of {total} done</small></span>
      <Icon name="chevron-right" size={16} />
    </Link>
  );
}

export function SetupRing({ done, total, size = 28 }: { done: number; total: number; size?: number }) {
  const length = 2 * Math.PI * 10;
  return (
    <svg className="setup-ring" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="12" r="10" data-done strokeDasharray={`${(length * done) / total} ${length}`} transform="rotate(-90 12 12)" />
    </svg>
  );
}
