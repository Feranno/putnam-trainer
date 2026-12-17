import { useEffect } from "preact/hooks";
import { currentStage } from "./stages.ts";
import { go, route } from "./router.ts";
import { loadError, model, sendIssue, unsaved, load } from "./model.ts";
import { prefs } from "./prefs.ts";
import { Banner } from "./banner.tsx";
import { Today } from "./screens/today.tsx";
import { ProblemScreen } from "./screens/problem.tsx";
import { JournalScreen } from "./screens/journal.tsx";
import { LessonScreen } from "./screens/lesson.tsx";
import { GraphScreen } from "./screens/graph.tsx";
import { TricksScreen } from "./screens/tricks.tsx";
import { ReviewScreen } from "./screens/review.tsx";
import { QuizScreen } from "./screens/quiz.tsx";
import { SessionScreen } from "./screens/session.tsx";
import { LatexScreen } from "./screens/latex.tsx";
import { ProgressScreen } from "./screens/progress.tsx";
import { StagesScreen } from "./screens/stages.tsx";
import { SettingsScreen } from "./screens/settings.tsx";

const NAV: { to: string; label: string; key: string; group: "practice" | "map" }[] = [
  { to: "today", label: "Today", key: "t", group: "practice" },
  { to: "review", label: "Review", key: "r", group: "practice" },
  { to: "latex", label: "LaTeX", key: "l", group: "practice" },
  { to: "graph", label: "Level map", key: "g", group: "map" },
  { to: "tricks", label: "Book of tricks", key: "b", group: "map" },
  { to: "stages", label: "Stages", key: "e", group: "map" },
  { to: "progress", label: "Progress", key: "p", group: "map" },
  { to: "settings", label: "Settings", key: "s", group: "map" },
];

/** `g` then a screen's letter goes to that screen; typing in a field never triggers it. */
export function useGoKeys(): void {
  useEffect(() => {
    let armed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const on = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (armed) {
        armed = false;
        clearTimeout(timer);
        const hit = NAV.find((n) => n.key === e.key);
        if (hit) go(hit.to);
        return;
      }
      if (e.key === "g") {
        armed = true;
        timer = setTimeout(() => (armed = false), 1200);
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);
}

function Screen() {
  const r = route.value;
  switch (r.name) {
    case "today":
      return <Today />;
    case "problem":
      return <ProblemScreen key={r.id} attemptId={r.id ?? ""} from={r.query.get("from")} packet={r.query.get("packet")} />;
    case "journal":
      return <JournalScreen key={r.id} attemptId={r.id ?? ""} />;
    case "lesson":
      return <LessonScreen key={r.id} techniqueId={r.id ?? ""} />;
    case "graph":
    case "map":
      return <GraphScreen tab={r.name === "map" || r.query.get("tab") === "map" ? "map" : "graph"} selected={r.query.get("node")} cell={r.query.get("cell")} />;
    case "tricks":
      return <TricksScreen />;
    case "review":
      return <ReviewScreen />;
    case "quiz":
      return <QuizScreen key={r.id} packetId={r.id ?? ""} />;
    case "session":
      return <SessionScreen key={r.id} packetId={r.id ?? ""} />;
    case "latex":
      return <LatexScreen key={r.query.get("drill") ?? ""} drillId={r.query.get("drill")} back={r.query.get("back")} />;
    case "progress":
      return <ProgressScreen />;
    case "stages":
      return <StagesScreen />;
    case "settings":
      return <SettingsScreen />;
    default:
      return <Today />;
  }
}

const TITLES: Record<string, string> = {
  today: "Today",
  problem: "Problem",
  journal: "Journal",
  lesson: "Lesson",
  graph: "Level map",
  map: "Level map",
  tricks: "Book of tricks",
  review: "Review",
  quiz: "Quiz",
  session: "Weekly session",
  latex: "LaTeX practice",
  progress: "Progress",
  stages: "Stages",
  settings: "Settings",
};

export function App() {
  useGoKeys();
  useEffect(() => {
    void load();
  }, []);
  const m = model.value;
  const stage = m ? currentStage(m.stages, prefs.value.scene) : undefined;
  const r = route.value;
  const sub = TITLES[r.name] ?? "Today";
  return (
    <div class="app" data-theme={prefs.value.theme} data-stage={stage?.id ?? "bell"}>
      <nav class="rail" aria-label="Screens">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true">
            ⌗
          </span>
          <div>
            <div class="brand-sub">Putnam trainer</div>
            <div class="brand-title">Konoha Field Manual</div>
          </div>
        </div>
        {(["practice", "map"] as const).map((g) => (
          <ul key={g}>
            {NAV.filter((n) => n.group === g).map((n) => (
              <li key={n.to}>
                <a href={`#/${n.to}`} aria-current={r.name === n.to || (n.to === "graph" && r.name === "map") ? "page" : undefined} class="navlink">
                  {n.label}
                  <kbd>g {n.key}</kbd>
                </a>
              </li>
            ))}
          </ul>
        ))}
        <div class="rail-foot">{stage ? <><span class="eyebrow">Current stage</span><div>{stage.name}</div></> : null}</div>
      </nav>
      <main>
        {unsaved.value > 0 ? (
          <div class="bar warn" role="status">
            Not saved yet: {unsaved.value} event{unsaved.value === 1 ? "" : "s"} waiting for the server. They are sent when it answers.
          </div>
        ) : null}
        {sendIssue.value ? <div class="bar warn" role="alert">{sendIssue.value}</div> : null}
        {m && (m.loaded.logIssues.length > 0 || m.loaded.state.issues.length > 0) ? (
          <details class="bar warn">
            <summary>
              {m.loaded.logIssues.length} line{m.loaded.logIssues.length === 1 ? "" : "s"} of your log could not be read and {m.loaded.state.issues.length} event{m.loaded.state.issues.length === 1 ? "" : "s"} did not apply. They are skipped; the file is not changed.
            </summary>
            <ul class="list">
              {m.loaded.logIssues.slice(0, 5).map((i) => <li key={`l${i.line}`}>Line {i.line}: {i.message}</li>)}
              {m.loaded.state.issues.slice(0, 5).map((i, n) => <li key={`s${n}`}>{i.message}</li>)}
            </ul>
          </details>
        ) : null}
        {loadError.value ? (
          <section class="panel">
            <h2>Cannot read progress</h2>
            <p>{loadError.value}</p>
            <p>Nothing is shown, imported or exported until the server answers. Start it with <code>npm run server</code>, and this page will pick it up within a few seconds.</p>
          </section>
        ) : !m ? (
          <p class="muted">Loading…</p>
        ) : (
          <>
            <Banner stage={stage!} title={sub} />
            <Screen />
          </>
        )}
      </main>
    </div>
  );
}
