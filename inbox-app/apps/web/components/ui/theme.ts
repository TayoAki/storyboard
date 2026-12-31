/**
 * Inline script for <head> (see app/layout.tsx). It runs before the first
 * paint and applies a saved theme choice, so the page never flashes the wrong
 * theme. With nothing saved, CSS follows the system setting.
 */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("theme");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}`;
