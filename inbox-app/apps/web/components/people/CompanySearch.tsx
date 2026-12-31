"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FilterBar, Grow, SearchInput, Select } from "@/components/ui";

export function CompanySearch({ q, sort }: { q: string; sort: string }) {
  const router = useRouter();
  const [query, setQuery] = useState(q);
  const go = (text: string, order: string) => router.push(`/people/companies?${new URLSearchParams({ ...(text ? { q: text } : {}), ...(order !== "last" ? { sort: order } : {}) })}`);
  return (
    <FilterBar label="Find a company">
      <Grow style={{ flexBasis: 220 }}><SearchInput aria-label="Search companies" placeholder="Name or domain" value={query} onChange={setQuery} onSearch={(text) => go(text, sort)} /></Grow>
      <Select aria-label="Order" style={{ width: "auto" }} value={sort} onChange={(event) => go(query, event.target.value)} options={[{ value: "last", label: "Latest contact first" }, { value: "name", label: "By name" }, { value: "people", label: "Most people first" }, { value: "emails", label: "Most emails first" }]} />
    </FilterBar>
  );
}
