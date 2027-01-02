/** What a pipe network may hold. Apart from `pipeNetwork.ts`, since `editOps.ts` checks it too. */
export const MAX_PIPE_NODES = 500;
export const MAX_PIPES = 500;

/** Names stand in a table of cells, so they have no space, comma or semicolon. "-" means no node there. */
export const isPipeNodeName = (n: unknown): n is string => typeof n === "string" && n !== "-" && n.length <= 80 && /^[^\s,;"#]+$/.test(n);
