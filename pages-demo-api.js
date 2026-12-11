(() => {
  "use strict";
  if (window.__AI_STUDIO_STATIC_DEMO__) return;
  window.__AI_STUDIO_STATIC_DEMO__ = true;
  const nativeFetch = window.fetch.bind(window);
  const PREFIX = "ai-studio-pages-demo:";
  const memory = new Map();
  const read = (key, fallback) => {
    try { const raw = localStorage.getItem(PREFIX + key); return raw ? JSON.parse(raw) : fallback; }
    catch { return memory.has(key) ? memory.get(key) : fallback; }
  };
  const write = (key, value) => {
    memory.set(key, value);
    try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch {}
  };
  const response = (data, status = 200) => new Response(JSON.stringify(data), {
    status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
  const parseBody = async init => { try { return JSON.parse(init?.body || "{}"); } catch { return {}; } };
  const makeId = prefix => prefix + "-" + (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const list = key => read(key, []);
  const fail = message => response({ error: message, demoMode: true }, 501);

  window.fetch = async (input, init = {}) => {
    let url;
    try { url = new URL(typeof input === "string" ? input : input.url, location.href); }
    catch { return nativeFetch(input, init); }
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return nativeFetch(input, init);
    const method = String(init.method || (typeof input !== "string" && input.method) || "GET").toUpperCase();
    const pathname = decodeURIComponent(url.pathname);
    const body = method === "GET" || method === "HEAD" ? {} : await parseBody(init);

    if (pathname === "/api/health" && method === "GET") return response({
      ok: true, status: "static-demo", demoMode: true, databaseConfigured: false,
      openaiConfigured: false, providerConfigured: false, mcpConfigured: false,
      slackConfigured: false, knowledgeConfigured: false
    });

    if (pathname === "/api/agents") {
      const agents = list("agents");
      if (method === "GET") return response({ agents });
      if (method === "POST") {
        const agent = { ...body, id: makeId("demo-agent"), status: body.status || "Draft", createdAt: new Date().toISOString(), demoMode: true };
        write("agents", agents.concat(agent));
        return response({ agent }, 201);
      }
    }
    const agentMatch = pathname.match(/^\/api\/agents\/([^/]+)$/);
    if (agentMatch) {
      const agents = list("agents"), index = agents.findIndex(item => String(item.id) === agentMatch[1]);
      if (method === "GET") return index < 0 ? response({ error: "Agent not found" }, 404) : response({ agent: agents[index] });
      if (method === "PATCH" || method === "PUT") {
        if (index < 0) return response({ error: "Agent not found" }, 404);
        agents[index] = { ...agents[index], ...body, id: agents[index].id, updatedAt: new Date().toISOString() };
        write("agents", agents); return response({ agent: agents[index] });
      }
      if (method === "DELETE") { write("agents", agents.filter(item => String(item.id) !== agentMatch[1])); return response({ ok: true }); }
    }

    if (pathname === "/api/workflows") {
      const workflows = list("workflows");
      if (method === "GET") return response({ workflows });
      if (method === "POST") {
        const workflow = { ...body, id: makeId("demo-workflow"), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        write("workflows", workflows.concat(workflow)); return response({ workflow }, 201);
      }
    }
    const workflowMatch = pathname.match(/^\/api\/workflows\/([^/]+)$/);
    if (workflowMatch) {
      const workflows = list("workflows"), index = workflows.findIndex(item => String(item.id) === workflowMatch[1]);
      if (method === "GET") return index < 0 ? response({ error: "Workflow not found" }, 404) : response({ workflow: workflows[index] });
      if (method === "PUT" || method === "PATCH") {
        if (index < 0) return response({ error: "Workflow not found" }, 404);
        workflows[index] = { ...workflows[index], ...body, id: workflows[index].id, updatedAt: new Date().toISOString() };
        write("workflows", workflows); return response({ workflow: workflows[index] });
      }
      if (method === "DELETE") { write("workflows", workflows.filter(item => String(item.id) !== workflowMatch[1])); return response({ ok: true }); }
    }
    if (pathname === "/api/workflows/run" && method === "POST") {
      const nodes = Array.isArray(body.nodes) ? body.nodes : [];
      return response({
        id: makeId("demo-run"), demoMode: true, status: "completed",
        stepRecords: nodes.map((node, index) => ({
          nodeId: String(node.id ?? index), status: "completed",
          output: { preview: true, note: "Simulated in static frontend mode." }, durationMs: 1
        })),
        message: "Preview only — no AI model or external tool was executed."
      });
    }
    if (pathname === "/api/chat" && method === "POST") return response({
      reply: "This is the AI Agent Studio frontend preview. GitHub Pages demo mode does not call an AI model or perform external actions. The backend will be connected after the frontend is finalized.",
      toolActivity: [], sources: [], demoMode: true
    });

    if (pathname === "/api/knowledge" && method === "GET") return response({ documents: list("knowledge") });
    if (pathname === "/api/knowledge" && method === "POST") {
      const documents = list("knowledge");
      const document = {
        id: makeId("demo-document"), name: String(body.name || "Uploaded document"),
        mimeType: String(body.mimeType || "application/octet-stream"),
        size: Number(body.size || (body.contentBase64 || "").length * 0.75),
        createdAt: new Date().toISOString(), chunkCount: 0, demoMode: true,
        note: "File content is not uploaded or indexed in static preview."
      };
      write("knowledge", documents.concat(document));
      return response({ document, embeddingMode: "demo-only" }, 201);
    }
    const knowledgeMatch = pathname.match(/^\/api\/knowledge\/([^/]+)$/);
    if (knowledgeMatch && method === "DELETE") {
      write("knowledge", list("knowledge").filter(item => String(item.id) !== knowledgeMatch[1]));
      return response({ ok: true });
    }
    if (pathname === "/api/mcp/servers" && method === "GET") return response({ servers: [] });
    if (pathname.startsWith("/api/mcp/servers/") && method === "DELETE") return fail("MCP connections require the backend and are not available in static preview.");
    if (pathname === "/api/mcp/servers" && method === "POST") return fail("MCP connections require the backend and are not available in static preview.");
    if (pathname.startsWith("/api/auth/")) return response({ error: "Authentication is not enabled in the static frontend preview." }, 501);
    return fail("This API feature will be connected after the frontend is finalized.");
  };

  const showDemoNotice = () => {
    if (document.getElementById("staticDemoNotice")) return;
    const notice = document.createElement("div");
    notice.id = "staticDemoNotice";
    notice.setAttribute("role", "status");
    notice.textContent = "STATIC FRONTEND PREVIEW · Changes stay in this browser · Backend and live AI are not connected";
    notice.style.cssText = "position:sticky;top:0;z-index:100001;padding:8px 14px;text-align:center;background:#fff4d6;color:#694b00;border-bottom:1px solid #f0d58a;font:600 11px/1.4 system-ui,sans-serif;letter-spacing:.02em";
    document.body.prepend(notice);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", showDemoNotice, { once: true });
  else showDemoNotice();
})();