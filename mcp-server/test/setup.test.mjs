import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  claudeDesktopConfigPath,
  registerClaudeDesktop,
  SERVER_ENTRY,
} from '../scripts/setup-claude-desktop.mjs';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reelforge-setup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('Claude Desktop config path follows each supported platform', () => {
  const base = { home: '/home/sam', env: {} };
  assert.equal(
    claudeDesktopConfigPath({ ...base, platform: 'darwin' }),
    path.join('/home/sam', 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
  );
  assert.equal(
    claudeDesktopConfigPath({ ...base, platform: 'win32', env: { APPDATA: '/appdata' } }),
    path.join('/appdata', 'Claude', 'claude_desktop_config.json'),
  );
  assert.equal(
    claudeDesktopConfigPath({ ...base, platform: 'linux', env: { XDG_CONFIG_HOME: '/xdg' } }),
    path.join('/xdg', 'Claude', 'claude_desktop_config.json'),
  );
});

test('registerClaudeDesktop creates a config when none exists', (t) => {
  const configFile = path.join(tempDir(t), 'Claude', 'claude_desktop_config.json');
  const result = registerClaudeDesktop({ configFile, nodePath: '/usr/bin/node', entryPath: SERVER_ENTRY });

  assert.equal(result.configFile, configFile);
  assert.equal(result.backupFile, null);
  assert.deepEqual(JSON.parse(fs.readFileSync(configFile, 'utf8')), {
    mcpServers: {
      reelforge: { command: '/usr/bin/node', args: [SERVER_ENTRY] },
    },
  });
});

test('registerClaudeDesktop preserves other settings and servers, and keeps one backup', (t) => {
  const dir = tempDir(t);
  const configFile = path.join(dir, 'claude_desktop_config.json');
  const original = {
    theme: 'dark',
    mcpServers: {
      other: { command: 'other-server', args: ['--flag'] },
      reelforge: { command: 'node', args: ['/old/path/index.js'] },
    },
  };
  const text = `${JSON.stringify(original, null, 2)}\n`;
  fs.writeFileSync(configFile, text);

  const first = registerClaudeDesktop({ configFile, nodePath: '/new/node', entryPath: '/new/index.js' });
  assert.equal(first.backupFile, `${configFile}.bak`);
  assert.equal(fs.readFileSync(`${configFile}.bak`, 'utf8'), text);

  const saved = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  assert.equal(saved.theme, 'dark');
  assert.deepEqual(saved.mcpServers.other, { command: 'other-server', args: ['--flag'] });
  assert.deepEqual(saved.mcpServers.reelforge, { command: '/new/node', args: ['/new/index.js'] });

  const second = registerClaudeDesktop({ configFile, nodePath: '/newer/node', entryPath: '/newer/index.js' });
  assert.equal(second.backupFile, null);
  assert.equal(fs.readFileSync(`${configFile}.bak`, 'utf8'), text);
});

test('registerClaudeDesktop refuses to overwrite an invalid config', (t) => {
  const dir = tempDir(t);
  const configFile = path.join(dir, 'claude_desktop_config.json');
  fs.writeFileSync(configFile, '{ not json');
  assert.throws(() => registerClaudeDesktop({ configFile }), /Cannot parse/);
  assert.equal(fs.readFileSync(configFile, 'utf8'), '{ not json');

  fs.writeFileSync(configFile, '{"mcpServers": []}');
  assert.throws(() => registerClaudeDesktop({ configFile }), /must be a JSON object/);
});
