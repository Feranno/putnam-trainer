import { render } from "preact";
import "katex/dist/katex.min.css";
import "./ui/styles.css";
import { App } from "./ui/app.tsx";
import { configure, chooseStore, flushOutbox } from "./ui/model.ts";
import { startRouter } from "./ui/router.ts";

configure({ store: chooseStore(location.search) });
startRouter();
addEventListener("online", () => void flushOutbox());
const root = document.getElementById("app");
if (root) render(<App />, root);
