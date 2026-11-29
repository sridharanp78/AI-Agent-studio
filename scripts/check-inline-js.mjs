import { readFile } from "node:fs/promises";
import vm from "node:vm";

const files = ["index.html", "n8n-workflow-editor.html"];
let checked = 0;
for (const file of files) {
  const html = await readFile(new URL("../" + file, import.meta.url), "utf8");
  const tags = html.matchAll(/<script\\b([^>]*)>([\\s\\S]*?)<\\/script>/gi);
  let index = 0;
  for (const match of tags) {
    index += 1;
    if (/\\bsrc\\s*=/.test(match[1])) continue;
    const source = match[2].trim();
    if (!source) continue;
    new vm.Script(source, { filename: file + ":inline-script-" + index });
    checked += 1;
  }
}
console.log("Checked " + checked + " inline JavaScript blocks.");
