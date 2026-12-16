import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const out = path.join(root, "dist");
const repoName = process.env.GITHUB_REPOSITORY?.split("/")[1] || "AI-Agent-studio";
const basePath = process.env.PAGES_BASE_PATH || (process.env.GITHUB_ACTIONS === "true" ? "/" + repoName + "/" : "/");
const assetBase = (basePath.startsWith("/") ? basePath : "/" + basePath).replace(/\/?$/, "/");

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const files = [
  "index.html", "app-main.js", "workflow-library.js", "workflow-editor-polish.css", "studio-page-consistency.css",
  "workflow-connector-delegation.js", "agent-store-workflow-hotfix.js",
  "agent-workflow-list-actions.js", "agent-workflow-reliability-hotfix.js",
  "oracle-workflow-actions.js", "oracle-fusion-agent-store.js", "pages-demo-api.js",
];
for (const file of files) await cp(path.join(root, file), path.join(out, file));
await cp(path.join(root, "public"), path.join(out, "public"), { recursive: true });

const appMainPath = path.join(out, "app-main.js");
let appMain = await readFile(appMainPath, "utf8");
appMain = appMain.replaceAll("\'/oracle-fusion-agent-store.js", "\'" + assetBase + "oracle-fusion-agent-store.js");
appMain = appMain.replaceAll("\"/oracle-fusion-agent-store.js", "\"" + assetBase + "oracle-fusion-agent-store.js");
await writeFile(appMainPath, appMain, "utf8");

let html = await readFile(path.join(out, "index.html"), "utf8");
html = html.replace(/<script\b(?=[^>]*\bsrc=["']\/workspace-auth-ui\.js[^"']*["'])[^>]*>\s*<\/script>/gi, "");
html = html.replace(/\b(src|href)=(["'])\/(?!\/)/g, (_match, attr, quote) => attr + "=" + quote + assetBase);
html = html.replace(/url\((["']?)\/(?!\/)/g, (_match, quote) => "url(" + quote + assetBase);
html = html.replace("<head>", '<head>\n<base href="' + assetBase + '">\n<meta name="robots" content="noindex,nofollow">');
html = html.replace(
  /(<script\b[^>]*\bsrc=["'][^"']*app-main\.js[^"']*["'][^>]*>\s*<\/script>)/i,
  '<script src="' + assetBase + 'pages-demo-api.js" defer></script>\n$1',
);
html = html.replace("</head>", '<meta name="ai-studio-mode" content="static-demo"></head>');
await writeFile(path.join(out, "index.html"), html, "utf8");
await writeFile(path.join(out, ".nojekyll"), "", "utf8");
console.log("Built static frontend in dist/ (base: " + assetBase + ")");
