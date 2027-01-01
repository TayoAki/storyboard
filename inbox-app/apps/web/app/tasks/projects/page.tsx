import { redirect } from "next/navigation";

/** Projects have a place of their own now. */
export default function OldProjectsPage() {
  redirect("/projects");
}
