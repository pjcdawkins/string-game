/**
 * Which instrument to open with. `/violin` and `/cello` name one; any other address opens the
 * one last chosen here, or the violin. Choosing one moves on to its address, and the browser's
 * back and forward buttons go through the choices.
 */
import { STRINGS_OF } from "./instrument";
import type { InstrumentName } from "./instrument";

/** localStorage: the instrument last chosen in the menu. */
const CHOSEN_KEY = "stringGame.instrument";

const isInstrument = (name: unknown): name is InstrumentName => Object.keys(STRINGS_OF).includes(name as string);

/** The instrument that a path names, if any. */
export function instrumentAt(path: string): InstrumentName | null {
  const name = path.replace(/^\/|\/$/g, "").toLowerCase();
  return isInstrument(name) ? name : null;
}

function lastChosen(): InstrumentName | null {
  try {
    const name = localStorage.getItem(CHOSEN_KEY);
    return isInstrument(name) ? name : null;
  } catch {
    return null; // storage may be blocked
  }
}

/** The instrument to open with, noted in the history so that going back to `/` finds it again. */
export function openingInstrument(): InstrumentName {
  const instrument = instrumentAt(location.pathname) ?? lastChosen() ?? "violin";
  history.replaceState({ instrument }, "");
  return instrument;
}

/** Remember the user's choice, and show its address. */
export function choseInstrument(instrument: InstrumentName): void {
  try {
    localStorage.setItem(CHOSEN_KEY, instrument);
  } catch {
    // storage may be blocked: it lasts until the page is reloaded
  }
  if (instrumentAt(location.pathname) !== instrument) history.pushState({ instrument }, "", `/${instrument}${location.search}`);
}

/** Call back with the instrument when the user goes back or forward. */
export function onInstrumentVisited(visit: (instrument: InstrumentName) => void): void {
  window.addEventListener("popstate", (e) => {
    const noted: unknown = (e.state as { instrument?: unknown } | null)?.instrument;
    visit(instrumentAt(location.pathname) ?? (isInstrument(noted) ? noted : "violin"));
  });
}
