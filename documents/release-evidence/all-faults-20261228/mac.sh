# Release checks 3 and 4 on the Mac, on the installed app: bash mac.sh. Made-up model, throwaway thread, no login used.
set -u; cd "$(dirname "$0")"; R=$(mktemp -d /private/tmp/alpi-gate-XXXXXX); mkdir "$R/agent" "$R/work"; echo "The marker word is PEACOCK-27." > "$R/work/marker.txt"; P=47811
M='{"id":"ID","name":"ID","reasoning":false,"input":["text"],"contextWindow":200000,"maxTokens":1000,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0}}'
echo "{\"providers\":{\"sample\":{\"baseUrl\":\"http://127.0.0.1:$P/v1\",\"api\":\"openai-completions\",\"apiKey\":\"made-up\",\"models\":[${M//ID/sample-a},${M//ID/sample-b}]}}}" > "$R/agent/models.json"
echo "{\"defaultProvider\":\"sample\",\"defaultModel\":\"sample-a\",\"packages\":[\"$HOME/.pi/agent/npm/node_modules/pi-cursor-sdk\"],\"compaction\":{\"keepRecentTokens\":60}}" > "$R/agent/settings.json"
APP="/Applications/Alamelu Pi Tauri.app/Contents/Resources"; B=$(dirname "$(find "$APP" -name main.cjs | head -1)"); echo "$B"
N=$(node -p process.execPath); node model.mjs $P "$R" & sleep 1
env -u ANTHROPIC_API_KEY -u OPENAI_API_KEY -u CURSOR_API_KEY PI_SKIP_VERSION_CHECK=1 "$N" gate.mjs "$B" /opt/homebrew/bin/pi "$R/agent" "$R/work" "$R"; echo "exit $?"
curl -s "http://127.0.0.1:$P/end"; echo; echo "== what the made-up model was asked"; cat "$R/asked.jsonl"
