import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const source = new URL('../../scripts/build-analytics-config.ts', import.meta.url);
const tsx = import.meta.resolve('tsx');

const cases = [
  { name: '本番で有効なIDを使用', required: true, id: ' G-QATEST123 ', expected: 'G-QATEST123' },
  { name: '本番で明示的に無効化', required: true, id: 'G-QATEST123', disabled: 'true', expected: '' },
  { name: '本番で無効化フラグがfalse', required: true, id: 'G-QATEST123', disabled: 'false', expected: 'G-QATEST123' },
  { name: '本番でIDが未設定', required: true, error: 'GA_MEASUREMENT_ID' },
  { name: '本番でIDが空白のみ', required: true, id: '  ', error: 'GA_MEASUREMENT_ID' },
  { name: '本番でプレースホルダーを拒否', required: true, id: 'G-XXXXXXXXXX', error: 'プレースホルダー' },
  { name: '本番で形式不正のIDを拒否', required: true, id: 'UA-INVALID', error: 'GA4の測定ID形式' },
  { name: '本番で無効化フラグの誤入力を拒否', required: true, id: 'G-QATEST123', disabled: 'ture', error: 'GA_ANALYTICS_DISABLED' },
  { name: 'ローカルではID未設定で動作する', required: false, expected: '' },
];

for (const { name, required, id, disabled, expected, error } of cases) {
  test(name, () => {
    const dir = mkdtempSync(join(tmpdir(), 'analytics-config-'));
    try {
      const scriptsDir = join(dir, 'scripts');
      mkdirSync(scriptsDir);
      const script = join(scriptsDir, 'build-analytics-config.mts');
      copyFileSync(source, script);
      const output = join(dir, 'public/js/analytics-config.js');
      const env = { ...process.env, GA_MEASUREMENT_ID: id ?? '', GA_ANALYTICS_DISABLED: disabled ?? '' };
      const args = required ? ['--require-measurement-id'] : [];
      const result = spawnSync(process.execPath, ['--import', tsx, script, ...args], {
        cwd: dir, env, encoding: 'utf8',
      });

      if (error) {
        assert.equal(result.status, 1, result.stderr);
        assert.ok(result.stderr.includes(error), result.stderr);
        assert.equal(existsSync(output), false);
      } else {
        assert.equal(result.status, 0, result.stderr);
        assert.ok(readFileSync(output, 'utf8').includes(`window.__GA_ID__ = ${JSON.stringify(expected)};`));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
