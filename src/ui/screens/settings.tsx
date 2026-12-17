import { useState } from "preact/hooks";
import { TRACKS, type Track } from "../../rules.ts";
import { importJsonl } from "../../storage/idbStore.ts";
import { Button, TRACK_NAME } from "../common.tsx";
import { act, getStore, load, makeEvent, model } from "../model.ts";
import { ReviewStatus } from "../review.tsx";
import { prefs, setPref } from "../prefs.ts";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function SettingsScreen() {
  const m = model.value;
  const s = m?.loaded.state.settings;
  const [hours, setHours] = useState(String(s?.weeklyHours ?? 7));
  const [day, setDay] = useState(s?.sessionDay ?? 5);
  const [focus, setFocus] = useState<Track[]>(s?.trackFocus ?? []);
  const [starts, setStarts] = useState<Partial<Record<Track, string>>>({});
  const [status, setStatus] = useState("");
  if (!m || !s) return null;
  const state = m.loaded.state;
  const p = prefs.value;
  const save = async (): Promise<void> => {
    const settings: Record<string, unknown> = {};
    const h = Number(hours);
    if (!Number.isFinite(h) || h < 1 || h > 40) return setStatus("Weekly hours must be between 1 and 40.");
    if (h !== s.weeklyHours) settings.weeklyHours = h;
    if (day !== s.sessionDay) settings.sessionDay = day;
    if (focus.join() !== s.trackFocus.join()) settings.trackFocus = focus;
    const sr = Object.fromEntries(Object.entries(starts).flatMap(([t, v]) => (v && Number.isFinite(Number(v)) ? [[t, Number(v)]] : [])));
    if (Object.keys(sr).length > 0) settings.startRatings = { ...s.startRatings, ...sr };
    if (Object.keys(settings).length === 0) return setStatus("Nothing changed.");
    await act([makeEvent("settings.changed", { settings })]);
    setStatus("Saved.");
  };
  const exportLog = (): void => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([m.text], { type: "application/x-ndjson" }));
    a.download = "attempts.jsonl";
    a.click();
  };
  return (
    <div class="grid two">
      <section class="panel">
        <h2>Training</h2>
        <p class="muted">These are saved in your log as <code>settings.changed</code>.</p>
        <label>Weekly hours <input type="number" min={1} max={40} value={hours} onInput={(e) => setHours((e.target as HTMLInputElement).value)} /></label>
        <label>Weekly session day
          <select value={day} onChange={(e) => setDay(Number((e.target as HTMLSelectElement).value))}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
        </label>
        <fieldset>
          <legend>Track focus (none means all)</legend>
          {TRACKS.map((t) => <label key={t} class="choice"><input type="checkbox" checked={focus.includes(t)} onChange={() => setFocus(focus.includes(t) ? focus.filter((x) => x !== t) : [...focus, t])} /> {TRACK_NAME[t]}</label>)}
        </fieldset>
        <fieldset>
          <legend>Starting rating, for tracks with no attempts</legend>
          {TRACKS.filter((t) => state.ratings[t].attempts === 0).map((t) => <label key={t}>{TRACK_NAME[t]} <input type="number" placeholder={String(Math.round(state.ratings[t].rating))} value={starts[t] ?? ""} onInput={(e) => setStarts({ ...starts, [t]: (e.target as HTMLInputElement).value })} /></label>)}
        </fieldset>
        <div class="row"><Button onClick={save}>Save</Button><span role="status">{status}</span></div>
      </section>
      <section class="panel">
        <h2>This screen</h2>
        <p class="muted">Kept on this device only.</p>
        <label>Theme <select value={p.theme} onChange={(e) => setPref("theme", (e.target as HTMLSelectElement).value as "paper" | "night")}><option value="paper">Paper</option><option value="night">Night</option></select></label>
        <label>Clock <select value={p.clock} onChange={(e) => setPref("clock", (e.target as HTMLSelectElement).value as "min" | "hidden")}><option value="min">Minutes</option><option value="hidden">Hidden</option></select></label>
        <label>Problem layout <select value={p.problemLayout} onChange={(e) => setPref("problemLayout", (e.target as HTMLSelectElement).value as "side" | "focus")}><option value="side">Side panel</option><option value="focus">Focus</option></select></label>
        <label>Quiz time (minutes) <input type="number" min={5} max={120} value={p.quizMinutes} onInput={(e) => setPref("quizMinutes", Math.max(5, Math.min(120, Number((e.target as HTMLInputElement).value) || 25)))} /></label>
        <ReviewStatus />
        <h2>Your log</h2>
        <div class="row">
          <Button kind="ghost" onClick={exportLog}>Export JSONL</Button>
          <label class="btn ghost">Import JSONL<input type="file" accept=".jsonl" hidden onChange={async (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return; try { const r = await importJsonl(getStore(), await f.text()); setStatus(`Imported ${r.added} lines, skipped ${r.skipped}.`); await load(); } catch (err) { setStatus(`Import failed: ${(err as Error).message}. Some lines may have been added before the error, so the log is being read again; check it before importing the same file twice.`); await load(); } }} /></label>
        </div>
        <p class="muted">Server: <code>{getStore().kind}</code> store.</p>
      </section>
    </div>
  );
}
