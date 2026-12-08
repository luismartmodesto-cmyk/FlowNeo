const $ = selector => document.querySelector(selector);
const send = async message => {
  const result = await chrome.runtime.sendMessage(message);
  if (!result?.ok) throw new Error(result?.error || "Não foi possível concluir a ação.");
  return result.data;
};

let state;
let view = "all";
let toastTimer;
let entityMode = "create-group";
let entityId = null;
let movingLink = null;
let addingToGroup = null;
let entityGroupId = null;

function normalizeOrganizerState(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const normalizeGroups = groups => Array.isArray(groups)
    ? groups.map(group => ({ ...group, subgroups: Array.isArray(group.subgroups) ? group.subgroups : [] }))
    : [];
  return {
    ...source,
    folders: Array.isArray(source.folders) ? source.folders : [],
    sessions: normalizeGroups(source.sessions),
    trash: normalizeGroups(source.trash)
  };
}

function setOrganizerState(raw) {
  // Normalize data when it enters the page; rendering can then reuse the same state.
  state = normalizeOrganizerState(raw);
  return state;
}

function foldersFromState() {
  return Array.isArray(state?.folders) ? state.folders : [];
}

function el(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}

function notify(message, error = false) {
  const inline = document.querySelector("dialog[open] .dialog-status");
  if (inline) {
    inline.textContent = message;
    inline.classList.toggle("error", error);
    return;
  }
  const toast = $("#tabs-toast");
  toast.textContent = message;
  toast.classList.toggle("error", error);
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 4800);
}

function dateLabel(iso) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

function countTabs(group) {
  return group.windows.reduce((sum, window) => sum + window.tabs.length, 0) + group.subgroups.reduce((sum, subgroup) => sum + subgroup.tabs.length, 0);
}

function folderName(id) {
  return foldersFromState().find(folder => folder.id === id)?.name || "Sem pasta";
}

function actionButton(label, className, action, disabled = false) {
  const button = el("button", className, label);
  button.type = "button";
  button.disabled = disabled;
  button.addEventListener("click", async () => {
    button.disabled = true;
    try { await action(); }
    catch (error) { notify(error.message, true); }
    finally { button.disabled = disabled; }
  });
  return button;
}

function option(value, label) {
  const item = el("option", "", label);
  item.value = value;
  return item;
}

function fillFolderSelect(select, selected = null) {
  select.replaceChildren(option("", "Sem pasta"), ...foldersFromState().map(folder => option(folder.id, folder.name)));
  select.value = selected || "";
}

function setView(next) {
  view = next;
  render();
}

function renderFolders() {
  const list = $("#folder-list");
  list.replaceChildren();
  for (const folder of foldersFromState()) {
    const row = el("div", "tabs-folder-row");
    const button = el("button", "tabs-nav-button tabs-folder-button");
    button.type = "button";
    button.append(el("span", "", "▣"), el("span", "tabs-folder-name", folder.name), el("span", "tabs-nav-count", String(state.sessions.filter(group => group.folderId === folder.id).length)));
    button.setAttribute("aria-label", `Pasta ${folder.name}`);
    if (view === `folder:${folder.id}`) { button.classList.add("active"); button.setAttribute("aria-current", "page"); }
    button.addEventListener("click", () => setView(`folder:${folder.id}`));
    const rename = el("button", "tabs-folder-control", "✎");
    rename.type = "button";
    rename.title = `Renomear ${folder.name}`;
    rename.setAttribute("aria-label", rename.title);
    rename.addEventListener("click", () => openEntity("rename-folder", folder));
    const remove = el("button", "tabs-folder-control", "×");
    remove.type = "button";
    remove.title = `Excluir pasta ${folder.name}`;
    remove.setAttribute("aria-label", remove.title);
    remove.addEventListener("click", async () => {
      if (!confirm(`Excluir a pasta “${folder.name}”? Os grupos continuarão salvos em “Sem pasta”.`)) return;
      try {
        setOrganizerState(await send({ type: "deleteFolder", id: folder.id }));
        if (view === `folder:${folder.id}`) view = "unfiled";
        render();
        notify("Pasta excluída. Os grupos ficaram em “Sem pasta”.");
      } catch (error) { notify(error.message, true); }
    });
    row.append(button, rename, remove);
    list.append(row);
  }
}

function openEntity(mode, item = null) {
  entityMode = mode;
  entityId = item?.id || null;
  const labels = {
    "create-folder": "Criar pasta",
    "rename-folder": "Renomear pasta",
    "create-group": "Criar grupo",
    "rename-group": "Renomear grupo",
    "create-subgroup": "Criar subgrupo",
    "rename-subgroup": "Renomear subgrupo"
  };
  $("#entity-heading").textContent = labels[mode];
  $("#entity-submit").textContent = labels[mode];
  $("#entity-name").value = item?.name || "";
  $("#entity-name").maxLength = mode.includes("folder") ? 40 : 60;
  $("#entity-folder-row").hidden = mode !== "create-group";
  $("#entity-note-row").hidden = !mode.includes("subgroup");
  $("#entity-note").value = item?.note || "";
  if (mode === "create-group") fillFolderSelect($("#entity-folder"), view.startsWith("folder:") ? view.slice(7) : null);
  $("#entity-dialog .dialog-status").textContent = "";
  $("#entity-dialog").showModal();
  $("#entity-name").focus();
}

function openSubgroupEntity(mode, group, subgroup = null) {
  entityGroupId = group.id;
  openEntity(mode, subgroup);
}

function openMoveLink(group, windowIndex, tabIndex, subgroupId = null) {
  movingLink = { sourceGroupId: group.id, windowIndex, tabIndex, sourceSubgroupId: subgroupId };
  const tab = subgroupId ? group.subgroups.find(item => item.id === subgroupId).tabs[tabIndex] : group.windows[windowIndex].tabs[tabIndex];
  $("#move-link-label").textContent = `“${tab.title}” está em “${group.name}”.`;
  const select = $("#move-link-target");
  select.replaceChildren(
    ...(subgroupId ? [option(`group:${group.id}`, `Fora do subgrupo · ${group.name}`)] : []),
    ...group.subgroups.filter(item => item.id !== subgroupId).map(item => option(`subgroup:${group.id}:${item.id}`, `${item.name} · dentro de ${group.name}`)),
    ...state.sessions.filter(item => item.id !== group.id).map(item => option(item.id, `${item.name} · ${folderName(item.folderId)}`)),
    option("__new__", "Criar outro grupo")
  );
  select.value = select.options[0].value;
  toggleNewGroup();
  $("#move-new-group-name").value = "";
  $("#move-link-dialog .dialog-status").textContent = "";
  $("#move-link-dialog").showModal();
}

async function moveSavedLink(link, targetGroupId, targetSubgroupId = null) {
  const result = await send({ type: "moveLink", ...link, targetGroupId, targetSubgroupId });
  setOrganizerState(result.state);
  render();
  notify("Site movido para o destino escolhido.");
}

function dropTarget(element, targetGroupId, targetSubgroupId = null) {
  element.addEventListener("dragover", event => {
    if (!Array.from(event.dataTransfer.types).includes("application/x-flowneo-link")) return;
    event.preventDefault();
    event.stopPropagation();
    element.classList.add("drop-ready");
  });
  element.addEventListener("dragleave", () => element.classList.remove("drop-ready"));
  element.addEventListener("drop", async event => {
    event.preventDefault();
    event.stopPropagation();
    element.classList.remove("drop-ready");
    try {
      const link = JSON.parse(event.dataTransfer.getData("application/x-flowneo-link"));
      await moveSavedLink(link, targetGroupId, targetSubgroupId);
    } catch (error) { notify(error.message, true); }
  });
}

function toggleNewGroup() {
  const isNew = $("#move-link-target").value === "__new__";
  $("#move-new-group-row").hidden = !isNew;
  $("#move-new-group-name").required = isNew;
}

function openAddLink(group, subgroupId = null) {
  addingToGroup = { groupId: group.id, subgroupId };
  $("#add-link-heading").textContent = subgroupId ? "Adicionar site ao subgrupo" : "Adicionar site ao grupo";
  $("#add-link-title").value = "";
  $("#add-link-url").value = "";
  $("#add-link-dialog .dialog-status").textContent = "";
  $("#add-link-dialog").showModal();
  $("#add-link-url").focus();
}

function renderLinkRow(group, tab, tabIndex, windowIndex = null, subgroupId = null) {
  const item = el("li", "tabs-link-row");
  const initial = el("span", "tabs-link-initial", new URL(tab.url).hostname.charAt(0).toUpperCase());
  initial.setAttribute("aria-hidden", "true");
  const content = el("span", "tabs-link-content");
  content.append(el("strong", "", tab.title), el("small", "", new URL(tab.url).hostname));
  if (view === "trash") {
    const row = el("div", "tabs-link-button tabs-link-disabled");
    row.append(initial, content);
    item.append(row);
    return item;
  }
  const link = actionButton("", "tabs-link-button", async () => {
    await send({ type: "restoreLink", sessionId: group.id, windowIndex, tabIndex, subgroupId });
  });
  link.title = tab.url;
  link.setAttribute("aria-label", `Abrir ${tab.title}`);
  link.append(initial, content, el("span", "tabs-open-arrow", "↗"));
  const move = el("button", "tabs-link-move", "Mover");
  move.type = "button";
  move.setAttribute("aria-label", `Mover ${tab.title} para outro grupo ou subgrupo`);
  move.addEventListener("click", () => openMoveLink(group, windowIndex, tabIndex, subgroupId));
  item.draggable = true;
  item.title = "Arraste para um subgrupo ou use Mover";
  item.addEventListener("dragstart", event => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-flowneo-link", JSON.stringify({ sourceGroupId: group.id, windowIndex, tabIndex, sourceSubgroupId: subgroupId }));
  });
  item.append(link, move);
  return item;
}

function renderGroup(group, query) {
  const card = el("article", "tabs-session-card");
  const header = el("div", "tabs-session-header");
  const titleBlock = el("div");
  const tabCount = countTabs(group);
  const organizedCount = group.subgroups.reduce((sum, subgroup) => sum + subgroup.tabs.length, 0);
  const organizedPercent = tabCount ? Math.round(organizedCount / tabCount * 100) : 0;
  titleBlock.append(
    el("h2", "", group.name),
    el("p", "", `${tabCount} ${tabCount === 1 ? "site" : "sites"} · ${group.windows.length} ${group.windows.length === 1 ? "janela" : "janelas"} · ${dateLabel(group.createdAt)}`)
  );
  if (view !== "trash") {
    const progress = el("div", "group-progress");
    const progressText = el("span", "", `${organizedCount} de ${tabCount} sites em missões`);
    const track = el("span", "group-progress-track");
    const fill = el("span", "group-progress-fill");
    fill.style.width = `${organizedPercent}%`;
    track.append(fill);
    progress.append(progressText, track);
    progress.setAttribute("role", "progressbar");
    progress.setAttribute("aria-label", "Sites organizados em subgrupos");
    progress.setAttribute("aria-valuemin", "0");
    progress.setAttribute("aria-valuemax", "100");
    progress.setAttribute("aria-valuenow", String(organizedPercent));
    titleBlock.append(progress);
  }
  const actions = el("div", "tabs-session-actions");
  if (view !== "trash") {
    actions.append(
      actionButton("Restaurar tudo", "tabs-action tabs-action-primary", async () => {
        const result = await send({ type: "restoreSession", id: group.id });
        notify(`${result.restored} ${result.restored === 1 ? "aba restaurada" : "abas restauradas"}.${result.failedWindows ? ` ${result.failedWindows} janela(s) não abriram.` : ""}`);
      }, tabCount === 0),
      actionButton("Adicionar site", "tabs-action", async () => openAddLink(group)),
      actionButton("Criar subgrupo", "tabs-action tabs-action-quest", async () => openSubgroupEntity("create-subgroup", group)),
      actionButton("Renomear", "tabs-action", async () => openEntity("rename-group", group)),
      actionButton("Lixeira", "tabs-action", async () => {
        if (!confirm(`Mover “${group.name}” para a lixeira?`)) return;
        setOrganizerState(await send({ type: "deleteSession", id: group.id }));
        render();
        notify("Grupo movido para a lixeira.");
      })
    );
  } else {
    actions.append(
      actionButton("Recuperar", "tabs-action tabs-action-primary", async () => {
        setOrganizerState(await send({ type: "restoreDeletedSession", id: group.id }));
        render();
        notify("Grupo recuperado.");
      }),
      actionButton("Excluir de vez", "tabs-action", async () => {
        if (!confirm(`Excluir “${group.name}” definitivamente? Essa ação não pode ser desfeita.`)) return;
        setOrganizerState(await send({ type: "purgeSession", id: group.id }));
        render();
        notify("Grupo excluído definitivamente.");
      })
    );
  }
  header.append(titleBlock, actions);
  card.append(header);

  if (view !== "trash") {
    const row = el("div", "group-folder-row");
    const label = el("label", "", "Pasta");
    const select = el("select", "group-folder-select");
    select.id = `folder-for-${group.id}`;
    label.htmlFor = select.id;
    fillFolderSelect(select, group.folderId);
    select.addEventListener("change", async () => {
      try {
        setOrganizerState(await send({ type: "moveGroup", id: group.id, folderId: select.value || null }));
        render();
        notify("Grupo movido para a pasta escolhida.");
      } catch (error) { select.value = group.folderId || ""; notify(error.message, true); }
    });
    row.append(label, select);
    card.append(row);
  }

  const nameMatches = group.name.toLocaleLowerCase("pt-BR").includes(query) || folderName(group.folderId).toLocaleLowerCase("pt-BR").includes(query);
  group.windows.forEach((window, windowIndex) => {
    const matched = query && !nameMatches
      ? window.tabs.map((tab, tabIndex) => ({ tab, tabIndex })).filter(({ tab }) => `${tab.title} ${tab.url}`.toLocaleLowerCase("pt-BR").includes(query))
      : window.tabs.map((tab, tabIndex) => ({ tab, tabIndex }));
    if (!matched.length) return;
    const section = el("section", "tabs-window-group");
    section.append(el("h3", "", `Janela ${windowIndex + 1}`));
    const list = el("ul", "tabs-link-list");
    for (const { tab, tabIndex } of matched) {
      list.append(renderLinkRow(group, tab, tabIndex, windowIndex));
    }
    section.append(list);
    card.append(section);
  });
  if (group.subgroups.length) {
    const collection = el("div", "subgroup-collection");
    const heading = el("div", "subgroup-collection-heading");
    heading.append(el("span", "", "SUBGRUPOS"), el("span", "", `${group.subgroups.length} ${group.subgroups.length === 1 ? "missão" : "missões"}`));
    collection.append(heading);
    for (const subgroup of group.subgroups) {
      const matchedTabs = query && !nameMatches && !subgroup.name.toLocaleLowerCase("pt-BR").includes(query)
        ? subgroup.tabs.map((tab, tabIndex) => ({ tab, tabIndex })).filter(({ tab }) => `${tab.title} ${tab.url}`.toLocaleLowerCase("pt-BR").includes(query))
        : subgroup.tabs.map((tab, tabIndex) => ({ tab, tabIndex }));
      if (query && !nameMatches && !subgroup.name.toLocaleLowerCase("pt-BR").includes(query) && !matchedTabs.length) continue;
      const mission = el("section", "subgroup-card");
      const missionHead = el("div", "subgroup-header");
      const name = el("div", "subgroup-name");
      name.append(el("span", "subgroup-glyph", "◆"), el("strong", "", subgroup.name), el("span", "subgroup-count", `${subgroup.tabs.length} ${subgroup.tabs.length === 1 ? "site" : "sites"}`));
      missionHead.append(name);
      if (view !== "trash") {
        const buttons = el("div", "subgroup-actions");
        const openActions = el("div", "subgroup-open-actions");
        const openHere = actionButton("Nesta janela", "tabs-action tabs-action-primary", async () => {
            const result = await send({ type: "restoreSubgroup", sessionId: group.id, subgroupId: subgroup.id, inCurrentWindow: true });
            notify(`${result.restored} ${result.restored === 1 ? "site aberto" : "sites abertos"} em um grupo nesta janela.`);
          }, !subgroup.tabs.length);
        const openNew = actionButton("Nova janela", "tabs-action", async () => {
            const result = await send({ type: "restoreSubgroup", sessionId: group.id, subgroupId: subgroup.id });
            notify(`${result.restored} ${result.restored === 1 ? "site aberto" : "sites abertos"} em um grupo na nova janela.`);
          }, !subgroup.tabs.length);
        openHere.setAttribute("aria-label", `Abrir ${subgroup.name} nesta janela do Chrome`);
        openNew.setAttribute("aria-label", `Abrir ${subgroup.name} em nova janela do Chrome`);
        openActions.append(el("span", "subgroup-open-label", "ABRIR NO CHROME"), openHere, openNew);
        const manageActions = el("div", "subgroup-manage-actions");
        manageActions.append(
          actionButton("Adicionar site", "tabs-action", async () => openAddLink(group, subgroup.id)),
          actionButton("Renomear", "tabs-action", async () => openSubgroupEntity("rename-subgroup", group, subgroup)),
          actionButton("Excluir", "tabs-action", async () => {
            if (subgroup.tabs.length) { notify("Mova os sites antes de excluir o subgrupo.", true); return; }
            setOrganizerState(await send({ type: "deleteSubgroup", groupId: group.id, subgroupId: subgroup.id }));
            render();
            notify("Subgrupo vazio excluído.");
          })
        );
        buttons.append(openActions, manageActions);
        missionHead.append(buttons);
      }
      mission.append(missionHead);
      if (subgroup.note) mission.append(el("p", "subgroup-note", subgroup.note));
      const links = el("ul", "tabs-link-list");
      for (const { tab, tabIndex } of matchedTabs) links.append(renderLinkRow(group, tab, tabIndex, null, subgroup.id));
      mission.append(links);
      if (!subgroup.tabs.length && view !== "trash") mission.append(el("p", "subgroup-empty", "Arraste um site para esta missão ou use Mover."));
      if (view !== "trash") dropTarget(mission, group.id, subgroup.id);
      collection.append(mission);
    }
    card.append(collection);
  }
  if (view !== "trash" && group.subgroups.length) {
    const baseDrop = el("div", "subgroup-base-drop", "Solte aqui para tirar um site do subgrupo");
    dropTarget(baseDrop, group.id);
    card.append(baseDrop);
  }
  if (!tabCount) card.append(el("p", "tabs-group-empty", "Grupo vazio. Adicione um site ou mova um link para cá."));
  return card;
}

function render() {
  if (!state) return;
  if (view.startsWith("folder:") && !state.folders.some(folder => folder.id === view.slice(7))) view = "all";
  $("#all-count").textContent = state.sessions.length;
  $("#unfiled-count").textContent = state.sessions.filter(group => !group.folderId).length;
  $("#trash-count").textContent = state.trash.length;
  for (const key of ["all", "unfiled", "trash"]) {
    const button = $(`#view-${key}`);
    button.classList.toggle("active", key === view);
    if (key === view) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  renderFolders();
  const folder = state.folders.find(item => view === `folder:${item.id}`);
  const headings = { all: "Todos os grupos", unfiled: "Sem pasta", trash: "Lixeira" };
  $("#view-heading").textContent = folder?.name || headings[view];
  $("#view-description").textContent = view === "trash"
    ? "Recupere um grupo ou exclua-o definitivamente."
    : folder ? "Missões e subgrupos nesta pasta." : "Crie subgrupos e arraste sites para organizar cada missão.";
  $("#tabs-save").hidden = view === "trash";
  $("#create-group").hidden = view === "trash";
  const query = $("#tabs-search").value.trim().toLocaleLowerCase("pt-BR");
  const source = view === "trash" ? state.trash : view === "unfiled"
    ? state.sessions.filter(group => !group.folderId) : folder
      ? state.sessions.filter(group => group.folderId === folder.id) : state.sessions;
  const matches = source.filter(group =>
    group.name.toLocaleLowerCase("pt-BR").includes(query) ||
    folderName(group.folderId).toLocaleLowerCase("pt-BR").includes(query) ||
    group.windows.some(window => window.tabs.some(tab => `${tab.title} ${tab.url}`.toLocaleLowerCase("pt-BR").includes(query))) ||
    group.subgroups.some(subgroup => subgroup.name.toLocaleLowerCase("pt-BR").includes(query) || subgroup.tabs.some(tab => `${tab.title} ${tab.url}`.toLocaleLowerCase("pt-BR").includes(query)))
  );
  $("#tabs-list").replaceChildren(...matches.map(group => renderGroup(group, query)));
  $("#tabs-empty").hidden = matches.length > 0;
  $("#empty-heading").textContent = query ? "Nenhum resultado" : view === "trash" ? "A lixeira está vazia" : "Nenhum grupo aqui";
  $("#empty-description").textContent = query ? "Tente outro nome ou endereço." : view === "trash" ? "Os grupos removidos aparecerão aqui." : "Crie um grupo ou salve suas abas para começar.";
}

async function capture(closeTabs) {
  const input = $("#tabs-session-name");
  if (!input.reportValidity()) return;
  const buttons = [$("#tabs-save-close"), $("#tabs-save-keep")];
  buttons.forEach(button => button.disabled = true);
  try {
    const result = await send({ type: "capture", name: input.value, closeTabs });
    setOrganizerState(await send({ type: "getState" }));
    $("#tabs-save-dialog").close();
    view = "all";
    $("#tabs-search").value = "";
    render();
    notify(`${result.saved} ${result.saved === 1 ? "aba salva" : "abas salvas"}${closeTabs ? `; ${result.closed} fechadas` : ""}.`);
  } catch (error) { notify(error.message, true); }
  finally { buttons.forEach(button => button.disabled = false); }
}

document.addEventListener("DOMContentLoaded", async () => {
  $("#view-all").addEventListener("click", () => setView("all"));
  $("#view-unfiled").addEventListener("click", () => setView("unfiled"));
  $("#view-trash").addEventListener("click", () => setView("trash"));
  $("#create-folder").addEventListener("click", () => openEntity("create-folder"));
  $("#create-group").addEventListener("click", () => openEntity("create-group"));
  $("#tabs-search").addEventListener("input", render);
  $("#tabs-save-form").addEventListener("submit", event => event.preventDefault());
  $("#tabs-save").addEventListener("click", () => {
    $("#tabs-session-name").value = `Estudos de ${new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(new Date())}`;
    $("#tabs-save-dialog .dialog-status").textContent = "";
    $("#tabs-save-dialog").showModal();
  });
  $("#tabs-save-close").addEventListener("click", () => capture(true));
  $("#tabs-save-keep").addEventListener("click", () => capture(false));
  document.querySelectorAll(".close-dialog").forEach(button => button.addEventListener("click", () => button.closest("dialog").close()));
  $("#move-link-target").addEventListener("change", toggleNewGroup);
  $("#entity-form").addEventListener("submit", async event => {
    event.preventDefault();
    const name = $("#entity-name").value;
    const types = {
      "create-folder": { type: "createFolder", name },
      "rename-folder": { type: "renameFolder", id: entityId, name },
      "create-group": { type: "createGroup", name, folderId: $("#entity-folder").value || null },
      "rename-group": { type: "renameGroup", id: entityId, name },
      "create-subgroup": { type: "createSubgroup", groupId: entityGroupId, name, note: $("#entity-note").value },
      "rename-subgroup": { type: "renameSubgroup", groupId: entityGroupId, subgroupId: entityId, name, note: $("#entity-note").value }
    };
    try {
      const result = await send(types[entityMode]);
      setOrganizerState(result.state || result);
      if (entityMode === "create-folder") view = `folder:${result.folderId}`;
      $("#entity-dialog").close();
      render();
      notify(entityMode.includes("folder") ? "Pasta salva." : entityMode.includes("subgroup") ? "Subgrupo salvo." : "Grupo salvo.");
    } catch (error) { notify(error.message, true); }
  });
  $("#move-link-form").addEventListener("submit", async event => {
    event.preventDefault();
    try {
      const selected = $("#move-link-target").value;
      const [, groupId, subgroupId] = selected.startsWith("subgroup:") ? selected.split(":") : [];
      const targetGroupId = groupId || (selected.startsWith("group:") ? selected.slice(6) : selected);
      const result = await send({ type: "moveLink", ...movingLink, targetGroupId, targetSubgroupId: subgroupId || null, newGroupName: $("#move-new-group-name").value });
      setOrganizerState(result.state);
      $("#move-link-dialog").close();
      view = "all";
      $("#tabs-search").value = "";
      render();
      notify("Site movido para o grupo escolhido.");
    } catch (error) { notify(error.message, true); }
  });
  $("#add-link-form").addEventListener("submit", async event => {
    event.preventDefault();
    try {
      setOrganizerState(await send({ type: "addLinkToGroup", ...addingToGroup, title: $("#add-link-title").value, url: $("#add-link-url").value }));
      $("#add-link-dialog").close();
      $("#tabs-search").value = "";
      render();
      notify("Site adicionado ao grupo.");
    } catch (error) { notify(error.message, true); }
  });
  try { setOrganizerState(await send({ type: "getState" })); render(); }
  catch (error) { notify(error.message, true); }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.flowneo_data?.newValue) { setOrganizerState(changes.flowneo_data.newValue); render(); }
  });
});
