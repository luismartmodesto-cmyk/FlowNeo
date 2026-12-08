const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

const source = fs.readFileSync(path.join(__dirname, "..", "background.js"), "utf8");

function harness(windows, failWrite = false, afterWrite = () => {}) {
  const events = [];
  const openedWindows = [];
  let nextTabId = 20000;
  let state;
  let listener;
  const chrome = {
    storage: { local: {
      get: async () => state ? { flowneo_data: structuredClone(state) } : {},
      set: async value => {
        if (failWrite) throw new Error("Storage full");
        state = structuredClone(value.flowneo_data);
        events.push("stored");
        afterWrite();
      }
    } },
    windows: {
      getAll: async () => structuredClone(windows),
      create: async options => {
        events.push({ openedWindow: options.url });
        const id = 100 + openedWindows.length;
        const tabs = options.url.map((url, index) => ({ id: id * 100 + index, url }));
        openedWindows.push({ id, tabs });
        return { id, tabs };
      }
    },
    tabs: {
      get: async id => structuredClone(windows.flatMap(window => window.tabs).find(tab => tab.id === id)),
      remove: async id => { events.push(`closed:${id}`); },
      create: async options => { events.push({ openedTab: options.url, windowId: options.windowId, index: options.index, active: options.active }); return { id: nextTabId++ }; },
      query: async options => openedWindows.find(window => window.id === options.windowId)?.tabs || [],
      update: async (id, options) => { events.push({ activatedTab: id, ...options }); return {}; },
      group: async options => { events.push({ groupedTabs: options.tabIds, windowId: options.createProperties.windowId }); return 42; }
    },
    tabGroups: { update: async (id, options) => { events.push({ namedGroup: id, ...options }); return {}; } },
    runtime: {
      getURL: path => `chrome-extension://flowneo-test/${path}`,
      onMessage: { addListener: fn => { listener = fn; } }
    }
  };
  vm.runInNewContext(source, { chrome, crypto: webcrypto, structuredClone, URL, Date, console });
  const send = (message, sender = { tab: { windowId: 7 } }) => new Promise(resolve => listener(message, sender, resolve));
  return { send, events, get state() { return state; }, set state(value) { state = structuredClone(value); } };
}

test("salva todas as janelas normais antes de fechar e restaura a divisão", async () => {
  const app = harness([
    { incognito: false, tabs: [
      { id: 1, title: "Aula", url: "https://example.com/aula", pinned: false },
      { id: 2, title: "Fixo", url: "https://example.com/fixo", pinned: true },
      { id: 3, title: "Nova guia", url: "chrome://newtab/", pinned: false },
      { id: 6, title: "FlowNeo", url: "chrome-extension://flowneo-test/newtab.html", pinned: false }
    ] },
    { incognito: false, tabs: [{ id: 4, title: "Tarefa", url: "https://example.com/tarefa", pinned: false }] },
    { incognito: true, tabs: [{ id: 5, title: "Privado", url: "https://example.com/privado", pinned: false }] }
  ]);
  const saved = await app.send({ type: "capture", name: "Prova", closeTabs: true });
  assert.equal(saved.ok, true);
  assert.equal(saved.data.saved, 3);
  assert.equal(saved.data.closed, 2);
  assert.equal(saved.data.skipped, 2);
  assert.equal(app.state.sessions[0].windows.length, 2);
  assert.deepEqual(app.events.slice(0, 3), ["stored", "closed:1", "closed:4"]);
  assert.deepEqual(app.state.sessions[0].windows[0].tabs.map(tab => tab.url), ["https://example.com/aula", "https://example.com/fixo"]);

  const restored = await app.send({ type: "restoreSession", id: saved.data.id });
  assert.equal(restored.data.restored, 3);
  assert.deepEqual(app.events.slice(3).map(event => event.openedWindow), [
    ["https://example.com/aula", "https://example.com/fixo"], ["https://example.com/tarefa"]
  ]);
  assert.equal(app.state.sessions.length, 1);
});

test("guardar sem fechar não remove abas", async () => {
  const app = harness([{ incognito: false, tabs: [{ id: 8, title: "Pesquisa", url: "https://example.com", pinned: false }] }]);
  const result = await app.send({ type: "capture", closeTabs: false });
  assert.equal(result.data.saved, 1);
  assert.equal(result.data.closed, 0);
  assert.deepEqual(app.events, ["stored"]);
});

test("páginas do FlowNeo sozinhas não criam um grupo vazio", async () => {
  const app = harness([{ incognito: false, tabs: [
    { id: 12, title: "Nova guia", url: "chrome-extension://flowneo-test/newtab.html", pinned: false },
    { id: 13, title: "Minhas abas", url: "chrome-extension://flowneo-test/tabs.html", pinned: false }
  ] }]);
  const result = await app.send({ type: "capture", closeTabs: true });
  assert.equal(result.ok, false);
  assert.match(result.error, /Não há abas de sites/);
  assert.deepEqual(app.events, []);
});

test("falha no armazenamento impede o fechamento", async () => {
  const app = harness([{ incognito: false, tabs: [{ id: 9, title: "Pesquisa", url: "https://example.com", pinned: false }] }], true);
  const result = await app.send({ type: "capture", closeTabs: true });
  assert.equal(result.ok, false);
  assert.deepEqual(app.events, []);
});

test("limite de grupos impede salvar e fechar abas sem criar um grupo", async () => {
  const app = harness([{ incognito: false, tabs: [{ id: 14, title: "Aula", url: "https://example.com/aula", pinned: false }] }]);
  const state = (await app.send({ type: "getState" })).data;
  state.sessions = Array.from({ length: 300 }, (_, index) => ({ id: `grupo-${index}`, windows: [], subgroups: [] }));
  app.state = state;

  const result = await app.send({ type: "capture", name: "Novo grupo", closeTabs: true });
  assert.equal(result.ok, false);
  assert.match(result.error, /Limite de 300 grupos/);
  assert.equal(app.state.sessions.length, 300);
  assert.deepEqual(app.events, []);
});

test("aba que mudou de endereço após o salvamento permanece aberta", async () => {
  const windows = [{ incognito: false, tabs: [{ id: 10, title: "Aula", url: "https://example.com/aula", pinned: false }] }];
  const app = harness(windows, false, () => { windows[0].tabs[0].url = "https://example.com/nova"; });
  const result = await app.send({ type: "capture", closeTabs: true });
  assert.equal(result.data.saved, 1);
  assert.equal(result.data.closed, 0);
  assert.deepEqual(app.events, ["stored"]);
});

test("importação inválida preserva os dados atuais", async () => {
  const app = harness([]);
  const original = await app.send({ type: "getState" });
  const result = await app.send({ type: "importData", data: { version: 1, sessions: [{ windows: [] }], shortcuts: [], theme: {} } });
  assert.equal(result.ok, false);
  const after = await app.send({ type: "getState" });
  assert.equal(after.data.shortcuts[0].url, original.data.shortcuts[0].url);
});

test("cópia válida restaura sessões, atalhos e tema", async () => {
  const app = harness([]);
  const data = {
    version: 1,
    sessions: [{ name: "História", createdAt: "2026-12-01T12:00:00.000Z", windows: [{ tabs: [{ title: "Aula", url: "https://example.com/aula" }] }] }],
    shortcuts: [{ title: "Biblioteca", url: "https://example.com/livros" }],
    theme: { palette: "ocean", image: null }
  };
  const result = await app.send({ type: "importData", data });
  assert.equal(result.ok, true);
  assert.equal(app.state.sessions[0].windows[0].tabs[0].url, "https://example.com/aula");
  assert.equal(app.state.shortcuts[0].title, "Biblioteca");
  assert.equal(app.state.theme.palette, "ocean");
  assert.equal(app.state.searchProvider, "google");
  assert.equal(app.state.aiShortcuts.length, 3);
});

test("sessão vai para a lixeira, pode ser recuperada e excluída de vez", async () => {
  const app = harness([{ incognito: false, tabs: [{ id: 11, title: "Aula", url: "https://example.com/aula", pinned: false }] }]);
  const saved = await app.send({ type: "capture", closeTabs: false });
  const removed = await app.send({ type: "deleteSession", id: saved.data.id });
  assert.equal(removed.data.sessions.length, 0);
  assert.equal(removed.data.trash.length, 1);
  const recovered = await app.send({ type: "restoreDeletedSession", id: saved.data.id });
  assert.equal(recovered.data.sessions.length, 1);
  await app.send({ type: "deleteSession", id: saved.data.id });
  const purged = await app.send({ type: "purgeSession", id: saved.data.id });
  assert.equal(purged.data.trash.length, 0);
});

test("dados antigos ganham busca e IAs sem perder sessões", async () => {
  const app = harness([]);
  app.state = { version: 1, sessions: [{ id: "antiga", name: "Aula", createdAt: "2026-12-01T12:00:00.000Z", windows: [{ tabs: [{ url: "https://example.com/", title: "Site" }] }] }], shortcuts: [], theme: { palette: "mist", image: null } };
  const result = await app.send({ type: "getState" });
  assert.equal(result.data.sessions.length, 1);
  assert.equal(result.data.trash.length, 0);
  assert.equal(result.data.searchProvider, "google");
  assert.equal(result.data.aiShortcuts.length, 3);
});

test("mecanismo de busca escolhido persiste e IAs podem ser editadas", async () => {
  const app = harness([]);
  const chosen = await app.send({ type: "setSearchProvider", provider: "brave" });
  assert.equal(chosen.data.searchProvider, "brave");
  const updated = await app.send({ type: "saveAiShortcut", id: "copilot", title: "Minha IA", url: "https://example.com/ia" });
  assert.equal(updated.data.aiShortcuts.length, 3);
  assert.equal(updated.data.aiShortcuts[2].title, "Minha IA");
  const invalid = await app.send({ type: "setSearchProvider", provider: "invalido" });
  assert.equal(invalid.ok, false);
  assert.equal(app.state.searchProvider, "brave");
});

test("pastas e grupos recebem sites individuais sem perder os demais links", async () => {
  const app = harness([{ incognito: false, tabs: [
    { id: 21, title: "Matemática", url: "https://example.com/matematica", pinned: false },
    { id: 22, title: "História", url: "https://example.com/historia", pinned: false }
  ] }]);
  const original = await app.send({ type: "capture", name: "Pesquisa", closeTabs: false });
  const folder = await app.send({ type: "createFolder", name: "Escola" });
  const group = await app.send({ type: "createGroup", name: "História", folderId: folder.data.folderId });
  const moved = await app.send({ type: "moveLink", sourceGroupId: original.data.id, windowIndex: 0, tabIndex: 1, targetGroupId: group.data.groupId });
  assert.equal(moved.ok, true);
  const source = app.state.sessions.find(item => item.id === original.data.id);
  const target = app.state.sessions.find(item => item.id === group.data.groupId);
  assert.deepEqual(source.windows[0].tabs.map(tab => tab.title), ["Matemática"]);
  assert.deepEqual(target.windows[0].tabs.map(tab => tab.title), ["História"]);
  assert.equal(target.folderId, folder.data.folderId);
  const restored = await app.send({ type: "restoreSession", id: target.id });
  assert.equal(restored.data.restored, 1);
});

test("mover o último site pode criar grupo novo na mesma pasta", async () => {
  const app = harness([]);
  const folder = await app.send({ type: "createFolder", name: "Provas" });
  const source = await app.send({ type: "createGroup", name: "Entrada", folderId: folder.data.folderId });
  await app.send({ type: "addLinkToGroup", groupId: source.data.groupId, title: "Biologia", url: "https://example.com/bio" });
  const result = await app.send({ type: "moveLink", sourceGroupId: source.data.groupId, windowIndex: 0, tabIndex: 0, targetGroupId: "__new__", newGroupName: "Biologia" });
  assert.equal(result.ok, true);
  assert.equal(app.state.sessions.find(item => item.id === source.data.groupId).windows.length, 0);
  const target = app.state.sessions.find(item => item.id === result.data.targetGroupId);
  assert.equal(target.folderId, folder.data.folderId);
  assert.equal(target.windows[0].tabs[0].title, "Biologia");
  const emptyRestore = await app.send({ type: "restoreSession", id: source.data.groupId });
  assert.equal(emptyRestore.ok, false);
});

test("excluir pasta mantém grupos e sites em Sem pasta", async () => {
  const app = harness([]);
  const folder = await app.send({ type: "createFolder", name: "Trabalho" });
  const group = await app.send({ type: "createGroup", name: "Pesquisa", folderId: folder.data.folderId });
  await app.send({ type: "addLinkToGroup", groupId: group.data.groupId, url: "https://example.com" });
  const deleted = await app.send({ type: "deleteFolder", id: folder.data.folderId });
  assert.equal(deleted.data.folders.length, 0);
  assert.equal(deleted.data.sessions[0].folderId, null);
  assert.equal(deleted.data.sessions[0].windows[0].tabs[0].url, "https://example.com/");
});

test("cópia com pastas conserva a relação entre pasta e grupo", async () => {
  const app = harness([]);
  const data = {
    version: 1,
    folders: [{ id: "folder-old", name: "Escola" }],
    sessions: [{ id: "group-old", name: "Aulas", folderId: "folder-old", createdAt: "2026-12-01T12:00:00.000Z", windows: [] }],
    trash: [], shortcuts: [], aiShortcuts: [], theme: { palette: "mist", image: null }
  };
  const result = await app.send({ type: "importData", data });
  assert.equal(result.ok, true);
  assert.equal(app.state.sessions[0].folderId, app.state.folders[0].id);
  assert.notEqual(app.state.folders[0].id, "folder-old");
});

test("grupo salvo antes da atualização pode ser renomeado e movido para uma pasta", async () => {
  const app = harness([]);
  app.state = { version: 1, sessions: [{ id: "antigo", name: "Sessão", createdAt: "2026-12-01T12:00:00.000Z", windows: [{ tabs: [{ url: "https://example.com/", title: "Site" }] }] }], shortcuts: [], theme: { palette: "mist", image: null } };
  const folder = await app.send({ type: "createFolder", name: "Estudos" });
  const moved = await app.send({ type: "moveGroup", id: "antigo", folderId: folder.data.folderId });
  assert.equal(moved.data.sessions[0].folderId, folder.data.folderId);
  const renamed = await app.send({ type: "renameGroup", id: "antigo", name: "Matemática" });
  assert.equal(renamed.data.sessions[0].name, "Matemática");
  assert.equal(renamed.data.sessions[0].windows[0].tabs[0].url, "https://example.com/");
});

test("subgrupo recebe sites arrastados e abre como grupo nativo do Chrome", async () => {
  const app = harness([]);
  const group = await app.send({ type: "createGroup", name: "Pesquisa" });
  await app.send({ type: "addLinkToGroup", groupId: group.data.groupId, title: "Aula", url: "https://example.com/aula" });
  await app.send({ type: "addLinkToGroup", groupId: group.data.groupId, title: "Exercício", url: "https://example.com/exercicio" });
  const created = await app.send({ type: "createSubgroup", groupId: group.data.groupId, name: "Missão 1", note: "Revisar a aula" });
  const subgroupId = created.data.sessions[0].subgroups[0].id;
  assert.equal(created.data.sessions[0].subgroups[0].note, "Revisar a aula");
  const moved = await app.send({ type: "moveLink", sourceGroupId: group.data.groupId, windowIndex: 0, tabIndex: 0, targetGroupId: group.data.groupId, targetSubgroupId: subgroupId });
  assert.equal(moved.ok, true);
  assert.equal(app.state.sessions[0].windows[0].tabs[0].title, "Exercício");
  assert.equal(app.state.sessions[0].subgroups[0].tabs[0].title, "Aula");
  const opened = await app.send({ type: "restoreSubgroup", sessionId: group.data.groupId, subgroupId });
  assert.equal(opened.data.restored, 1);
  assert.deepEqual(app.events.at(-2).groupedTabs, [10000]);
  assert.equal(app.events.at(-1).title, "Missão 1");
  assert.equal(app.events.at(-1).color, "green");
});

test("subgrupo abre como grupo nativo na janela de Minhas abas", async () => {
  const app = harness([]);
  const createdGroup = await app.send({ type: "createGroup", name: "Revisão" });
  const groupId = createdGroup.data.groupId;
  const createdSubgroup = await app.send({ type: "createSubgroup", groupId, name: "Ciências" });
  const subgroupId = createdSubgroup.data.sessions[0].subgroups[0].id;
  await app.send({ type: "addLinkToGroup", groupId, subgroupId, url: "https://example.com/a" });
  await app.send({ type: "addLinkToGroup", groupId, subgroupId, url: "https://example.com/b" });

  const opened = await app.send({ type: "restoreSubgroup", sessionId: groupId, subgroupId, inCurrentWindow: true });
  assert.equal(opened.ok, true);
  assert.equal(opened.data.restored, 2);
  assert.equal(app.events.filter(event => event.openedWindow).length, 0);
  assert.deepEqual(app.events.filter(event => event.openedTab).map(event => [event.windowId, event.index, event.active]), [[7, 0, false], [7, 1, false]]);
  assert.deepEqual(Array.from(app.events.at(-3).groupedTabs), [20000, 20001]);
  assert.equal(app.events.at(-3).windowId, 7);
  assert.equal(app.events.at(-2).title, "Ciências");
  assert.equal(app.events.at(-1).activatedTab, 20000);

  const missingWindow = await app.send({ type: "restoreSubgroup", sessionId: groupId, subgroupId, inCurrentWindow: true }, {});
  assert.equal(missingWindow.ok, false);
  assert.equal(app.events.filter(event => event.openedTab).length, 2);
});

test("subgrupo pode devolver site e entrar na cópia de segurança", async () => {
  const app = harness([]);
  const group = await app.send({ type: "createGroup", name: "Biologia" });
  await app.send({ type: "addLinkToGroup", groupId: group.data.groupId, url: "https://example.com" });
  const created = await app.send({ type: "createSubgroup", groupId: group.data.groupId, name: "Células", note: "Entender o núcleo" });
  const subgroupId = created.data.sessions[0].subgroups[0].id;
  await app.send({ type: "moveLink", sourceGroupId: group.data.groupId, windowIndex: 0, tabIndex: 0, targetGroupId: group.data.groupId, targetSubgroupId: subgroupId });
  const copy = structuredClone(app.state);
  const imported = await app.send({ type: "importData", data: copy });
  assert.equal(imported.ok, true);
  const restoredGroup = imported.data.sessions[0];
  assert.equal(restoredGroup.subgroups[0].tabs[0].url, "https://example.com/");
  assert.equal(restoredGroup.subgroups[0].note, "Entender o núcleo");
  const returned = await app.send({ type: "moveLink", sourceGroupId: restoredGroup.id, sourceSubgroupId: restoredGroup.subgroups[0].id, tabIndex: 0, targetGroupId: restoredGroup.id });
  assert.equal(returned.ok, true);
  assert.equal(app.state.sessions[0].subgroups[0].tabs.length, 0);
  assert.equal(app.state.sessions[0].windows[0].tabs.length, 1);
});

test("restaurar tudo inclui subgrupos e subgrupo com site não pode ser excluído", async () => {
  const app = harness([]);
  const group = await app.send({ type: "createGroup", name: "Revisão" });
  await app.send({ type: "addLinkToGroup", groupId: group.data.groupId, url: "https://example.com/geral" });
  const created = await app.send({ type: "createSubgroup", groupId: group.data.groupId, name: "Matemática" });
  const subgroupId = created.data.sessions[0].subgroups[0].id;
  await app.send({ type: "addLinkToGroup", groupId: group.data.groupId, url: "https://example.com/matematica" });
  await app.send({ type: "moveLink", sourceGroupId: group.data.groupId, windowIndex: 0, tabIndex: 1, targetGroupId: group.data.groupId, targetSubgroupId: subgroupId });
  const rejected = await app.send({ type: "deleteSubgroup", groupId: group.data.groupId, subgroupId });
  assert.equal(rejected.ok, false);
  assert.equal(app.state.sessions[0].subgroups[0].tabs.length, 1);
  const restored = await app.send({ type: "restoreSession", id: group.data.groupId });
  assert.equal(restored.data.restored, 2);
  assert.equal(app.events.filter(event => event.openedWindow).length, 2);
  assert.equal(app.events.at(-1).title, "Matemática");
});

test("destino inválido não remove o site de origem", async () => {
  const app = harness([]);
  const group = await app.send({ type: "createGroup", name: "Pesquisa" });
  await app.send({ type: "addLinkToGroup", groupId: group.data.groupId, url: "https://example.com" });
  const result = await app.send({ type: "moveLink", sourceGroupId: group.data.groupId, windowIndex: 0, tabIndex: 0, targetGroupId: group.data.groupId, targetSubgroupId: "não-existe" });
  assert.equal(result.ok, false);
  assert.equal(app.state.sessions[0].windows[0].tabs[0].url, "https://example.com/");
});

test("site pode ser adicionado diretamente a um subgrupo", async () => {
  const app = harness([]);
  const group = await app.send({ type: "createGroup", name: "Prova" });
  const created = await app.send({ type: "createSubgroup", groupId: group.data.groupId, name: "Física" });
  const subgroupId = created.data.sessions[0].subgroups[0].id;
  const added = await app.send({ type: "addLinkToGroup", groupId: group.data.groupId, subgroupId, url: "https://example.com/fisica" });
  assert.equal(added.ok, true);
  assert.equal(app.state.sessions[0].windows.length, 0);
  assert.equal(app.state.sessions[0].subgroups[0].tabs[0].url, "https://example.com/fisica");
});
