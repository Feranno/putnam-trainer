import type { Stage } from "./stages.ts";

const BASE = (typeof import.meta !== "undefined" && import.meta.env?.BASE_URL) || "/";

export const SCENE: Record<Stage["id"], { eyebrow: string; tagline: string; alt: string }> = {
  bell: { eyebrow: "Team 7 / the bell test", tagline: "Recall a technique. Then solve.", alt: "A sunlit training ground with three wooden posts and two brass bells on a red cord" },
  chunin: { eyebrow: "Chūnin Exams / written exam hall", tagline: "Recall first, then try a new problem.", alt: "An empty written exam hall in amber window light, with a stack of paper and a pencil" },
  valley: { eyebrow: "Valley of the End", tagline: "The line into Putnam problems.", alt: "Two stone statues facing each other across a waterfall" },
  hokage: { eyebrow: "Hokage Rock", tagline: "Train under the rock you earned.", alt: "A sunset over a village below a cliff carved with four stone faces" },
};

export const sceneUrl = (id: Stage["id"]): string => `${BASE}scenes/${id}.jpg`;

/** The scene header. The picture is decoration: levels, math and labels sit on the page below it, never over the picture. */
export function Banner({ stage, title }: { stage: Stage; title: string }) {
  const s = SCENE[stage.id];
  return (
    <header class="banner">
      <img src={sceneUrl(stage.id)} alt={s.alt} />
      <div class="banner-text">
        <span class="eyebrow">{s.eyebrow}</span>
        <h1>{title}</h1>
        <p>{s.tagline}</p>
      </div>
    </header>
  );
}
