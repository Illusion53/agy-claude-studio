import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import cdp from '../../src/cdp.js';
import { STUDIO_SCRIPT_PARTS, STUDIO_STYLE_PARTS } from '../../sidecars/studio/server/html-bundle.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('repository root contains only project files and recognized local outputs', () => {
  const directories = new Set([
    '.github', 'assets', 'installer', 'locales', 'plugin', 'scripts', 'sidecars', 'skills', 'src', 'test',
    '.local-assets', '.mcp-hosts', 'dist', 'node_modules', 'releases',
  ]);
  const files = new Set([
    '.editorconfig', '.gitattributes', '.gitignore', 'AGENTS.md', 'CHANGELOG.md', 'CONTRIBUTING.md',
    'LICENSE', 'README.md', 'README.zh-CN.md', 'SECURITY.md', 'config.example.json', 'hooks.json',
    'i18n-compat.json', 'install.sh', 'mcp_config.json', 'package.json', 'plugin.json',
    '.DS_Store', '.watch.lock.json', '.watch.pid', 'Thumbs.db', 'config.json', 'installer.exe',
    'notify-state.json', 'notify.json', 'watch.log',
  ]);
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.name === '.git') continue; // File in a worktree, directory in a checkout.
    const release = /^Claude-Studio-v[\w.-]+\.(?:exe|zip)$/i.test(entry.name);
    const allowed = entry.isDirectory() ? directories.has(entry.name) : files.has(entry.name) || release;
    assert.ok(allowed, 'Unexpected repository root entry: ' + entry.name);
  }
});

test('top-level tests use domain names and keep support files in helpers or gates', () => {
  for (const entry of fs.readdirSync(path.join(root, 'test'), { withFileTypes: true })) {
    if (entry.isDirectory()) {
      assert.ok(['helpers', 'gates'].includes(entry.name), 'Unexpected test directory: ' + entry.name);
    } else {
      assert.match(entry.name, /\.test\.mjs$/);
      assert.doesNotMatch(entry.name, /^(?:v|issue)\d+-/i);
    }
  }
});

test('package, plugin, runtime and both installer fallbacks agree on the version', () => {
  const version = JSON.parse(read('package.json')).version;
  assert.ok(typeof version === 'string' && version.length > 0);
  assert.equal(JSON.parse(read('plugin.json')).version, version, 'plugin.json');
  assert.equal(cdp.PLUGIN_VERSION, version, 'src/cdp.js');
  const client = read('installer/common/CdpClient.cs');
  const setup = read('installer/setup/Program.cs');
  assert.equal(client.match(/m\.Version\s*=\s*GetString\(\s*raw\s*,\s*"version"\s*,\s*"([^"]+)"\s*\)/)?.[1], version, 'CdpClient.cs');
  assert.equal(setup.match(/const\s+string\s+FallbackVersion\s*=\s*"([^"]+)"/)?.[1], version, 'Program.cs');
});

test('relative README links and images resolve inside the repository', () => {
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const markdown = read(file).replace(/^\s*```[^\n]*\n[\s\S]*?^\s*```\s*$/gm, '');
    const destinations = [
      ...markdown.matchAll(/\]\(\s*(?:<([^>\n]+)>|((?:[^\s()\\]|\\.|(?:\([^\s()]*\)))+))/g),
      ...markdown.matchAll(/^\s{0,3}\[[^\]]+\]:\s*(?:<([^>\n]+)>|(\S+))/gm),
      ...markdown.matchAll(/<(?:a|img)\b[^>]*?\b(?:href|src)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi),
    ];
    for (const [, quoted, plain] of destinations) {
      const target = quoted ?? plain;
      if (/^(?:[a-z][\w+.-]*:|\/\/|#|\?)/i.test(target)) continue;
      const pathname = decodeURIComponent(target.split(/[?#]/, 1)[0]).replace(/\\([()])/g, '$1');
      const absolute = path.resolve(root, pathname);
      const relative = path.relative(root, absolute);
      assert.ok(relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), file + ' links outside repository: ' + target);
      assert.ok(fs.existsSync(absolute), file + ' has a broken link: ' + target);
    }
  }
});

test('zero-build bundle manifests contain distinct files and CSS avoids broad selectors', () => {
  const seen = new Set();
  for (const [base, parts] of [
    ['src', cdp.RUNTIME_PARTS], ['src', cdp.STYLE_PARTS],
    ['sidecars/studio', STUDIO_SCRIPT_PARTS], ['sidecars/studio', STUDIO_STYLE_PARTS],
  ]) {
    assert.ok(parts.length > 0);
    for (const part of parts) {
      const file = path.join(root, base, part);
      assert.ok(fs.statSync(file).isFile(), file);
      assert.ok(!seen.has(file), 'Duplicate bundle entry: ' + file);
      seen.add(file);
    }
  }
  const css = cdp.readCss().replace(/\/\*[\s\S]*?\*\//g, '');
  // A scoped .card:not(:has(...)) is valid. A bare type, universal or implicit
  // universal selector starts a fresh match across the entire document.
  const broadHas = /(?:^|[\s{},>+~])(?:\*|[a-z][\w-]*|:root)?:has\(/im;
  assert.equal(css.match(broadHas)?.[0], undefined, 'Document-wide :has() selector');
  assert.doesNotMatch(css, /:has\(\s*\[\s*role\s*[*^$~|]?=/i);
  assert.doesNotMatch(css, /(?:^|[\s{},>+~])\*\s*(?:,[^{]*)?\{[^{}]*\bscrollbar-width\s*:/im);
});
