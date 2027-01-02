/** When the app was last changed (ISO 8601). Filled in by vite.config.ts. */
declare const __LAST_UPDATED__: string;

/** The pieces planned by the build (vite.config.ts), by the name of their score: where each plan is, and how long
 * it lasts in seconds. None on the development server. */
declare module "virtual:plans" {
  const plans: Record<string, { url: string; duration: number } | undefined>;
  export default plans;
}
