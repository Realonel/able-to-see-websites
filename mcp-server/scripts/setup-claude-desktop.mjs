#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ENTRY = path.resolve(here, '..', 'src', 'index.js');

export function claudeDesktopConfigPath({
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
} = {}) {
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  }
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, 'Claude', 'claude_desktop_config.json');
  }
  const configHome = env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(configHome, 'Claude', 'claude_desktop_config.json');
}

function readConfig(configFile) {
  if (!fs.existsSync(configFile)) return {};
  const text = fs.readFileSync(configFile, 'utf8');
  if (!text.trim()) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`Cannot parse ${configFile}: ${err.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${configFile} must contain a JSON object.`);
  }
  const servers = parsed.mcpServers;
  if (servers !== undefined && (!servers || typeof servers !== 'object' || Array.isArray(servers))) {
    throw new Error(`"mcpServers" in ${configFile} must be a JSON object.`);
  }
  return parsed;
}

export function registerClaudeDesktop({
  configFile = claudeDesktopConfigPath(),
  nodePath = process.execPath,
  entryPath = SERVER_ENTRY,
} = {}) {
  const current = readConfig(configFile);
  const existed = fs.existsSync(configFile);
  const backupFile = `${configFile}.bak`;
  let backupCreated = false;

  if (existed && !fs.existsSync(backupFile)) {
    fs.mkdirSync(path.dirname(backupFile), { recursive: true });
    fs.copyFileSync(configFile, backupFile);
    backupCreated = true;
  }

  const next = {
    ...current,
    mcpServers: {
      ...(current.mcpServers || {}),
      reelforge: {
        command: nodePath,
        args: [entryPath],
      },
    },
  };

  fs.mkdirSync(path.dirname(configFile), { recursive: true });
  fs.writeFileSync(configFile, `${JSON.stringify(next, null, 2)}\n`);
  return { configFile, backupFile: backupCreated ? backupFile : null };
}

function main() {
  if (!fs.existsSync(SERVER_ENTRY)) {
    throw new Error(`Server entry not found at ${SERVER_ENTRY}.`);
  }
  const { configFile, backupFile } = registerClaudeDesktop();
  console.log('ReelForge is registered for Claude Desktop.');
  console.log(`Config: ${configFile}`);
  console.log(`Server: ${process.execPath} ${SERVER_ENTRY}`);
  if (backupFile) console.log(`Backup of your previous config: ${backupFile}`);
  console.log('Claude Desktop starts ReelForge locally over stdio; there is no port to open.');
  console.log('Quit Claude Desktop completely, reopen it, then ask: "List my ReelForge skills."');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`ReelForge setup failed: ${err.message}`);
    process.exit(1);
  }
}
