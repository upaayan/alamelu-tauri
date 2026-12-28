// The made-up model. node model.mjs <port> <folder>. Writes what it was asked to asked.jsonl. No network, no login.
import { createServer } from "node:http"; import { appendFileSync, writeFileSync } from "node:fs"; import { join } from "node:path";
const [port, dir] = process.argv.slice(2); let summaries = 0;
const say = (p) => typeof p === "string" ? p : (p ?? []).map((x) => x.text ?? "").join("");
const server = createServer((q, r) => { let b = ""; q.on("data", (c) => b += c); q.on("end", () => {
  if (q.url.includes("/end")) { r.end("bye"); server.closeAllConnections(); server.close(); setTimeout(() => process.exit(0), 200); return; }
  const m = JSON.parse(b); const last = m.messages.at(-1); const text = say(last.content); const system = say(m.messages.find((x) => x.role === "system" || x.role === "developer")?.content);
  const summary = /summariz/i.test(system) && !m.tools?.length; let content = "", call, used = 1200;
  if (summary) content = `## Goal\nThrowaway thread, summary ${++summaries}. The marker word is PEACOCK-27.`;
  else if (last.role === "tool") content = `The file says: ${/PEACOCK-27/.test(text) ? "PEACOCK-27" : "NOTHING " + text.slice(0, 80)}`;
  else if (/read the marker/i.test(text)) call = { index: 0, id: "call_" + Date.now(), type: "function", function: { name: "read", arguments: JSON.stringify({ path: "marker.txt" }) } };
  else { content = `Answer from ${m.model}. ${"Some words to have something to summarise. ".repeat(12)}`; if (/fill it up/i.test(text)) used = 190000; }
  appendFileSync(join(dir, "asked.jsonl"), JSON.stringify({ model: m.model, kind: summary ? "summary" : last.role === "tool" ? "after tool" : call ? "wants tool" : "answer", tools: m.tools?.length ?? 0, last: summary ? undefined : text.slice(0, 60), knowsSummary: /summary \d\. The marker word/.test(b) }) + "\n");
  const c = (delta, fr) => `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model: m.model, choices: [{ index: 0, delta, finish_reason: fr }] })}\n\n`;
  r.writeHead(200, { "content-type": "text/event-stream" });
  r.end(c(call ? { role: "assistant", tool_calls: [call] } : { role: "assistant", content }, null) + c({}, call ? "tool_calls" : "stop") + `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model: m.model, choices: [], usage: { prompt_tokens: used, completion_tokens: 60, total_tokens: used + 60 } })}\n\ndata: [DONE]\n\n`); }); });
server.listen(Number(port), "127.0.0.1", () => writeFileSync(join(dir, "up"), "up"));
setTimeout(() => process.exit(0), 300000).unref();
