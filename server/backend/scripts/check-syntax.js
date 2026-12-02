'use strict';
// Fails fast if any source file has a syntax error or requires a package
// that is not declared in package.json.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { builtinModules } = require('module');

const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const declared = new Set([
  ...Object.keys(pkg.dependencies || {}),
  ...Object.keys(pkg.devDependencies || {}),
]);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : walk(p);
    return p.endsWith('.js') ? [p] : [];
  });
}

let failed = false;
for (const file of walk(path.join(root, 'src'))) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    failed = true;
    console.error(`Syntax error in ${path.relative(root, file)}\n${err.stderr}`);
  }
  const src = fs.readFileSync(file, 'utf8');
  for (const [, spec] of src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    if (spec.startsWith('.') || spec.startsWith('/')) continue;
    const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
    if (builtinModules.includes(name.replace(/^node:/, ''))) continue;
    if (!declared.has(name)) {
      failed = true;
      console.error(`${path.relative(root, file)} requires undeclared package "${name}"`);
    }
  }
}

if (failed) process.exit(1);
console.log('Syntax and dependency check passed.');
