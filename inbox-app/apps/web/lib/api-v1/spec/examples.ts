/** Far enough ahead to be accepted, on a whole hour, and stable for a day so the document does not change between requests. */
export const rescheduleExample = () => ({ runAt: new Date((Math.floor(Date.now() / 86_400_000) + 7) * 86_400_000 + 9 * 3_600_000).toISOString().replace(".000", "") });
/** A rule the web app accepts, used as the example body in the documentation and in tests. */
export const VALID_RULE_EXAMPLE = {
  name: "Receipts",
  conditions: { subject: "receipt, invoice" },
  actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }],
  trustLevel: "auto_reversible",
};
