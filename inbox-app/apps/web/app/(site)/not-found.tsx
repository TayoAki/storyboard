import Link from "next/link";
import { Hero } from "@/components/site/parts";

export default function SiteNotFound() {
  return (
    <Hero title="There is no page here" lead="The address may be old or mistyped.">
      <p>
        Try <Link href="/help">the help centre</Link>, or <Link href="/features">see what the app does</Link>.
      </p>
    </Hero>
  );
}
