// Guard the integration wiring as well as the behavior tests in the build gate.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const json = (name) => JSON.parse(read(name));

test('model switch passes freshly awaited Pi messages to the estimator', () => {
  assert.match(read('apps/desktop/electron/app-store-composer.ts'), /const activeMessages = await store\.driver\.getSessionContextMessages\?\.\(sessionRef\);\s*const stats = readThreadStats\(store\.sessionDir, sessionRef\.sessionId, activeMessages\)/);
  assert.match(read('apps/desktop/electron/rpc-desktop-driver.ts'), /return this\.rpc\.getSessionContextMessages\(sessionRef\)/);
});

test('Tauri packaging and backend rebuilds schedule the gate', () => {
  const scripts = json('apps/desktop/package.json').scripts;
  assert.match(scripts['build:tauri:backend'], /^pnpm --dir \.\.\/\.\. run verify:upgrade &&/);
  assert.match(scripts['build:tauri:assets'], /pnpm run build:tauri:backend/);
  assert.equal(json('apps/desktop/src-tauri/tauri.conf.json').build.beforeBuildCommand, 'pnpm run build:tauri:assets');
  // Each build needs the check of its own platform and no other: Windows must not wait for a free Mac machine.
  const workflow = read('.github/workflows/native-build.yml').replaceAll('\r', '');
  for (const [job, check, os, platform] of [
    ['macos-apple-silicon', 'compatibility-macos', 'macos-15', 'macos'],
    ['windows-amd64', 'compatibility-windows', 'windows-2022', 'windows'],
  ]) {
    const when = `    if: \${{ github.event_name == 'push' || inputs.platform == 'all' || inputs.platform == '${platform}' }}\n`;
    assert.ok(workflow.includes(`  ${check}:\n${when}    uses: ./.github/workflows/upgrade-compatibility.yml\n    with:\n      os: '["${os}"]'\n`), check);
    assert.ok(workflow.includes(`  ${job}:\n    needs: ${check}\n${when}`), job);
  }
  const check = read('.github/workflows/upgrade-compatibility.yml');
  assert.ok(check.includes(`os: \${{ fromJSON(inputs.os || '["macos-15", "windows-2022"]') }}`));
  assert.ok(check.includes('runs-on: ${{ matrix.os }}'));
});

test('Tauri packages retain the standalone recovery kit', () => {
  const resources = json('apps/desktop/src-tauri/tauri.conf.json').bundle.resources;
  for (const name of ['documents/REBUILD-PROTECTION.md', 'documents/PI-UPGRADE-WINDOWS.md', 'scripts/check-cursor-compaction.py', 'scripts/check-pi-app-extension.py', 'scripts/test-upgrade-protection.py', 'maintenance/pi-cursor-sdk/']) {
    assert.equal(resources[`../../../${name}`], `maintenance-kit/${name}`);
  }
});
