import type { ReactNode } from "react";
import { FeatureNote } from "@/components/company/FeatureNote";

export default function Layout({ children }: { children: ReactNode }) {
  return <><FeatureNote feature="recorder" />{children}</>;
}
