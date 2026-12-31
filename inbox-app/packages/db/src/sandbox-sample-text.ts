/**
 * Wording for the sample mail that fills a sandbox mailbox (see
 * sandbox-samples.ts). Every person, company and address here is made up, and
 * every address is on the reserved ".test" domain, so nothing can reach a
 * real mailbox.
 */

export type SamplePerson = { name: string; email: string };

export const PEOPLE: SamplePerson[] = [
  { name: "Dana Whitfield", email: "dana@northwind-studio.test" },
  { name: "Marcus Oyelaran", email: "marcus.oyelaran@brightharbor.test" },
  { name: "Priya Raman", email: "priya@lanternworks.test" },
  { name: "Tomás Herrera", email: "tomas@copperfield-partners.test" },
  { name: "Ingrid Solberg", email: "ingrid.solberg@fjordline.test" },
  { name: "Kwame Mensah", email: "kwame@riverbend-supply.test" },
  { name: "Lucía Ferrand", email: "lucia@atelier-ferrand.test" },
  { name: "Owen Gallagher", email: "owen.gallagher@slatepoint.test" },
  { name: "Mei Tanaka", email: "mei@paperkite.test" },
  { name: "Samira Haddad", email: "samira@oakandember.test" },
  { name: "Jonas Lindqvist", email: "jonas@tidewater-labs.test" },
  { name: "Abigail Okafor", email: "abigail.okafor@harrowgate.test" },
];

export const FAMILY: SamplePerson[] = [
  { name: "Mum", email: "rosalind.hart@homepost.test" },
  { name: "Theo", email: "theo.hart@homepost.test" },
  { name: "Aunt Bea", email: "beatrice.lowe@homepost.test" },
];

export const WORK_TOPICS = [
  "the spring catalogue", "the onboarding flow", "the supplier contract", "the pricing page", "the warehouse move", "the annual report",
  "the conference booth", "the support handbook", "the hiring plan", "the partner portal", "the photo shoot", "the budget forecast",
];

export const WORK_SUBJECTS = [
  "Next steps on {topic}", "Quick question about {topic}", "Draft of {topic} for your review", "Timeline for {topic}",
  "Notes from today's call on {topic}", "Can we revisit {topic}?", "Two options for {topic}", "Feedback on {topic}",
];

export const WORK_OPENERS = [
  "Thanks for the time earlier this week. I wrote up where I think we landed on {topic} so nothing gets lost.",
  "I have been going through {topic} and a few things need a decision from you before I can carry on.",
  "Following up on {topic}: the first version is ready and I would value your eyes on it before it goes wider.",
  "A short update on {topic}. Most of it is on track, and one part is going to be later than we hoped.",
];

export const WORK_DETAILS = [
  "The main open point is who signs off the final numbers. I can take that on if it helps.",
  "We are about four days behind the plan, mostly because the figures arrived late. I do not think it changes the end date.",
  "I have attached nothing on purpose: the document is still moving, and I would rather walk you through it.",
  "There are two ways to do this. The cheaper one takes a week longer; the faster one needs an extra pair of hands.",
  "The team asked whether we can drop the third section. I think we can, and it would make the rest clearer.",
  "If we agree by Friday, I can have the next version with you early the week after.",
  "One risk worth naming: the supplier has not confirmed their side in writing yet.",
];

export const WORK_ASKS = [
  "Could you tell me which option you prefer?", "Does Thursday morning work for a quick call?", "Let me know if I have missed anything.",
  "Are you happy for me to go ahead on that basis?", "Would you rather see it once more before it goes out?",
];

export const OWNER_REPLIES = [
  "Thanks, this is clear. Go with the faster option; I will find the extra help.",
  "Thursday morning works. Send me a time and I will hold it.",
  "Happy for you to go ahead. Please copy me when it goes out.",
  "Let me look at the numbers first. I will come back to you tomorrow.",
  "Agreed on dropping the third section. Everything else looks right to me.",
  "Good catch on the supplier. Can you chase them and tell me what they say?",
];

export const FOLLOW_UPS = [
  "Perfect, thank you. I will get that moving today.", "Understood. I will send a time for Thursday shortly.",
  "Will do. I should have their answer by the end of the week.", "Thanks. I have updated the plan and shared it with the others.",
  "That works. One more thing I forgot to mention: the room is only free until noon.",
];

export const SHOPS = [
  { name: "Fernhill Coffee", domain: "fernhill-coffee.test" }, { name: "Kettle & Twine", domain: "kettleandtwine.test" },
  { name: "Brightside Books", domain: "brightsidebooks.test" }, { name: "Meridian Cycles", domain: "meridiancycles.test" },
  { name: "Hollow Oak Hardware", domain: "hollowoak.test" }, { name: "Saltmarsh Grocer", domain: "saltmarsh-grocer.test" },
];
export const SHOP_ITEMS = ["House blend, 1 kg", "Linen notebook, set of 3", "Paperback order", "Inner tubes x2", "Brass hooks, pack of 10", "Weekly vegetable box", "Desk lamp", "Rain jacket"];

export const NEWSLETTERS = [
  { name: "The Slow Ledger", domain: "slowledger.test", topics: ["what a quiet quarter teaches", "three habits of careful teams", "the case for boring tools"] },
  { name: "Field Notes Weekly", domain: "fieldnotesweekly.test", topics: ["a walk along the estuary", "birds of late winter", "maps worth keeping"] },
  { name: "Makers' Dispatch", domain: "makersdispatch.test", topics: ["small workshops, big orders", "pricing handmade work", "a studio tour in Leith"] },
  { name: "Kitchen Almanac", domain: "kitchenalmanac.test", topics: ["soups for cold weeks", "what to do with too many lemons", "bread without fuss"] },
];
export const NEWSLETTER_PARAGRAPHS = [
  "This week's issue is shorter than usual, because the best thing we read was short too.",
  "A reader wrote in to disagree with last week's piece, and they were right about most of it.",
  "We spent a day with a team that has not missed a deadline in two years. Their secret is unglamorous: they plan less.",
  "Below are five links we kept coming back to, and one we wish we had not opened.",
  "Next week: an interview we have been trying to arrange since the summer.",
];

export const CITIES = ["Lisbon", "Bergen", "Kyoto", "Montréal", "Cape Town", "Edinburgh", "Valparaíso"];
export const TRAVEL_FIRMS = [{ name: "Skylark Rail", domain: "skylarkrail.test" }, { name: "Harbour Stays", domain: "harbourstays.test" }, { name: "Coastline Air", domain: "coastlineair.test" }];

export const FAMILY_SUBJECTS = ["Sunday lunch?", "Photos from the weekend", "Dad's birthday plan", "Did you get my message?", "The recipe you asked for", "Train times for Saturday"];
export const FAMILY_BODIES = [
  "Are you still coming on Sunday? I am doing the roast, and Theo is bringing the pudding, so just bring yourselves.",
  "I finally sorted the photos from the weekend. The one of you on the pier is my favourite. I will print a few.",
  "For Dad's birthday I thought we could book the place by the river. It is the same weekend as the market, so we should decide soon.",
  "Here is the recipe. The trick is to let the onions go for much longer than seems sensible.",
  "The 10:14 gets in just before noon. If you take the later one, tell me and I will meet that instead.",
];

export const CUSTOMER_SUBJECTS = ["Question about my order", "Is this still available?", "Problem signing in", "Invoice for last month", "Can I change my delivery date?"];
export const CUSTOMER_BODIES = [
  "I placed an order last Tuesday and have not had a dispatch note yet. Could you check where it is?",
  "I saw the listing on your site yesterday. Is it still available, and could it be delivered before the end of the month?",
  "I cannot sign in since this morning. The reset email arrives, but the link says it has expired.",
  "Could you send the invoice for last month again? The one I have shows the old address.",
  "We will be away the week you planned to deliver. Is it possible to move it to the following Monday?",
];

export const OUTBOUND_SUBJECTS = ["Introduction", "Checking in", "Quote request", "Thank you for yesterday", "Availability next month"];
export const OUTBOUND_BODIES = [
  "We have not met, but a colleague suggested I write to you. I run a small studio and we are looking for a partner for a project this spring.",
  "I wanted to check in on the proposal I sent a fortnight ago. No rush at all; I just did not want it to get buried.",
  "Could you send me a quote for forty units, delivered to the address below? We would need them by the middle of next month.",
  "Thank you for making the time yesterday. It was exactly the conversation we needed, and I left with a much clearer plan.",
  "Do you have any availability next month? Two days would be enough, and we are flexible about which.",
];

export const SIGN_OFFS = ["Best,", "Thanks,", "All the best,", "Kind regards,", "Speak soon,"];
