// Wire format shared by page extraction, rendering, and engine validation.
// The token survives machine translation intact, so inline code and formulas
// can be swapped out before translation and restored afterwards.
export const PLACEHOLDER_PREFIX = "[ZT_KEEP_";
export const PLACEHOLDER = /\[ZT_KEEP_(\d+)\]/g;
export const placeholder = (index: number) => `${PLACEHOLDER_PREFIX}${index}]`;
