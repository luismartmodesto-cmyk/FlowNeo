const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "tabs.js"), "utf8");

test("Minhas abas abre dados antigos sem a lista de pastas", () => {
  const nodes = new Map();
  const node = () => ({
    value: "", style: {},
    classList: { add() {}, toggle() {} },
    setAttribute() {}, removeAttribute() {}, replaceChildren() {}, append() {}, addEventListener() {}
  });
  const document = {
    addEventListener() {},
    createElement: node,
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, node());
      return nodes.get(selector);
    }
  };
  vm.runInNewContext(`${source}\nsetOrganizerState({ sessions: [{ id: "old", name: "Aula", createdAt: "2026-12-01T12:00:00Z", windows: [{ tabs: [{ title: "Site", url: "https://example.com/" }] }] }], trash: [] }); render();`, { document, URL });
  assert.equal(nodes.get("#view-heading").textContent, "Todos os grupos");
  assert.equal(nodes.get("#all-count").textContent, 1);
  assert.equal(nodes.get("#tabs-empty").hidden, true);
});

test("seletor de pasta tolera estado antigo antes de renderizar", () => {
  const options = [];
  const document = { createElement: () => ({ textContent: "", value: "" }), addEventListener() {} };
  const select = { replaceChildren: (...items) => options.push(...items), value: "" };
  vm.runInNewContext(`${source}\nstate = { sessions: [], trash: [] }; fillFolderSelect(select);`, { document, select });
  assert.equal(options.length, 1);
  assert.equal(options[0].textContent, "Sem pasta");
  assert.equal(select.value, "");
});
