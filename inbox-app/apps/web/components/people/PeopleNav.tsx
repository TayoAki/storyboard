import { SectionNav } from "@/components/ui";

const LINKS = [
  { href: "/people", label: "People" }, { href: "/people/companies", label: "Companies" }, { href: "/people/segments", label: "Segments" }, { href: "/people/duplicates", label: "Duplicates" }, { href: "/people/import", label: "Import" },
  { href: "/people/tags", label: "Tags" }, { href: "/people/fields", label: "Fields" }, { href: "/people/do-not-contact", label: "Do not contact" }, { href: "/people/settings", label: "Settings" },
] as const;

/** The screens of this area, under the title of each. */
export const PeopleNav = () => <SectionNav label="People" links={LINKS} />;
