import { ApiButton } from "@/components/Buttons";

/** Only outside production. Its own line in the log says what it was, so it asks for no reason. */
export const SampleButton = () => <ApiButton url="/api/admin/sample" size="md" confirm="Add four made-up customers with sandbox mailboxes?" confirmLabel="Add sample data">Fill with sample data</ApiButton>;
