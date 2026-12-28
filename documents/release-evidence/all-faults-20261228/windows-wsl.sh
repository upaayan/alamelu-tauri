# The same on the laptop, run inside WSL: bash windows-wsl.sh. Opens no window; works while the app is open.
exec </dev/null 2>&1; date; HERE=$(cd "$(dirname "$0")" && pwd)
A=/home/ubuntu/.pi/agent; D=/mnt/c/Users/Asus/AppData/Local/Temp/alpi-gate-20261228; R=/tmp/alpi-gate-20261228; mkdir -p "$D" "$R/agent" "$R/work"
R0=/mnt/c/Users/Asus/AppData/Roaming/com.alamelu.pi.tauri
mark() { cat $A/auth.json $A/settings.json $A/models.json | sha256sum | cut -c1-12; find "$R0/sessions" -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum | cut -c1-12; }
b=$(mark); echo "pi running before: $(ps -eo comm | grep -cx pi)"
cp "$HERE/model.mjs" "$R/model.mjs"
cp "$HERE/gate.mjs" "$D/gate.mjs"
echo "The marker word is PEACOCK-27." > "$R/work/marker.txt"; P=47811
M='{"id":"ID","name":"ID","reasoning":false,"input":["text"],"contextWindow":200000,"maxTokens":1000,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0}}'
echo "{\"providers\":{\"sample\":{\"baseUrl\":\"http://127.0.0.1:$P/v1\",\"api\":\"openai-completions\",\"apiKey\":\"made-up\",\"models\":[${M//ID/sample-a},${M//ID/sample-b}]}}}" > "$R/agent/models.json"
echo "{\"defaultProvider\":\"sample\",\"defaultModel\":\"sample-a\",\"packages\":[\"$A/npm/node_modules/pi-cursor-sdk\"],\"compaction\":{\"keepRecentTokens\":60}}" > "$R/agent/settings.json"
NODE=$(find /home/ubuntu/.local/share/alamelu-pi-runtime/1.9.0 -path '*bin/node' \( -type f -o -type l \) | head -1); echo "model runs on $NODE"
timeout -k 2 280 "$NODE" "$R/model.mjs" $P "$R" & sleep 1; ls "$R/up"
cd "$D"; timeout -k 2 250 "/mnt/c/Program Files/nodejs/node.exe" gate.mjs 'C:\Users\Asus\AppData\Local\Alamelu Pi Tauri\backend' 'C:\Windows\System32\wsl.exe' "$(wslpath -w "$R/agent")" "$(wslpath -w "$R/work")" "$(wslpath -w "$D")"; echo "exit $?"
curl -s "http://127.0.0.1:$P/end"; echo; echo "== what the made-up model was asked"; cat "$R/asked.jsonl"
[ "$b" = "$(mark)" ] && echo "his logins, settings and thread files unchanged" || echo "SOMETHING OF HIS CHANGED"
sleep 2; echo "pi running after: $(ps -eo comm | grep -cx pi)"
T=/home/ubuntu/.local/share/Trash/files/alpi-temp-release-check; mkdir -p "$T"; cd /; mv "$D" "$T"/; mv "$R" "$T"/gate-wsl; ls "$T"
