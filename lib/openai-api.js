import crypto from "node:crypto";
import {
  isAllowedRequest,
  isExtensionOrigin,
  corsHeaders,
  readLimitedJson,
  checkText,
} from "./ext-translate.js";

const TYPE_BY_STATUS = {
  400: "invalid_request_error",
  403: "permission_error",
  404: "not_found_error",
  405: "invalid_request_error",
  413: "invalid_request_error",
};
export function errorBody(status, message, code = null) {
  return { error: { message, type: TYPE_BY_STATUS[status] || "api_error", code } };
}
export function lastUserMessage(messages) {
  if (!Array.isArray(messages)) return "";
  const m = [...messages].reverse().find((x) => x && x.role === "user");
  if (!m) return "";
  if (typeof m.content === "string") return m.content;
  if (Array.isArray(m.content))
    return m.content
      .filter((p) => p && p.type === "text" && typeof p.text === "string")
      .map((p) => p.text)
      .join("\n");
  return "";
}
export const resolveModel = (model, available, fallback) => (available.includes(model) ? model : fallback);
const newId = () => "chatcmpl-" + crypto.randomBytes(12).toString("hex");
export function completionBody({
  id = newId(),
  created = Math.floor(Date.now() / 1000),
  model,
  content,
  usage,
}) {
  return {
    id,
    object: "chat.completion",
    created,
    model,
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
    ...(usage ? { usage } : {}),
  };
}
export function chunkBody({ id, created, model, delta, finish = null }) {
  return {
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [{ index: 0, delta, finish_reason: finish }],
  };
}

function sendJson(res, code, origin, body, methods) {
  res.writeHead(code, { "content-type": "application/json", ...corsHeaders(origin, methods) });
  res.end(body === undefined ? "" : JSON.stringify(body));
}

const fail = (res, origin, e) =>
  sendJson(res, e.status || 500, origin, errorBody(e.status || 500, String(e.message || e), e.code || null));

export const modelList = (ids) => ({
  object: "list",
  data: ids.map((id) => ({ id, object: "model", owned_by: "local" })),
});

function startStream(res, origin) {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    ...corsHeaders(origin),
  });
  return (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
}

async function streamCompletion(res, origin, parts, model) {
  const head = { id: newId(), created: Math.floor(Date.now() / 1000), model };
  let first;
  try {
    first = await parts[0];
  } catch (e) {
    return fail(res, origin, e);
  }
  const write = startStream(res, origin);
  write(chunkBody({ ...head, delta: { role: "assistant", content: "" } }));
  write(chunkBody({ ...head, delta: { content: first.text } }));
  for (const p of parts.slice(1)) {
    try {
      write(chunkBody({ ...head, delta: { content: (await p).text } }));
    } catch (e) {
      write(errorBody(e.status || 500, e.message, e.code || null));
      return res.end("data: [DONE]\n\n");
    }
  }
  write(chunkBody({ ...head, delta: {}, finish: "stop" }));
  res.end("data: [DONE]\n\n");
}

export function translateOptions(body, model) {
  return {
    text: checkText(lastUserMessage(body.messages)),
    model,
    sourceLang: typeof body.source_lang === "string" ? body.source_lang : undefined,
    temperature: body.temperature,
  };
}

async function warm(ctx, res, origin, model) {
  await ctx.engine.warm(model).catch((e) => {
    throw Object.assign(e, { status: 502, code: "model_unavailable" });
  });
  sendJson(res, 200, origin, { ready: true, model });
}

async function chatCompletions(ctx, req, res, origin) {
  const body = await readLimitedJson(req);
  const model = resolveModel(body.model, ctx.availableModels(), ctx.defaultModel());
  if (body.warm) return warm(ctx, res, origin, model);
  const opts = translateOptions(body, model);
  const t0 = Date.now();
  const took = () => `${opts.text.length} 字 ${Date.now() - t0} ms（${model}）`;
  if (body.stream === true) {
    await streamCompletion(res, origin, await ctx.engine.translateParts(opts), model);
    return ctx.log(`[ext] /v1 串流翻譯 ${took()}`);
  }
  const out = await ctx.engine.translate(opts);
  ctx.log(`[ext] /v1 翻譯 ${took()}`);
  sendJson(res, 200, origin, completionBody({ model, content: out.text, usage: out.usage }));
}

async function run(ctx, req, res, origin, path) {
  if (path === "/v1/models") {
    if (req.method !== "GET") return sendJson(res, 405, origin, errorBody(405, "GET only"));
    return sendJson(res, 200, origin, modelList(ctx.availableModels()), "GET");
  }
  if (path === "/v1/chat/completions") {
    if (req.method !== "POST") return sendJson(res, 405, origin, errorBody(405, "POST only"));
    return chatCompletions(ctx, req, res, origin);
  }
  sendJson(res, 404, origin, errorBody(404, `unknown endpoint ${path}`, "unknown_url"));
}

function handle(ctx, req, res) {
  const path = req.url.split("?")[0];
  if (!path.startsWith("/v1/")) return false;
  const origin = req.headers.origin;
  if (!isAllowedRequest(req.headers)) {
    ctx.log(`[ext] /v1 拒絕來源 ${origin}`);
    sendJson(res, 403, null, errorBody(403, "forbidden origin", "forbidden_origin"));
    return true;
  }
  if (req.method === "OPTIONS") {
    sendJson(res, isExtensionOrigin(origin) ? 204 : 403, origin, undefined, "GET, POST");
    return true;
  }
  run(ctx, req, res, origin, path).catch((e) => {
    if (e.status !== 400 && e.status !== 413) ctx.log(`[ext] /v1 失敗：${e.message}`);
    if (!res.headersSent) fail(res, origin, e);
    else res.end();
  });
  return true;
}

export function createOpenAiApi({
  engine,
  availableModels,
  defaultModel,
  log = (...a) => console.log(...a),
}) {
  const ctx = { engine, availableModels, defaultModel, log };
  return { handle: (req, res) => handle(ctx, req, res) };
}
