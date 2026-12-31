"use client";

import { useRouter } from "next/navigation";
import { Button, useApi, useConfirm, useToast } from "@/components/ui";

/** Delete something and go to its list. */
export function RemoveButton({ url, name, message, back }: { url: string; name: string; message: string; back: string }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  return (
    <Button size="sm" variant="danger" loading={api.busy} onClick={async () => {
      if (!(await confirm({ title: `Remove “${name}”?`, message, confirmLabel: "Remove", danger: true }))) return;
      const result = await api.run(url, { method: "DELETE", refresh: false });
      if (!result.ok) return void toast.error("It was not removed", result.error);
      toast.success("Removed");
      router.push(back);
    }}>Remove</Button>
  );
}
