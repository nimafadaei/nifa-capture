// Checks the extension before a release, with no dependencies.
// Usage: node tools/validate.js [expected-version]
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const errors = [];
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, name), 'utf8'));
const mustExist = (file, from) => { if (!fs.existsSync(file)) errors.push(`${from}: missing file ${rel(file)}`); };

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

// manifest
const manifest = readJson('manifest.json');
const expected = process.argv[2]?.replace(/^v/, '');
if (manifest.manifest_version !== 3) errors.push('manifest.json: manifest_version must be 3');
if (!/^\d+(\.\d+){0,3}$/.test(manifest.version)) errors.push(`manifest.json: invalid version "${manifest.version}"`);
if (manifest.version !== readJson('package.json').version) errors.push('manifest.json and package.json have different versions');
if (expected && expected !== manifest.version) errors.push(`manifest.json: version is ${manifest.version}, expected ${expected}`);
if (manifest.description.length > 132) errors.push('manifest.json: description is longer than 132 characters');
if (Object.values(manifest.commands || {}).filter((c) => c.suggested_key).length > 4) errors.push('manifest.json: Chrome allows at most 4 suggested shortcuts');

const listed = [
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
  manifest.action?.default_popup,
  manifest.background?.service_worker,
  manifest.options_page,
  ...(manifest.web_accessible_resources || []).flatMap((r) => r.resources)
].filter(Boolean);
for (const f of listed) mustExist(path.join(ROOT, f), 'manifest.json');

// source files
const files = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'tools'))];
const scripts = files.filter((f) => f.endsWith('.js'));
for (const file of scripts) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (r.status !== 0) errors.push(`${rel(file)}: ${r.stderr.trim()}`);
  for (const [, target] of fs.readFileSync(file, 'utf8').matchAll(/^import\s[^;]*?from\s+['"](\.[^'"]+)['"]/gm)) {
    mustExist(path.resolve(path.dirname(file), target), rel(file));
  }
}
for (const file of files.filter((f) => f.endsWith('.html'))) {
  for (const [, target] of fs.readFileSync(file, 'utf8').matchAll(/\s(?:src|href)="([^"]+)"/g)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) {
      if (/^https?:/i.test(target)) errors.push(`${rel(file)}: remote resource ${target}`);
      continue;
    }
    const clean = target.split(/[?#]/)[0];
    if (clean) mustExist(path.resolve(path.dirname(file), clean), rel(file));
  }
}

if (errors.length) {
  console.error(errors.map((e) => `✗ ${e}`).join('\n'));
  process.exit(1);
}
console.log(`✓ ${manifest.short_name} ${manifest.version}: manifest, ${listed.length} listed files and ${scripts.length} scripts are valid`);
