import assert from 'node:assert/strict';
import fs from 'node:fs';
const { views } = JSON.parse(fs.readFileSync(new URL('../src/workflow-data.json', import.meta.url)));
const repo = new URL('../../../', import.meta.url);
const categories = new Set(['trigger', 'logic', 'branch', 'storage', 'external', 'error']);
const viewIds = new Set();
let nodes = 0, edges = 0;
for (const view of views) {
  assert(!viewIds.has(view.id), view.id);
  viewIds.add(view.id);
  const index = new Map();
  for (const node of view.nodes) {
    assert(!index.has(node.id), node.id);
    index.set(node.id, node);
    assert(categories.has(node.category));
    assert(node.description.length > 0 && [...node.description].length <= 30, node.title);
    const [, file, line, symbol] = node.sourceFile.match(/^(.+):(\d+) → (.+)$/) || [];
    assert(file && line && symbol, node.sourceFile);
    const source = fs.readFileSync(new URL(file, repo), 'utf8').split(/\r?\n/);
    assert(source[Number(line) - 1]?.includes(symbol), 'Source location changed: ' + node.sourceFile);
    for (const portList of [node.inputs, node.outputs]) {
      assert.equal(new Set(portList.map(port => port.id)).size, portList.length, node.id);
      for (const port of portList) assert(port.id && /[\p{Script=Han}]/u.test(port.name) && port.example && port.type, node.id);
    }
    nodes++;
  }
  for (const edge of view.edges) {
    const source = index.get(edge.source)?.outputs.find(port => port.id === edge.sourceHandle);
    const target = index.get(edge.target)?.inputs.find(port => port.id === edge.targetHandle);
    assert(source && target, JSON.stringify(edge));
    assert.equal(source.type, target.type, JSON.stringify(edge));
    edges++;
  }
}
console.log(`Validated ${views.length} views, ${nodes} source anchors and ${edges} typed connections.`);
