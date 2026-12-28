import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";

const read = (name) => fs.readFileSync(new URL(`../../src/${name}`, import.meta.url), "utf8");
const wordings = JSON.parse(read("continue-after-failure.json"));
const code = ts.transpileModule(read("continue-after-failure.ts"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { failureReason, refusedForLogin, mayContinueWith } = await import(`data:text/javascript,${encodeURIComponent(code)}`);

/** Real wordings from Sudhir's threads, without ids and keys. */
const REAL = {
  limit: [
    "429 Usage limit reached for 5 hour. Your limit will reset at 2026-12-01 10:00:00",
    `Codex error: {"type":"error","error":{"type":"usage_limit_reached","message":"The usage limit has been reached","plan_type":"pro"}}`,
    `OpenAI API error (403): 403 "You have run out of credits or need a Grok subscription. Add credits at https://grok.com/"`,
    `{"error":{"message":"You exceeded your current quota, please check your plan and billing details."}}`,
    `400 {"type":"error","error":{"type":"invalid_request_error","message":"You're out of extra usage. Add more at claude.ai/settings/usage and keep going."}}`,
  ],
  login: [
    "No API key for provider: openai-codex",
    "OAuth refresh failed for xai: xAI OAuth token refresh failed (HTTP 400): invalid_grant: Refresh token has been revoked",
    `OAuth refresh failed for openai-codex: OpenAI Codex token refresh failed (401): { "error": { "message": "Your refresh token has already been used to generate a new access token." } }`,
    "OAuth refresh failed for google-ai-ultra: Your Google AI Ultra plan sign-in is no longer valid. Run /login to sign in again.",
    "OAuth refresh failed for anthropic: Anthropic token refresh request failed. url=https://platform.claude.com/v1/oauth/token; details=Error: HTTP request failed. status=400; body=",
    `OpenAI API error (401): {"message":"Incorrect API key provided: ***. You can find your API key at https://platform.openai.com/account/api-keys."}`,
    `xai-i2o API error (500): 500 "Auth context expired."`,
    "Cursor SDK request failed because the Cursor SDK API key may be invalid or unauthorized. Run /login -> Use an API key -> Cursor.",
    `401 {"error":{"type":"authentication_error","message":"The API Key appears to be invalid or may have expired."}}`,
  ],
  capacity: [
    `xai API error (429): 429 "The model is currently at capacity due to high demand. Please try again in a few minutes."`,
    "429 The engine is currently overloaded, please try again later",
    "Service temporarily unavailable. The model did not respond to this request.",
  ],
  none: [
    "OAuth refresh failed for xai: fetch failed",
    "OAuth refresh failed for xai: Login cancelled",
    "Connection error.: getaddrinfo ENOTFOUND api.x.ai",
    "Request timed out.",
    "terminated",
    "429 status code (no body)",
    "403 status code (no body)",
    `403 "Content violates usage guidelines. Failed check: SAFETY_CHECK_TYPE_CYBER"`,
    `xai-i2o API error (403): 403 "I can't help with that request."`,
    "400 request (238155 tokens) exceeds the available context size (32768 tokens), try increasing it",
    "Requested token count exceeds the model's maximum context length of 262144 tokens. You requested a total of 300000 tokens.",
    `404 "The model grok-9 does not exist or your team does not have access to it."`,
    "404 Not found the model kimi-k9 or Permission denied",
    "500 Internal Server Error",
    `Authentication failed for "xai". Credentials may have expired or network is unavailable. Run '/login xai' to re-authenticate.`,
    "xai/grok-9 isn't available. Reconnect xai, or pick another model. Your message was not sent.",
  ],
};

test("tells a used-up limit, a failed login and a model at capacity from everything else", () => {
  for (const [reason, texts] of Object.entries(REAL)) {
    for (const text of texts) assert.equal(failureReason(text, wordings) ?? "none", reason, text);
  }
});

test("only a login that is surely missing lets a refused message go out again", () => {
  assert.equal(refusedForLogin("No API key found for first.\n\nUse /login to log into a provider", wordings), true);
  assert.equal(failureReason("No API key found for first.\n\nUse /login to log into a provider", wordings), "login");
  for (const text of [REAL.none.at(-2), "Cannot submit a prompt while compaction is in progress."]) assert.equal(refusedForLogin(text, wordings), false);
});

test("leaves out the model that failed on its account, and the whole account after a failed login", () => {
  const same = { provider: "xai", modelId: "grok" };
  const other = { provider: "xai", modelId: "grok-fast" };
  const account2 = { provider: "xai2", modelId: "grok" };
  const offered = (reason) => [same, other, account2].map((choice) => mayContinueWith({ reason, ...same }, choice));
  assert.deepEqual(offered("limit"), [false, true, true]);
  assert.deepEqual(offered("capacity"), [false, true, true]);
  assert.deepEqual(offered("login"), [false, false, true]);
});
