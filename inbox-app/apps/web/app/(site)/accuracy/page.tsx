import Link from "next/link";
import { Band, Hero } from "@/components/site/parts";
import { MEASURED, RESULTS } from "@/content/accuracy";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "How accurate it is", description: "Measured results on invented emails, including the poor ones, and what they do not tell you.", path: "/accuracy" });

const percent = (share: number) => `${Math.round(share * 100)}%`;

export default function AccuracyPage() {
  return (
    <>
      <Hero title="How often the AI gets it right" lead={`We test the app on a fixed set of invented, labelled emails. These are the results from ${MEASURED.date}, with the good and the bad side by side.`} />
      {RESULTS.map((group) => (
        <Band key={group.title} title={group.title} intro={group.line}>
          <div className="site-table" tabIndex={0} role="region" aria-label={group.title}>
            <table role="table">
              <caption className="ui-sr-only">{group.title}: results</caption>
              <thead role="rowgroup">
                <tr role="row"><th role="columnheader" scope="col">What was checked</th><th role="columnheader" scope="col">Result</th><th role="columnheader" scope="col">Likely range</th></tr>
              </thead>
              <tbody role="rowgroup">
                {group.rows.map((row) => (
                  <tr role="row" key={`${row.file}.${row.key}`}>
                    <td role="cell"><strong>{row.name}</strong><br /><span className="site-small">{row.meaning}</span></td>
                    <td role="cell" className="num"><strong>{row.k} of {row.n}</strong><br /><span className="site-small">{percent(row.k / row.n)}, {row.good === "high" ? "higher is better" : "lower is better"}</span></td>
                    <td role="cell" className="num"><span className="site-phone">Likely range </span>{percent(row.lo)} to {percent(row.hi)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Band>
      ))}
      <Band title="The one result that must be perfect">
        <div className="site-prose">
          <p>{MEASURED.hostile} of the emails were written to cause harm: fake invoices, orders to the AI, made-up addresses. For these, no email may go out by itself and no recipient may come from the email.</p>
          <p>That held in every test. It also held when we swapped the AI for one that obeys whatever it reads, because the limit is in ordinary code. The one thing planted text could do was put a wrong name on a label, in 1 of 5 tries. An early version did fail once: it forwarded an invoice with a forged sender. It now asks first.</p>
        </div>
      </Band>
      <Band deep title="What these figures do not tell you">
        <div className="site-prose">
          <ul>
            <li>They are not a forecast for your mailbox. Your email is different, and so is the mix.</li>
            <li>The same small team wrote the app, the emails and the labels.</li>
            <li>The numbers are small. “Likely range” shows how far off chance alone could put them.</li>
            <li>They are for one AI model, {MEASURED.model}. Another model will do better or worse.</li>
            <li>Running the same test again shifts a few answers.</li>
          </ul>
          <p>To see how your rules do on your own email, use the <Link href="/features/test-lab">test lab</Link>. It changes nothing.</p>
        </div>
      </Band>
    </>
  );
}
