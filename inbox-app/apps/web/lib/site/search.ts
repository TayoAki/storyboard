import type { Article } from "@/content/help/types";
import { plainText } from "./markup";

/** Words that say nothing about the subject. */
const SKIP = new Set("a an and are as at be but by can cant do does for from get has have how i if in is it me my not of on or so that the this to was what when where which who why will with you your".split(" "));
const fold = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/['’]/g, "");
const wordsOf = (text: string) => fold(text).split(/[^a-z0-9]+/).filter(Boolean);
/** "archived", "archives" and "archiving" find each other. */
const stem = (word: string) => (word.length > 4 ? word.replace(/(ings?|ed|es|s|e)$/, "") : word.replace(/s$/, ""));

export type Hit = { article: Article; score: number };

export function queryWords(query: string): string[] {
  const all = [...new Set(wordsOf(query.slice(0, 200)).slice(0, 12).map(stem))];
  const useful = all.filter((word) => !SKIP.has(word));
  return useful.length ? useful : all;
}

/** Articles for a question, best first. A title counts most, then the extra words, the summary and the text. Every word helps; none is required. */
export function searchArticles(articles: readonly Article[], query: string): Hit[] {
  const wanted = queryWords(query);
  if (wanted.length === 0) return [];
  const hits: Hit[] = [];
  for (const article of articles) {
    const text = plainText(article.body);
    const fields: [string[], number][] = [[wordsOf(article.title).map(stem), 10], [wordsOf(article.words ?? "").map(stem), 7], [wordsOf(article.summary).map(stem), 4], [wordsOf(text).map(stem), 1]];
    let score = 0;
    let found = 0;
    for (const word of wanted) {
      let best = 0;
      for (const [list, weight] of fields) {
        if (list.includes(word)) best = Math.max(best, weight);
        else if (word.length >= 4 && list.some((entry) => entry.startsWith(word))) best = Math.max(best, weight * 0.6);
      }
      if (best) found += 1;
      score += best;
    }
    // One stray word out of several in the running text is not an answer.
    if (found === 0 || (wanted.length > 2 && found === 1 && score < 4)) continue;
    hits.push({ article, score: score * (found / wanted.length) });
  }
  return hits.sort((a, b) => b.score - a.score || a.article.title.localeCompare(b.article.title)).slice(0, 12);
}
