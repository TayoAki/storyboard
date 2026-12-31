import { Card, Skeleton, Stack } from "@/components/ui";

/** Shown while a screen's server data loads. */
export default function Loading() {
  return (
    <Stack gap={5} role="status" aria-label="Loading">
      <Stack gap={2}>
        <Skeleton height={28} width="min(240px, 60%)" />
        <Skeleton width="min(420px, 90%)" />
      </Stack>
      <Stack gap={3}>
        {[0, 1, 2].map((index) => (
          <Card key={index}>
            <Skeleton lines={3} />
          </Card>
        ))}
      </Stack>
    </Stack>
  );
}
