"use client";

import { useEffect } from "react";
import { Button, ErrorState, LinkButton } from "@/components/ui";

/** Shown when a screen throws while rendering. `retry` re-fetches and re-renders it. */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = error instanceof Error && "digest" in error ? String((error as { digest?: unknown }).digest ?? "") : "";
  return (
    <ErrorState
      title="This screen could not be loaded"
      message={
        <>
          Something went wrong on our side. Try again; if it keeps happening, check that the database is running.
          {digest && <> Reference: <code>{digest}</code></>}
        </>
      }
      action={
        <>
          <Button variant="primary" icon="refresh" onClick={() => retry()}>
            Try again
          </Button>
          <LinkButton href="/">Go to Activity</LinkButton>
        </>
      }
    />
  );
}
