import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const out = path.join(root, "dist");
const repoName = process.env.GITHUB_REPOSITORY?.split("/")[1] || "AI-Agent-studio";
const basePath = process.env.PAGES_BASE_PATH || (process.env.GITHUB_ACTIONS === "true" ? "/" + repoName + "/" : "/");
const assetBase = (basePath.startsWith("/") ? basePath : "/" + basePath).replace(/\/?$/, "/");
const configuredApiBase = String(process.env.STUDIO_API_BASE_URL || "").trim();
let apiBaseUrl = "";
if (configuredApiBase) {
  const parsedApiBase = new URL(configuredApiBase);
  const isLocalHttp = parsedApiBase.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsedApiBase.hostname);
  if ((parsedApiBase.protocol !== "https:" && !isLocalHttp) || parsedApiBase.username || parsedApiBase.password ||
      parsedApiBase.pathname !== "/" || parsedApiBase.search || parsedApiBase.hash) {
    throw new Error("STUDIO_API_BASE_URL must be an HTTPS origin (or localhost for local development), without credentials, path, query, or fragment.");
  }
  apiBaseUrl = parsedApiBase.origin;
}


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
await writeFile(
  path.join(out, "runtime-config.js"),
  "window.AI_STUDIO_CONFIG = Object.freeze({ apiBaseUrl: " + JSON.stringify(apiBaseUrl) + " });\\n",
  "utf8",
);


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
  '<script src="' + assetBase + 'runtime-config.js" defer></script>\n<script src="' + assetBase + 'pages-demo-api.js" defer></script>\n$1',
);
html = html.replace("</head>", '<meta name="ai-studio-mode" content="' + (apiBaseUrl ? "connected-frontend" : "static-demo") + '"></head>');
await writeFile(path.join(out, "index.html"), html, "utf8");
await writeFile(path.join(out, ".nojekyll"), "", "utf8");
console.log("Built static frontend in dist/ (base: " + assetBase + ")");
