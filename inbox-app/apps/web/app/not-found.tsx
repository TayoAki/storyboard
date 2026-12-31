import { EmptyState, LinkButton } from "@/components/ui";

export default function NotFound() {
  return (
    <EmptyState
      icon="search"
      title="Page not found"
      description="There is nothing at this address. It may have been moved or deleted."
      action={
        <LinkButton variant="primary" href="/">
          Go to Activity
        </LinkButton>
      }
    />
  );
}
