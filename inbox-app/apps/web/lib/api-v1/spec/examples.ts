/** A rule the web app accepts, used as the example body in the documentation and in tests. */
export const VALID_RULE_EXAMPLE = {
  name: "Receipts",
  conditions: { subject: "receipt, invoice" },
  actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }],
  trustLevel: "auto_reversible",
};
