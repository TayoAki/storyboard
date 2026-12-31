import Link from "next/link";
import { availableSignInMethods } from "@/lib/auth/methods";
import { sandboxMailboxesEnabled } from "@/lib/auth/policy";

/** The invitation at the end of a page. It offers only what this installation can really do. */
export function TryIt({ primary = true }: { primary?: boolean }) {
  const canSignIn = availableSignInMethods().length > 0;
  const practice = sandboxMailboxesEnabled();
  return (
    <div className="site-actions">
      {canSignIn && (
        <a href="/login" className={`ui-btn ui-btn-lg ${primary ? "ui-btn-primary" : "ui-btn-secondary"}`}>
          {practice ? "Try it on a practice mailbox" : "Sign in"}
        </a>
      )}
      <Link href="/safety">See how it stays safe</Link>
    </div>
  );
}
