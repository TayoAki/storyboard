/**
 * True for a viewer: the page then leaves out requests it would make by itself
 * (marking as read, "I am here"). Only a courtesy; the server refuses them
 * anyway. The layout writes the role on <body>.
 */
export const onlyLooking = () => typeof document !== "undefined" && document.body.dataset.mailboxRole === "viewer";
