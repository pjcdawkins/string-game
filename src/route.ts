/**
 * The instrument in the address. `/violin` and `/cello` name one; any other address becomes
 * that of the one last chosen here, or the violin's. Choosing one, or a piece for it, moves on
 * to its address, and the browser's back and forward buttons go through the choices.
 *
 * `/violin/god-rest-you-merry` is a link to a piece on its instrument, by the name of its score. The
 * page offers to play it. The address stays until another piece or instrument is chosen.
 */
import { STRINGS_OF } from "./instrument";
import type { InstrumentName } from "./instrument";

/** localStorage: the instrument last chosen, in the menu or with a piece. */
const CHOSEN_KEY = "stringGame.instrument";

const isInstrument = (name: unknown): name is InstrumentName => Object.keys(STRINGS_OF).includes(name as string);

const parts = (path: string): string[] => path.replace(/^\/|\/$/g, "").toLowerCase().split("/");

/** The instrument that a path names, if any. */
export function instrumentAt(path: string): InstrumentName | null {
  const [name, , ...more] = parts(path);
  return isInstrument(name) && !more.length ? name : null;
}

/** The piece that a path names, if any. It may not exist. */
export function pieceAt(path: string): string | null {
  return (instrumentAt(path) && parts(path)[1]) || null;
}

const addressOf = (instrument: InstrumentName): string => `/${instrument}${location.search}`;

function lastChosen(): InstrumentName | null {
  try {
    const name = localStorage.getItem(CHOSEN_KEY);
    return isInstrument(name) ? name : null;
  } catch {
    return null; // storage may be blocked
  }
}

/** The instrument to open with. Its address replaces `/`, which going back would otherwise find. */
export function openingInstrument(): InstrumentName {
  const instrument = instrumentAt(location.pathname) ?? lastChosen() ?? "violin";
  if (instrumentAt(location.pathname) !== instrument) history.replaceState(null, "", addressOf(instrument) + location.hash);
  return instrument;
}

/** Remember the user's choice, and show its address. The link to `piece` is left as it is. */
export function choseInstrument(instrument: InstrumentName, piece?: string): void {
  try {
    localStorage.setItem(CHOSEN_KEY, instrument);
  } catch {
    // storage may be blocked: it lasts until the page is reloaded
  }
  const linked = pieceAt(location.pathname);
  if (instrumentAt(location.pathname) !== instrument || (linked && linked !== piece)) history.pushState(null, "", addressOf(instrument));
}

/** Call back with the instrument when the user goes back or forward. */
export function onInstrumentVisited(visit: (instrument: InstrumentName) => void): void {
  window.addEventListener("popstate", () => visit(openingInstrument()));
}
