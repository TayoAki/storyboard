import type { ReactNode } from "react";
import { PrintFit } from "@/components/reports/PrintFit";
import "@/components/reports/reports.css";

export default function ReportsLayout({ children }: { children: ReactNode }) {
  return <div className="rep"><PrintFit />{children}</div>;
}
