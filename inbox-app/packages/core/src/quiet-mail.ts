/**
 * Mail that can wait: newsletters, offers and automatic notices. The inbox
 * shows it as one row. It goes by the label or the category of the sender,
 * by name, because both can be made and named by the person.
 */
const QUIET = new Set([
  "newsletter", "newsletters", "marketing", "promotion", "promotions", "offers", "notification", "notifications", "apps", "app", "social", "updates", "forums",
  // The mail services' own words for the same.
  "category_promotions", "category_social", "category_updates", "category_forums",
]);

export const isQuietName = (name: string) => QUIET.has(name.trim().toLowerCase());
