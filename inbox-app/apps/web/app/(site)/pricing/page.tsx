import Link from "next/link";
import { CostEstimate } from "@/components/site/CostEstimate";
import { Band, Hero, Ledger, TickList } from "@/components/site/parts";
import { pageMeta, planLimitLines, sitePlans } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Pricing", description: "What the app costs here, what you pay to others, and how to estimate the AI use.", path: "/pricing" });

export default function PricingPage() {
  const plans = sitePlans();
  /** Null where the app itself sells nothing. */
  const limits = planLimitLines();
  return (
    <>
      <Hero title={plans.length ? "What it costs" : "No plans, no price list"} lead={limits ? "These plans are set by whoever runs this installation. A plan is for a whole company, with all its people and mailboxes." : plans.length ? "These plans are set by whoever runs this installation. They cannot be bought in the app: ask them." : "This installation does not sell plans, and the app takes no payments. Whoever runs it pays for the server and the AI service."} />
      {plans.length > 0 && (
        <div className="site-wrap" style={{ paddingBottom: "clamp(40px, 6vw, 72px)" }}>
          <div className="site-help-cols">
            {plans.map((plan) => (
              <section key={plan.name} style={{ borderTop: "2px solid var(--ink)", paddingTop: "var(--s-4)" }} className="site-plan">
                <h2 className="site-h3">{plan.name}</h2>
                <p style={{ margin: "var(--s-2) 0" }}><span className="site-h2">{plan.price}</span> {plan.period && <span className="site-small">{plan.period}</span>}</p>
                {plan.summary && <p className="site-small">{plan.summary}</p>}
                {(limits || plan.includes.length > 0) && <div className="site-promise" style={{ padding: 0 }}><TickList items={limits?.[plan.name] ?? plan.includes} /></div>}
              </section>
            ))}
          </div>
          {limits && <p style={{ marginTop: "var(--s-5)" }}><Link href="/billing/plans">Choose a plan in the app</Link>. You sign in first, and pay on a page of Stripe.</p>}
        </div>
      )}
      {limits && <Band title="At a limit"><div className="site-prose"><p>No mail is lost and nothing you set up is switched off. New things wait until there is room again, and emails that need the AI are left untouched and marked as not checked. Undo, your data as a file, cancelling and closing your account always work.</p></div></Band>}
      {!limits && <Band title="What costs money" intro="Paid to others, at their prices.">
        <Ledger
          rows={[
            { term: "A server", detail: "One database, one web server and one background worker." },
            { term: "The AI service", detail: "Charged by the amount of text it reads and writes, counted in tokens. Rules with fixed conditions use none." },
            { term: "Composio", detail: "Needed only to connect a Gmail or Outlook account. See their own prices." },
          ]}
        />
      </Band>}
      {!limits && <section className="site-band">
        <div className="site-wrap">
          <h2 className="site-h2" style={{ marginBottom: "var(--s-5)" }}>Estimate your AI use</h2>
          <CostEstimate />
        </div>
      </section>}
      <Band title="Keeping it in check">
        <div className="site-prose">
          <p>Set a daily limit for AI use in Settings. When it is reached, rules with fixed conditions keep working, and emails that need the AI are left untouched and marked as not checked.</p>
          <p>The Usage screen shows how much was used, by day and by model. Enter your prices there to see the cost. <Link href="/help/insights-and-usage">How to read it</Link></p>
        </div>
      </Band>
    </>
  );
}
