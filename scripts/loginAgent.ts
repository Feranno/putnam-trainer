// The login item for the trainer's server: a per-user macOS launch agent that starts it at login and keeps it running.
// Nothing here runs by itself; `npm run login-agent -- install` is the only step that writes to ~/Library/LaunchAgents.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const LABEL = "com.putnam-trainer.server";

export interface AgentOptions {
  node: string;
  serverScript: string;
  workDir: string;
  dataDir: string;
  logDir: string;
  port: number;
}

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The launch agent's property list. RunAtLoad starts it at login; KeepAlive restarts it if it exits. */
export function agentPlist(o: AgentOptions): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${esc(o.node)}</string>
    <string>${esc(o.serverScript)}</string>
  </array>
  <key>WorkingDirectory</key><string>${esc(o.workDir)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PORT</key><string>${o.port}</string>
    <key>PUTNAM_DATA_DIR</key><string>${esc(o.dataDir)}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${esc(join(o.logDir, "server.log"))}</string>
  <key>StandardErrorPath</key><string>${esc(join(o.logDir, "server.log"))}</string>
</dict>
</plist>
`;
}

export function defaults(env: NodeJS.ProcessEnv = process.env): AgentOptions & { plistPath: string } {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const home = homedir();
  return {
    node: process.execPath,
    serverScript: join(root, "server", "server.ts"),
    workDir: root,
    dataDir: env.PUTNAM_DATA_DIR ?? join(home, "Documents", "Putnam Trainer"),
    logDir: join(home, "Library", "Logs", "Putnam Trainer"),
    port: Number(env.PORT ?? 5179),
    plistPath: join(home, "Library", "LaunchAgents", `${LABEL}.plist`),
  };
}

const launchctl = (...args: string[]): { ok: boolean; out: string } => {
  const r = spawnSync("launchctl", args, { encoding: "utf8" });
  return { ok: r.status === 0, out: `${r.stdout}${r.stderr}`.trim() };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2] ?? "print";
  const o = defaults();
  const domain = `gui/${process.getuid?.() ?? 501}`;
  if (cmd === "print") {
    process.stdout.write(agentPlist(o));
  } else if (cmd === "check") {
    // Validates the generated list with the system's own linter and checks the files it points at; installs nothing.
    const tmp = join(mkdtempSync(join(tmpdir(), "putnam-agent-")), "check.plist");
    writeFileSync(tmp, agentPlist(o));
    const lint = spawnSync("plutil", ["-lint", tmp], { encoding: "utf8" });
    unlinkSync(tmp);
    const built = existsSync(join(o.workDir, "dist", "index.html"));
    console.log(`${lint.stdout.trim()}${lint.stderr.trim()}\nserver script: ${existsSync(o.serverScript) ? "found" : "MISSING"}\nbuilt app (dist): ${built ? "found" : "missing, run npm run build before install"}`);
    process.exit(lint.status === 0 && existsSync(o.serverScript) && built ? 0 : 1);
  } else if (cmd === "install") {
    if (!existsSync(join(o.workDir, "dist", "index.html"))) {
      console.error("The built app is missing. Run `npm run build` first.");
      process.exit(1);
    }
    mkdirSync(o.dataDir, { recursive: true });
    mkdirSync(o.logDir, { recursive: true });
    mkdirSync(dirname(o.plistPath), { recursive: true });
    writeFileSync(o.plistPath, agentPlist(o));
    launchctl("bootout", `${domain}/${LABEL}`);
    const r = launchctl("bootstrap", domain, o.plistPath);
    console.log(r.ok ? `Installed. The trainer opens at http://127.0.0.1:${o.port}/ and starts at every login.` : `launchctl failed: ${r.out}`);
    process.exit(r.ok ? 0 : 1);
  } else if (cmd === "uninstall") {
    launchctl("bootout", `${domain}/${LABEL}`);
    if (existsSync(o.plistPath)) unlinkSync(o.plistPath);
    console.log("Removed. Your log and backups were not touched.");
  } else if (cmd === "status") {
    const r = launchctl("print", `${domain}/${LABEL}`);
    console.log(r.ok ? r.out.split("\n").slice(0, 12).join("\n") : "Not installed.");
  } else {
    console.error("Usage: npm run login-agent -- print | check | install | uninstall | status");
    process.exit(2);
  }
}
