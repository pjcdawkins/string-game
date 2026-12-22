/** Enough of a page for the input and scene modules to load in Node. Import it
 * before them: scene/theme.ts reads `window` as it loads. */
(globalThis as { window?: unknown }).window ??= { addEventListener: () => {} };
export {};
