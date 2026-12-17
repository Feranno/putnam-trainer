import { signal } from "@preact/signals";

// Screen settings stay on this device and never enter the event log.
export interface Prefs {
  theme: "paper" | "night";
  clock: "min" | "hidden";
  problemLayout: "side" | "focus";
  /** The scene the player chose to wear; null follows the furthest unlocked one. */
  scene: string | null;
  quizMinutes: number;
}

const DEFAULTS: Prefs = { theme: "paper", clock: "min", problemLayout: "side", scene: null, quizMinutes: 25 };
const KEY = "putnam.prefs";

function read(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>;
    return {
      theme: v.theme === "night" ? "night" : "paper",
      clock: v.clock === "hidden" ? "hidden" : "min",
      problemLayout: v.problemLayout === "focus" ? "focus" : "side",
      scene: typeof v.scene === "string" ? v.scene : null,
      quizMinutes: typeof v.quizMinutes === "number" && v.quizMinutes >= 5 && v.quizMinutes <= 120 ? v.quizMinutes : DEFAULTS.quizMinutes,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export const prefs = signal<Prefs>(read());

export function setPref<K extends keyof Prefs>(k: K, v: Prefs[K]): void {
  prefs.value = { ...prefs.value, [k]: v };
  localStorage.setItem(KEY, JSON.stringify(prefs.value));
}

export const reloadPrefs = (): void => {
  prefs.value = read();
};
