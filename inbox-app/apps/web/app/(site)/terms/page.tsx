import { billingSetup } from "@app/db";
import Link from "next/link";
import { Blank, LegalDraft } from "@/components/site/LegalDraft";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Terms (draft)", description: "Draft terms of use, not yet reviewed by a lawyer.", path: "/terms", index: false });

export default function TermsPage() {
  return (
    <LegalDraft title="Terms of use" lead="A starting point for a lawyer. It records what the software does and leaves the legal decisions open.">
      <h2>Who this is between</h2>
      <p>You, and <Blank>name, legal form and address of the operator</Blank>. <Blank>Whether the app is offered to businesses only, or to consumers too</Blank></p>

      <h2>What the app does</h2>
      <p>It applies your rules to email in a mailbox you connect: it labels, files, drafts, and in the cases you allow, sends. What it does and does not do is described on <Link href="/features">What it does</Link> and <Link href="/limits">What it cannot do</Link>. <Blank>Whether those pages are part of the agreement</Blank></p>

      <h2>Your part</h2>
      <ul>
        <li>Connect only mailboxes you are allowed to use.</li>
        <li>Check what your rules do, and read what you approve. An email sent under your rule or with your approval is your email.</li>
        <li>Follow the law on business email and on other people’s data.</li>
        <li>Do not use the app to send unwanted bulk email, to deceive people, or to disturb the service.</li>
        <li>Keep your sign-in and your API keys to yourself.</li>
      </ul>

      <h2>The AI makes mistakes</h2>
      <p>Some choices and all drafts written by the AI can be wrong. Our <Link href="/accuracy">test results</Link> are not a promise about your mailbox. <Blank>Wording on what is and is not warranted</Blank></p>

      <h2>What cannot be undone</h2>
      <p>A sent email cannot be called back. Undo for other actions needs the app’s record of them, which goes when you delete your data.</p>

      <h2>Other services</h2>
      <p>The app relies on an AI service, on Composio for Gmail and Outlook, and on your mail provider. Their own terms apply to what they do. <Blank>Responsibility when one of them fails</Blank></p>

      <h2>Price and payment</h2>
      {billingSetup().on
        ? <p>Plans and prices are on the <Link href="/pricing">pricing page</Link>. Payments go through Stripe. A plan renews by itself until it is cancelled, which is possible at any time on the Plan and billing screen. <Blank>Refunds, taxes and changes of price</Blank></p>
        : <p>This installation takes no payments. <Blank>Decide whether anything is charged</Blank></p>}

      <h2>Availability</h2>
      <p><Blank>Any promise about uptime or support. None is made today</Blank></p>

      <h2>Liability</h2>
      <p><Blank>Limits of liability, within what the law allows</Blank></p>

      <h2>Ending it</h2>
      <p>You can stop at any time: remove your mailbox, and your data for it goes too. Emails in your own mailbox stay as they are. <Blank>When and how the operator may end access, and with how much notice</Blank></p>

      <h2>Law and disputes</h2>
      <p><Blank>Applicable law and place of jurisdiction</Blank></p>

      <h2>Changes</h2>
      <p>Version: draft of 31 December 2026. <Blank>How changes are announced and accepted</Blank></p>
    </LegalDraft>
  );
}
