"use client";

import { Button, useApi, useToast } from "@/components/ui";

/** The user's own answer for one result. "Not cold" also takes back what the filter did. */
export function VerdictButtons({ id, email, cold, size = "sm" }: { id: string; email: string; /** What the email counts as now. */ cold: boolean; size?: "sm" | "md" }) {
  const api = useApi();
  const toast = useToast();
  async function say(answer: boolean) {
    const result = await api.run(`/api/cold-email/results/${id}`, { body: { cold: answer } });
    if (!result.ok) toast.error("Could not save that", result.error);
    else if (answer) toast.success("Marked as cold", `The next email from ${email} will be treated as cold. This one stays where it is.`);
    else toast.success("Marked as not cold", `${email} will not be judged again, and what the filter did to their emails is being undone.`);
  }
  return cold ? <Button size={size} nowrap loading={api.busy} onClick={() => say(false)}>Not cold</Button> : <Button size={size} nowrap variant={size === "sm" ? "ghost" : "secondary"} loading={api.busy} onClick={() => say(true)}>This was cold</Button>;
}
