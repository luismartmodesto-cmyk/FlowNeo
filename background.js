const STORAGE_KEY = "flowneo_data";
const VERSION = 1;
const MAX_GROUPS = 300;
const EDU_URL = "https://luismartmodesto-cmyk.github.io/EduEstudos/";
const PALETTES = new Set(["mist", "ocean", "dusk"]);
const SEARCH_PROVIDERS = new Set(["google", "bing", "duckduckgo", "brave"]);
const DEFAULT_AI = [
  { id: "chatgpt", title: "ChatGPT", url: "https://chatgpt.com/" },
  { id: "gemini", title: "Gemini", url: "https://gemini.google.com/" },
  { id: "copilot", title: "Copilot", url: "https://copilot.com/" }
];
const DEFAULT_STATE = {
  version: VERSION,
  sessions: [],
  trash: [],
  folders: [],
  shortcuts: [{ id: "eduestudos", title: "EduEstudos", url: EDU_URL }],
  aiShortcuts: DEFAULT_AI,
  searchProvider: "google",
  theme: { palette: "mist", image: null }
};

let writeQueue = Promise.resolve();

function enqueue(job) {
  const result = writeQueue.then(job, job);
  writeQueue = result.catch(() => {});
  return result;
}

async function readState() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const state = stored[STORAGE_KEY];
  if (!state) return structuredClone(DEFAULT_STATE);
  const folders = Array.isArray(state.folders) ? state.folders : [];
  const folderIds = new Set(folders.map(folder => folder.id));
  const inFolder = session => ({
    ...session,
    folderId: folderIds.has(session.folderId) ? session.folderId : null,
    subgroups: Array.isArray(session.subgroups)
      ? session.subgroups.map(group => ({ ...group, note: typeof group.note === "string" ? group.note : "" }))
      : []
  });
  return {
    ...state,
    folders,
    sessions: Array.isArray(state.sessions) ? state.sessions.map(inFolder) : [],
    trash: Array.isArray(state.trash) ? state.trash.map(inFolder) : [],
    aiShortcuts: Array.isArray(state.aiShortcuts) ? state.aiShortcuts : structuredClone(DEFAULT_AI),
    searchProvider: SEARCH_PROVIDERS.has(state.searchProvider) ? state.searchProvider : "google"
  };
}

async function writeState(state) {
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
}

function title(value, fallback, max = 60) {
  return typeof value === "string" ? (value.trim().slice(0, max) || fallback) : fallback;
}

function requiredName(value, max = 60) {
  if (typeof value !== "string" || !value.trim()) throw new Error("Digite um nome.");
  return value.trim().slice(0, max);
}

function folderIdFor(state, id) {
  if (id === null || id === undefined || id === "") return null;
  if (!state.folders.some(folder => folder.id === id)) throw new Error("Pasta não encontrada.");
  return id;
}

function assertGroupCapacity(state) {
  if (state.sessions.length + state.trash.length >= MAX_GROUPS) {
    throw new Error(`Limite de ${MAX_GROUPS} grupos atingido.`);
  }
}

function webUrl(value) {
  if (typeof value !== "string" || value.length > 4096) throw new Error("Use um endereço http ou https válido.");
  let candidate = value.trim();
  if (!/^[a-z][a-z\d+.-]*:/i.test(candidate)) candidate = `https://${candidate}`;
  const url = new URL(candidate);
  if (!(["http:", "https:"].includes(url.protocol)) || !url.hostname) throw new Error("Use um endereço http ou https válido.");
  return url.href;
}

function safeTab(tab) {
  if (typeof tab.url !== "string" || tab.url.startsWith(chrome.runtime.getURL(""))) return null;
  try {
    const url = webUrl(tab.url);
    return { id: tab.id, url, title: title(tab.title, new URL(url).hostname, 180) };
  } catch {
    return null;
  }
}

async function capture(name, closeTabs) {
  return enqueue(async () => {
    const windows = await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] });
    const captured = [];
    const ids = [];
    let skipped = 0;
    for (const window of windows) {
      if (window.incognito) continue;
      const tabs = [];
      for (const tab of window.tabs || []) {
        const safe = safeTab(tab);
        if (safe && Number.isInteger(safe.id)) {
          tabs.push({ url: safe.url, title: safe.title });
          ids.push({ id: safe.id, url: safe.url });
        } else {
          skipped++;
        }
      }
      if (tabs.length) captured.push({ tabs });
    }
    if (!ids.length) throw new Error("Não há abas de sites para guardar.");

    const session = {
      id: crypto.randomUUID(),
      name: title(name, "Grupo de estudo"),
      createdAt: new Date().toISOString(),
      folderId: null,
      windows: captured,
      subgroups: []
    };
    const state = await readState();
    assertGroupCapacity(state);
    state.sessions.unshift(session);
    await writeState(state);

    let closed = 0;
    if (closeTabs) {
      for (const savedTab of ids) {
        try {
          const current = await chrome.tabs.get(savedTab.id);
          if (current.pinned || webUrl(current.url) !== savedTab.url) continue;
          await chrome.tabs.remove(savedTab.id);
          closed++;
        } catch {
          // The saved session remains available even if a tab changed or could not close.
        }
      }
    }
    return { id: session.id, saved: ids.length, closed, skipped, windows: captured.length };
  });
}

async function restoreSession(id) {
  const state = await readState();
  const session = state.sessions.find(item => item.id === id);
  if (!session) throw new Error("Sessão não encontrada.");
  if (!session.windows.some(window => window.tabs.length) && !session.subgroups.some(group => group.tabs.length)) throw new Error("Este grupo ainda não tem sites para restaurar.");
  let restored = 0;
  let failedWindows = 0;
  for (const window of session.windows) {
    try {
      await chrome.windows.create({ url: window.tabs.map(tab => tab.url), focused: true });
      restored += window.tabs.length;
    } catch {
      failedWindows++;
    }
  }
  for (const subgroup of session.subgroups) {
    if (!subgroup.tabs.length) continue;
    try {
      const result = await openNativeTabGroup(subgroup);
      restored += result.restored;
    } catch { failedWindows++; }
  }
  if (!restored) throw new Error("Não foi possível restaurar as abas desta sessão.");
  return { restored, failedWindows };
}

async function openNativeTabGroup(subgroup, windowId = null) {
  if (!subgroup.tabs.length) throw new Error("Adicione sites ao subgrupo antes de abri-lo.");
  const inCurrentWindow = windowId !== null;
  let tabIds;
  if (windowId === null) {
    const window = await chrome.windows.create({ url: subgroup.tabs.map(tab => tab.url), focused: true });
    const openedTabs = await chrome.tabs.query({ windowId: window.id });
    windowId = window.id;
    tabIds = openedTabs.map(tab => tab.id).filter(Number.isInteger);
  } else {
    tabIds = [];
    let nextIndex = (await chrome.tabs.query({ windowId })).length;
    for (const tab of subgroup.tabs) {
      const opened = await chrome.tabs.create({ windowId, url: tab.url, index: nextIndex++, active: false });
      if (Number.isInteger(opened.id)) tabIds.push(opened.id);
    }
  }
  if (tabIds.length !== subgroup.tabs.length) throw new Error("Não foi possível criar o grupo de abas.");
  const groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId } });
  await chrome.tabGroups.update(groupId, { title: subgroup.name, color: "green" });
  if (inCurrentWindow) await chrome.tabs.update(tabIds[0], { active: true });
  return { restored: tabIds.length };
}

async function restoreSubgroup(sessionId, subgroupId, windowId = null) {
  const state = await readState();
  const subgroup = state.sessions.find(group => group.id === sessionId)?.subgroups.find(group => group.id === subgroupId);
  if (!subgroup) throw new Error("Subgrupo não encontrado.");
  return openNativeTabGroup(subgroup, windowId);
}

async function restoreLink(sessionId, windowIndex, tabIndex, subgroupId = null) {
  const state = await readState();
  const session = state.sessions.find(item => item.id === sessionId);
  const tab = subgroupId
    ? session?.subgroups.find(group => group.id === subgroupId)?.tabs?.[tabIndex]
    : session?.windows?.[windowIndex]?.tabs?.[tabIndex];
  if (!tab) throw new Error("Link não encontrado.");
  await chrome.tabs.create({ url: tab.url });
  return { restored: 1 };
}

function validateImage(value) {
  if (value === null) return null;
  if (typeof value !== "string" || value.length > 2500000 || !/^data:image\/(png|jpeg|webp);base64,[a-z\d+/=]+$/i.test(value)) {
    throw new Error("A imagem de fundo é inválida ou muito grande.");
  }
  return value;
}

function validateImport(value) {
  if (!value || typeof value !== "object" || value.version !== VERSION || !Array.isArray(value.sessions) || !Array.isArray(value.shortcuts) || !value.theme) {
    throw new Error("Este arquivo não é uma cópia válida do FlowNeo.");
  }
  const importedTrash = value.trash ?? [];
  const importedAi = value.aiShortcuts ?? DEFAULT_AI;
  const importedFolders = value.folders ?? [];
  if (!Array.isArray(importedTrash) || !Array.isArray(importedAi) || !Array.isArray(importedFolders) || value.sessions.length + importedTrash.length > 300 || importedFolders.length > 100 || value.shortcuts.length > 40 || importedAi.length > 3) throw new Error("A cópia contém dados demais.");
  const folderMap = new Map();
  const folders = importedFolders.map(folder => {
    if (!folder || typeof folder.id !== "string" || folderMap.has(folder.id)) throw new Error("Há uma pasta inválida na cópia.");
    const parsed = { id: crypto.randomUUID(), name: requiredName(folder.name, 40) };
    folderMap.set(folder.id, parsed.id);
    return parsed;
  });
  const parseSession = session => {
    if (!session || !Array.isArray(session.windows) || session.windows.length > 50) throw new Error("Há uma sessão inválida na cópia.");
    const windows = session.windows.map(window => {
      if (!window || !Array.isArray(window.tabs) || !window.tabs.length || window.tabs.length > 1000) throw new Error("Há uma janela inválida na cópia.");
      return { tabs: window.tabs.map(tab => ({ url: webUrl(tab?.url), title: title(tab?.title, "Site", 180) })) };
    });
    const createdAt = new Date(session.createdAt);
    if (Number.isNaN(createdAt.getTime())) throw new Error("Há uma data inválida na cópia.");
    const importedSubgroups = session.subgroups ?? [];
    if (!Array.isArray(importedSubgroups) || importedSubgroups.length > 50) throw new Error("Há subgrupos inválidos na cópia.");
    const subgroups = importedSubgroups.map(group => {
      if (!group || !Array.isArray(group.tabs) || group.tabs.length > 1000) throw new Error("Há um subgrupo inválido na cópia.");
      return { id: crypto.randomUUID(), name: requiredName(group.name), note: title(group.note, "", 280), tabs: group.tabs.map(tab => ({ url: webUrl(tab?.url), title: title(tab?.title, "Site", 180) })) };
    });
    return { id: crypto.randomUUID(), name: title(session.name, "Grupo de abas"), createdAt: createdAt.toISOString(), folderId: folderMap.get(session.folderId) ?? null, windows, subgroups };
  };
  const sessions = value.sessions.map(parseSession);
  const trash = importedTrash.map(session => ({ ...parseSession(session), deletedAt: new Date().toISOString() }));
  const shortcuts = value.shortcuts.map(shortcut => ({
    id: crypto.randomUUID(), title: title(shortcut?.title, "Atalho", 40), url: webUrl(shortcut?.url)
  }));
  const aiShortcuts = importedAi.map(shortcut => ({
    id: crypto.randomUUID(), title: title(shortcut?.title, "IA", 40), url: webUrl(shortcut?.url)
  }));
  const palette = PALETTES.has(value.theme.palette) ? value.theme.palette : "mist";
  const image = validateImage(value.theme.image ?? null);
  const searchProvider = SEARCH_PROVIDERS.has(value.searchProvider) ? value.searchProvider : "google";
  return { version: VERSION, sessions, trash, folders, shortcuts, aiShortcuts, searchProvider, theme: { palette, image } };
}

async function handle(message, sender) {
  if (!message || typeof message.type !== "string") throw new Error("Ação inválida.");
  switch (message.type) {
    case "getState": return readState();
    case "capture": return capture(message.name, message.closeTabs === true);
    case "restoreSession": return restoreSession(message.id);
    case "restoreSubgroup": {
      const windowId = message.inCurrentWindow ? sender?.tab?.windowId : null;
      if (message.inCurrentWindow && !Number.isInteger(windowId)) throw new Error("Abra Minhas abas em uma guia do Chrome para usar esta janela.");
      return restoreSubgroup(message.sessionId, message.subgroupId, windowId);
    }
    case "restoreLink": return restoreLink(message.sessionId, message.windowIndex, message.tabIndex, message.subgroupId);
    case "createFolder": return enqueue(async () => {
      const state = await readState();
      const name = requiredName(message.name, 40);
      if (state.folders.length >= 100) throw new Error("Limite de 100 pastas atingido.");
      if (state.folders.some(folder => folder.name.toLocaleLowerCase("pt-BR") === name.toLocaleLowerCase("pt-BR"))) throw new Error("Já existe uma pasta com esse nome.");
      const folder = { id: crypto.randomUUID(), name };
      state.folders.push(folder);
      await writeState(state);
      return { state, folderId: folder.id };
    });
    case "renameFolder": return enqueue(async () => {
      const state = await readState();
      const folder = state.folders.find(item => item.id === message.id);
      if (!folder) throw new Error("Pasta não encontrada.");
      const name = requiredName(message.name, 40);
      if (state.folders.some(item => item.id !== folder.id && item.name.toLocaleLowerCase("pt-BR") === name.toLocaleLowerCase("pt-BR"))) throw new Error("Já existe uma pasta com esse nome.");
      folder.name = name;
      await writeState(state);
      return state;
    });
    case "deleteFolder": return enqueue(async () => {
      const state = await readState();
      if (!state.folders.some(folder => folder.id === message.id)) throw new Error("Pasta não encontrada.");
      state.folders = state.folders.filter(folder => folder.id !== message.id);
      for (const group of [...state.sessions, ...state.trash]) if (group.folderId === message.id) group.folderId = null;
      await writeState(state);
      return state;
    });
    case "createGroup": return enqueue(async () => {
      const state = await readState();
      assertGroupCapacity(state);
      const group = { id: crypto.randomUUID(), name: requiredName(message.name), createdAt: new Date().toISOString(), folderId: folderIdFor(state, message.folderId), windows: [], subgroups: [] };
      state.sessions.unshift(group);
      await writeState(state);
      return { state, groupId: group.id };
    });
    case "renameGroup": return enqueue(async () => {
      const state = await readState();
      const group = state.sessions.find(item => item.id === message.id);
      if (!group) throw new Error("Grupo não encontrado.");
      group.name = requiredName(message.name);
      await writeState(state);
      return state;
    });
    case "moveGroup": return enqueue(async () => {
      const state = await readState();
      const group = state.sessions.find(item => item.id === message.id);
      if (!group) throw new Error("Grupo não encontrado.");
      group.folderId = folderIdFor(state, message.folderId);
      await writeState(state);
      return state;
    });
    case "createSubgroup": return enqueue(async () => {
      const state = await readState();
      const group = state.sessions.find(item => item.id === message.groupId);
      if (!group) throw new Error("Grupo não encontrado.");
      if (group.subgroups.length >= 50) throw new Error("Limite de 50 subgrupos atingido.");
      group.subgroups.push({ id: crypto.randomUUID(), name: requiredName(message.name), note: title(message.note, "", 280), tabs: [] });
      await writeState(state);
      return state;
    });
    case "renameSubgroup": return enqueue(async () => {
      const state = await readState();
      const subgroup = state.sessions.find(item => item.id === message.groupId)?.subgroups.find(item => item.id === message.subgroupId);
      if (!subgroup) throw new Error("Subgrupo não encontrado.");
      subgroup.name = requiredName(message.name);
      subgroup.note = title(message.note, "", 280);
      await writeState(state);
      return state;
    });
    case "deleteSubgroup": return enqueue(async () => {
      const state = await readState();
      const group = state.sessions.find(item => item.id === message.groupId);
      const subgroup = group?.subgroups.find(item => item.id === message.subgroupId);
      if (!subgroup) throw new Error("Subgrupo não encontrado.");
      if (subgroup.tabs.length) throw new Error("Mova os sites antes de excluir este subgrupo.");
      group.subgroups = group.subgroups.filter(item => item.id !== subgroup.id);
      await writeState(state);
      return state;
    });
    case "addLinkToGroup": return enqueue(async () => {
      const state = await readState();
      const group = state.sessions.find(item => item.id === message.groupId);
      if (!group) throw new Error("Grupo não encontrado.");
      const url = webUrl(message.url);
      const tab = { url, title: title(message.title, new URL(url).hostname, 180) };
      if (message.subgroupId) {
        const subgroup = group.subgroups.find(item => item.id === message.subgroupId);
        if (!subgroup) throw new Error("Subgrupo não encontrado.");
        if (subgroup.tabs.length >= 1000) throw new Error("Este subgrupo já tem muitos sites.");
        subgroup.tabs.push(tab);
      } else {
        if (!group.windows.length) group.windows.push({ tabs: [] });
        if (group.windows[0].tabs.length >= 1000) throw new Error("Este grupo já tem muitos sites na primeira janela.");
        group.windows[0].tabs.push(tab);
      }
      await writeState(state);
      return state;
    });
    case "moveLink": return enqueue(async () => {
      const state = await readState();
      const source = state.sessions.find(item => item.id === message.sourceGroupId);
      const sourceSubgroup = message.sourceSubgroupId ? source?.subgroups.find(item => item.id === message.sourceSubgroupId) : null;
      const sourceWindow = message.sourceSubgroupId ? null : source?.windows?.[message.windowIndex];
      const sourceTabs = sourceSubgroup?.tabs || sourceWindow?.tabs;
      const tab = sourceTabs?.[message.tabIndex];
      if (!tab) throw new Error("Site não encontrado no grupo de origem.");
      let target = state.sessions.find(item => item.id === (message.targetGroupId || source.id));
      if (!target) {
        if (message.targetGroupId !== "__new__") throw new Error("Grupo de destino não encontrado.");
        assertGroupCapacity(state);
        target = { id: crypto.randomUUID(), name: requiredName(message.newGroupName), createdAt: new Date().toISOString(), folderId: source.folderId, windows: [], subgroups: [] };
        state.sessions.unshift(target);
      }
      const targetSubgroup = message.targetSubgroupId ? target.subgroups.find(item => item.id === message.targetSubgroupId) : null;
      if (message.targetSubgroupId && !targetSubgroup) throw new Error("Subgrupo de destino não encontrado.");
      if (target === source && targetSubgroup === sourceSubgroup) throw new Error("Escolha outro destino para o site.");
      const targetTabs = targetSubgroup?.tabs || target.windows[0]?.tabs;
      if (targetTabs?.length >= 1000) throw new Error("O destino já tem muitos sites.");
      sourceTabs.splice(message.tabIndex, 1);
      if (sourceWindow && !sourceWindow.tabs.length) source.windows.splice(message.windowIndex, 1);
      if (targetSubgroup) targetSubgroup.tabs.push(tab);
      else {
        if (!target.windows.length) target.windows.push({ tabs: [] });
        target.windows[0].tabs.push(tab);
      }
      await writeState(state);
      return { state, targetGroupId: target.id };
    });
    case "deleteSession": return enqueue(async () => {
      const state = await readState();
      const session = state.sessions.find(item => item.id === message.id);
      if (!session) throw new Error("Sessão não encontrada.");
      state.sessions = state.sessions.filter(session => session.id !== message.id);
      state.trash.unshift({ ...session, deletedAt: new Date().toISOString() });
      await writeState(state);
      return state;
    });
    case "restoreDeletedSession": return enqueue(async () => {
      const state = await readState();
      const session = state.trash.find(item => item.id === message.id);
      if (!session) throw new Error("Sessão não encontrada na lixeira.");
      state.trash = state.trash.filter(item => item.id !== message.id);
      const { deletedAt: _deletedAt, ...restored } = session;
      state.sessions.unshift(restored);
      await writeState(state);
      return state;
    });
    case "purgeSession": return enqueue(async () => {
      const state = await readState();
      state.trash = state.trash.filter(session => session.id !== message.id);
      await writeState(state);
      return state;
    });
    case "saveShortcut": return enqueue(async () => {
      const state = await readState();
      const shortcut = { id: message.id || crypto.randomUUID(), title: title(message.title, "Atalho", 40), url: webUrl(message.url) };
      const index = state.shortcuts.findIndex(item => item.id === shortcut.id);
      if (index >= 0) state.shortcuts[index] = shortcut;
      else {
        if (state.shortcuts.length >= 40) throw new Error("Limite de 40 atalhos atingido.");
        state.shortcuts.push(shortcut);
      }
      await writeState(state);
      return state;
    });
    case "deleteShortcut": return enqueue(async () => {
      const state = await readState();
      state.shortcuts = state.shortcuts.filter(shortcut => shortcut.id !== message.id);
      await writeState(state);
      return state;
    });
    case "moveShortcut": return enqueue(async () => {
      const state = await readState();
      const index = state.shortcuts.findIndex(shortcut => shortcut.id === message.id);
      const next = index + (message.direction === "up" ? -1 : message.direction === "down" ? 1 : 0);
      if (index < 0 || next < 0 || next >= state.shortcuts.length || next === index) return state;
      [state.shortcuts[index], state.shortcuts[next]] = [state.shortcuts[next], state.shortcuts[index]];
      await writeState(state);
      return state;
    });
    case "saveAiShortcut": return enqueue(async () => {
      const state = await readState();
      const shortcut = { id: message.id || crypto.randomUUID(), title: title(message.title, "IA", 40), url: webUrl(message.url) };
      const index = state.aiShortcuts.findIndex(item => item.id === shortcut.id);
      if (index >= 0) state.aiShortcuts[index] = shortcut;
      else {
        if (state.aiShortcuts.length >= 3) throw new Error("Você pode escolher até três IAs.");
        state.aiShortcuts.push(shortcut);
      }
      await writeState(state);
      return state;
    });
    case "deleteAiShortcut": return enqueue(async () => {
      const state = await readState();
      state.aiShortcuts = state.aiShortcuts.filter(shortcut => shortcut.id !== message.id);
      await writeState(state);
      return state;
    });
    case "setSearchProvider": return enqueue(async () => {
      if (!SEARCH_PROVIDERS.has(message.provider)) throw new Error("Mecanismo de busca inválido.");
      const state = await readState();
      state.searchProvider = message.provider;
      await writeState(state);
      return state;
    });
    case "setPalette": return enqueue(async () => {
      if (!PALETTES.has(message.palette)) throw new Error("Tema inválido.");
      const state = await readState();
      state.theme.palette = message.palette;
      await writeState(state);
      return state;
    });
    case "setBackground": return enqueue(async () => {
      const image = validateImage(message.image);
      const state = await readState();
      state.theme.image = image;
      await writeState(state);
      return state;
    });
    case "importData": return enqueue(async () => {
      const state = validateImport(message.data);
      await writeState(state);
      return state;
    });
    default: throw new Error("Ação desconhecida.");
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handle(message, sender).then(data => sendResponse({ ok: true, data }), error => sendResponse({ ok: false, error: error.message || "Erro inesperado." }));
  return true;
});
