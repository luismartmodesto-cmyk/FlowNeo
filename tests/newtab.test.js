const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "newtab.js"), "utf8");
const run = expression => vm.runInNewContext(`${source}\n${expression}`, { document: { addEventListener() {} } });

test("destinos rápidos pesquisam o texto informado", () => {
  assert.equal(run('quickSearchUrl("youtube", "  frações e porcentagens  ")'), "https://www.youtube.com/results?search_query=fra%C3%A7%C3%B5es%20e%20porcentagens");
  assert.equal(run('quickSearchUrl("images", "célula animal")'), "https://www.google.com/search?tbm=isch&q=c%C3%A9lula%20animal");
  assert.equal(run('quickSearchUrl("reddit", "dicas de estudo")'), "https://www.reddit.com/search/?q=dicas%20de%20estudo");
});

test("destinos rápidos abrem a página inicial sem pesquisa", () => {
  assert.equal(run('quickSearchUrl("youtube", "  ")'), "https://www.youtube.com/");
  assert.equal(run('quickSearchUrl("images", "")'), "https://images.google.com/");
  assert.equal(run('quickSearchUrl("reddit", null)'), "https://www.reddit.com/");
  assert.equal(run('quickSearchUrl("outro", "estudo")'), null);
});
