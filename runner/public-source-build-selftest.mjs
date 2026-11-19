#!/usr/bin/env node
import assert from 'node:assert/strict';
import path from 'node:path';
import { computePublicSourceBuild, PUBLIC_SOURCE_BUILD_SCOPE } from './public-source-build.mjs';
let checks = 0;
const check = work => { work(); checks++; };
const root = path.resolve('/fixture', 'project');
const contents = new Map([
  ['runner/b.mjs', 'module-b'], ['runner/a.mjs', 'module-a'],
  ['runner/panel/panel.mjs', 'panel'], ['runner/panel/jz1.html', '<html>L1</html>'],
  ['runner/panel/l4.html', '<html>L4</html>'], ['runner/panel/platforms.js', 'platforms'],
]);
const opened = [];
const io = {
  readdirSync(folder) {
    const runner = folder === path.join(root, 'runner');
    const publicNames = runner ? ['b.mjs', 'a.mjs'] : ['panel.mjs', 'jz1.html', 'l4.html', 'platforms.js'];
    return [...publicNames.map(name => ({ name, isFile: () => true })),
      ...['config.json', 'account.json', 'acc-sets.json', 'private.tsv'].map(name => ({ name, isFile: () => true })),
      { name: 'tmp', isFile: () => false }, { name: 'profile', isFile: () => false },
      { name: 'symlink-secret.mjs', isFile: () => false }];
  },
  readFileSync(filename) {
    const relative = path.relative(root, filename).split(path.sep).join('/');
    opened.push(relative); assert(contents.has(relative), 'private or unrecognized file opened');
    return Buffer.from(contents.get(relative), 'utf8');
  },
};
const read = () => computePublicSourceBuild(root, { fileSystem: io });
const original = read();
check(() => { assert.equal(original.buildFiles, 6); assert.equal(original.buildScope, PUBLIC_SOURCE_BUILD_SCOPE); assert(/^[a-f0-9]{16}$/.test(original.build)); });
check(() => { assert.equal(read().build, original.build); assert(Object.isFrozen(original)); });
check(() => { const unordered = { ...io, readdirSync: (...args) => io.readdirSync(...args).reverse() }; assert.equal(computePublicSourceBuild(root, { fileSystem: unordered }).build, original.build); });
check(() => { contents.set('runner/b.mjs', 'changed-runner'); assert.notEqual(read().build, original.build); contents.set('runner/b.mjs', 'module-b'); });
check(() => { contents.set('runner/panel/l4.html', '<html>changed</html>'); assert.notEqual(read().build, original.build); contents.set('runner/panel/l4.html', '<html>L4</html>'); });
check(() => { assert.equal(original.build, read().build); assert(opened.every(name => /\.mjs$|\.html$|\.js$/.test(name))); assert(!opened.some(name => /config|account|tmp|profile|symlink/.test(name))); });
check(() => { const otherRoot = path.resolve('/fixture', 'replica'); const relocated = { readdirSync: folder => io.readdirSync(folder.replace(otherRoot, root)), readFileSync: filename => io.readFileSync(filename.replace(otherRoot, root)) }; assert.equal(computePublicSourceBuild(otherRoot, { fileSystem: relocated }).build, original.build); });
check(() => assert.throws(() => computePublicSourceBuild('relative', { fileSystem: io }), /source-build-root-invalid/));
console.log(`public-source-build-selftest: ${checks}/${checks} passed; virtual files only, zero network or writes`);
