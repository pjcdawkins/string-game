/**
 * Light/dark scene palettes following the system colour scheme
 * (`prefers-color-scheme`). The instrument's wood tones are shared between
 * themes — they read well on both backgrounds — so a theme only carries the
 * background and the string colours. The glow is no longer theme-dependent:
 * it always uses additive blending at a constant lightness (see
 * `GLOW_LIGHTNESS` in `visualString.ts`), so it carries no field here.
 *
 * The CSS side of the same switch lives in `src/style.css` (`--bg` must match
 * `bg` here so the HUD and the WebGL clear colour agree).
 */

export interface SceneTheme {
  light: boolean;
  bg: number;
  string: number;
  /** Opacity of the three idle (unselected) strings — the selected string
   * draws at full contrast over them. */
  idleStringOpacity: number;
  /** Colour an idle string shifts toward while it rings (sympathetic
   * resonance / ring-on). Whiter than the idle gray in BOTH themes: the
   * strings always lie over the ebony board and the amber top plate — never
   * the page background — so brightening gains contrast regardless of the
   * colour scheme. */
  resonantString: number;
}

export const DARK: SceneTheme = {
  light: false,
  bg: 0x0b0e14,
  string: 0xdde3ee,
  idleStringOpacity: 0.3,
  resonantString: 0xffffff,
};

export const LIGHT: SceneTheme = {
  light: true,
  // strings are metal: a mid silver reads against the ebony board, the
  // maple body AND the light background (the old near-black string
  // disappeared against the fingerboard it actually lies over)
  string: 0xaab4c4,
  idleStringOpacity: 0.45,
  resonantString: 0xffffff,
  bg: 0xece8df,
};

// via globalThis, so modules that import this also load in Node (unit tests)
const query = globalThis.matchMedia?.("(prefers-color-scheme: light)");

export function currentTheme(): SceneTheme {
  return query?.matches ? LIGHT : DARK;
}

export function onThemeChange(cb: (t: SceneTheme) => void): void {
  query?.addEventListener("change", () => cb(currentTheme()));
}
