import { render } from "preact";
import "katex/dist/katex.min.css";
import "./ui/styles.css";
import { App } from "./ui/app.tsx";
import { configure, chooseStore, retry } from "./ui/model.ts";
import { startRouter } from "./ui/router.ts";

configure({ store: chooseStore(location.search) });
startRouter();
// Restarting the loopback server fires no online event, so poll while anything is pending or unread.
setInterval(() => void retry(), 5000);
addEventListener("online", () => void retry());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void retry();
});
const root = document.getElementById("app");
if (root) render(<App />, root);
