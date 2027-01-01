import Link from "next/link";
import { Band, Hero } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "About", description: "Why the app exists and the choices behind it.", path: "/about" });

export default function AboutPage() {
  return (
    <>
      <Hero title="It began with one wish: when I get a lead, reply to it" lead="That sounds simple. Then come the questions. Reply to whom? What if the form was filled in with someone else’s address? What if the app is wrong? This app is our answer to those questions." />
      <Band title="What we decided">
        <div className="site-prose">
          <h3>Undo before speed</h3>
          <p>People turn automation off after one bad surprise. So the first thing we built was the way back, and only then the things that need it.</p>
          <h3>Plain rules before AI</h3>
          <p>If two words in a subject line settle it, no AI is asked. That is faster, costs nothing and never changes its mind.</p>
          <h3>A person before sending</h3>
          <p>An email carries your name. The app may prepare it. You send it, unless you wrote the words yourself and said it may go.</p>
          <h3>Reasons on every line</h3>
          <p>The app writes down why it did each thing, in words you can read. If it cannot explain itself, you should not have to trust it.</p>
          <h3>Keep little</h3>
          <p>It stores who wrote, the subject and what was done. The emails themselves stay in your mailbox.</p>
        </div>
      </Band>
      <Band title="Where it is now">
        <div className="site-prose">
          <p>The app is young. It works on the practice mailbox that is built in, and it has not been run on a live Gmail or Outlook account yet. We say so on this site because you would find out anyway.</p>
          <p>“Inbox app” is a working name.</p>
          <p><Link href="/limits">What it cannot do</Link> · <Link href="/accuracy">How accurate it is</Link> · <Link href="/contact">Contact</Link></p>
        </div>
      </Band>
    </>
  );
}
