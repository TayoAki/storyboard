import { icsFilename } from "@app/core";

/** A calendar file as a download, never shown in the page: its text may come from strangers. */
export const icsAnswer = (file: { name: string; text: string }) =>
  new Response(file.text, { headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": `attachment; filename="${icsFilename(file.name, new Date())}"`, "x-content-type-options": "nosniff", "cache-control": "no-store" } });
