const $ = selector => document.querySelector(selector);
const send = async message => {
  const result = await chrome.runtime.sendMessage(message);
  if (!result?.ok) throw new Error(result?.error || "Não foi possível concluir a ação.");
  return result.data;
};

let state;
let editingShortcutId = null;
let editingShortcutKind = "site";
let toastTimer;
const SEARCH_URLS = {
  google: "https://www.google.com/search?q=",
  bing: "https://www.bing.com/search?q=",
  duckduckgo: "https://duckduckgo.com/?q=",
  brave: "https://search.brave.com/search?q="
};
const QUICK_SEARCH_URLS = {
  youtube: { home: "https://www.youtube.com/", search: "https://www.youtube.com/results?search_query=" },
  images: { home: "https://images.google.com/", search: "https://www.google.com/search?tbm=isch&q=" },
  reddit: { home: "https://www.reddit.com/", search: "https://www.reddit.com/search/?q=" }
};

function quickSearchUrl(destination, query) {
  const target = QUICK_SEARCH_URLS[destination];
  if (!target) return null;
  const term = typeof query === "string" ? query.trim() : "";
  return term ? target.search + encodeURIComponent(term) : target.home;
}

function notify(message, error = false) {
  const openDialog = document.querySelector("dialog[open]");
  const inline = openDialog?.querySelector(".dialog-status");
  if (inline) {
    inline.textContent = message;
    inline.classList.toggle("error", error);
    return;
  }
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.toggle("error", error);
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 4800);
}

function defaultName() {
  return `Estudos de ${new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(new Date())}`;
}

function el(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}

function renderShortcuts() {
  const list = $("#shortcuts-list");
  list.replaceChildren();
  $("#shortcuts-empty").hidden = state.shortcuts.length !== 0;
  for (const [index, shortcut] of state.shortcuts.entries()) {
    const item = el("div", "shortcut");
    const icon = el("div", "shortcut-icon", shortcut.title.charAt(0).toUpperCase());
    icon.setAttribute("aria-hidden", "true");
    const link = el("a", "shortcut-main");
    link.href = shortcut.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.append(el("strong", "", shortcut.title), el("small", "", new URL(shortcut.url).hostname));
    const edit = el("button", "mini-button", "✎");
    edit.type = "button";
    edit.title = `Editar ${shortcut.title}`;
    edit.setAttribute("aria-label", edit.title);
    edit.addEventListener("click", () => openShortcutDialog(shortcut));
    const up = el("button", "mini-button", "↑");
    up.type = "button";
    up.title = `Mover ${shortcut.title} para cima`;
    up.setAttribute("aria-label", up.title);
    up.disabled = index === 0;
    up.addEventListener("click", () => moveShortcut(shortcut.id, "up"));
    const down = el("button", "mini-button", "↓");
    down.type = "button";
    down.title = `Mover ${shortcut.title} para baixo`;
    down.setAttribute("aria-label", down.title);
    down.disabled = index === state.shortcuts.length - 1;
    down.addEventListener("click", () => moveShortcut(shortcut.id, "down"));
    const remove = el("button", "mini-button", "×");
    remove.type = "button";
    remove.title = `Remover ${shortcut.title}`;
    remove.setAttribute("aria-label", remove.title);
    remove.addEventListener("click", async () => {
      if (!confirm(`Remover o atalho “${shortcut.title}”?`)) return;
      try { state = await send({ type: "deleteShortcut", id: shortcut.id }); render(); notify("Atalho removido."); }
      catch (error) { notify(error.message, true); }
    });
    item.append(icon, link, up, down, edit, remove);
    list.append(item);
  }
}

async function moveShortcut(id, direction) {
  try { state = await send({ type: "moveShortcut", id, direction }); renderShortcuts(); }
  catch (error) { notify(error.message, true); }
}

function renderAi() {
  const list = $("#ai-list");
  list.replaceChildren();
  $("#ai-empty").hidden = state.aiShortcuts.length !== 0;
  $("#add-ai").disabled = state.aiShortcuts.length >= 3;
  $("#add-ai").title = state.aiShortcuts.length >= 3 ? "Edite ou remova uma IA para escolher outra" : "Adicionar IA";
  for (const shortcut of state.aiShortcuts) {
    const item = el("div", "ai-item");
    const monogram = el("span", "ai-monogram", shortcut.title.charAt(0).toUpperCase());
    monogram.setAttribute("aria-hidden", "true");
    const link = el("a", "ai-link", shortcut.title);
    link.href = shortcut.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const edit = el("button", "mini-button", "✎");
    edit.type = "button";
    edit.setAttribute("aria-label", `Editar ${shortcut.title}`);
    edit.title = `Editar ${shortcut.title}`;
    edit.addEventListener("click", () => openShortcutDialog(shortcut, "ai"));
    const remove = el("button", "mini-button", "×");
    remove.type = "button";
    remove.setAttribute("aria-label", `Remover ${shortcut.title}`);
    remove.title = `Remover ${shortcut.title}`;
    remove.addEventListener("click", async () => {
      if (!confirm(`Remover “${shortcut.title}” da lista de IAs?`)) return;
      try { state = await send({ type: "deleteAiShortcut", id: shortcut.id }); render(); notify("IA removida."); }
      catch (error) { notify(error.message, true); }
    });
    item.append(monogram, link, edit, remove);
    list.append(item);
  }
}

function renderTabSummary() {
  const count = state.sessions.length;
  $("#tab-session-count").textContent = `${count} ${count === 1 ? "grupo" : "grupos"}`;
}

function renderSearchProvider() {
  const input = document.querySelector(`input[name="search-provider"][value="${state.searchProvider}"]`);
  if (input) input.checked = true;
}

function renderTheme() {
  document.body.dataset.palette = state.theme.palette;
  document.body.classList.toggle("has-background", Boolean(state.theme.image));
  if (state.theme.image) document.body.style.setProperty("--user-background", `url("${state.theme.image}")`);
  else document.body.style.removeProperty("--user-background");
  document.querySelectorAll("[data-palette-choice]").forEach(button => button.setAttribute("aria-pressed", button.dataset.paletteChoice === state.theme.palette ? "true" : "false"));
  $("#remove-background").disabled = !state.theme.image;
}

function render() { renderShortcuts(); renderAi(); renderTabSummary(); renderSearchProvider(); renderTheme(); }

function openShortcutDialog(shortcut = null, kind = "site") {
  editingShortcutId = shortcut?.id || null;
  editingShortcutKind = kind;
  $("#shortcut-dialog-title").textContent = kind === "ai" ? (shortcut ? "Editar IA" : "Adicionar IA") : (shortcut ? "Editar atalho" : "Adicionar atalho");
  $("#shortcut-title").value = shortcut?.title || "";
  $("#shortcut-url").value = shortcut?.url || "";
  $("#shortcut-dialog").showModal();
  $("#shortcut-dialog .dialog-status").textContent = "";
  $("#shortcut-title").focus();
}

async function capture(closeTabs) {
  const input = $("#session-name");
  if (!input.reportValidity()) return;
  const buttons = [$("#save-close"), $("#save-keep")];
  buttons.forEach(button => button.disabled = true);
  try {
    const result = await send({ type: "capture", name: input.value, closeTabs });
    state = await send({ type: "getState" });
    render();
    $("#save-dialog").close();
    let message = `${result.saved} ${result.saved === 1 ? "aba salva" : "abas salvas"}`;
    if (closeTabs) message += `; ${result.closed} fechadas`;
    if (result.skipped) message += `; ${result.skipped} ignoradas`;
    notify(`${message}.`);
  } catch (error) { notify(error.message, true); }
  finally { buttons.forEach(button => button.disabled = false); }
}

async function compressImage(file) {
  if (!(["image/png", "image/jpeg", "image/webp"].includes(file.type)) || file.size > 8000000) throw new Error("Escolha uma imagem PNG, JPG ou WebP de até 8 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    let scale = Math.min(1, 1920 / bitmap.width, 1080 / bitmap.height);
    for (let attempt = 0; attempt < 5; attempt++) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/webp", Math.max(.55, .82 - attempt * .07));
      if (data.length <= 2500000) return data;
      scale *= .75;
    }
    throw new Error("Não foi possível reduzir essa imagem para o fundo.");
  } finally { bitmap.close(); }
}

function startClock() {
  const update = () => { $("#clock").textContent = new Intl.DateTimeFormat("pt-BR", { weekday: "long", hour: "2-digit", minute: "2-digit" }).format(new Date()); };
  update();
  setInterval(update, 30000);
}

document.addEventListener("DOMContentLoaded", async () => {
  startClock();
  $("#save-form").addEventListener("submit", event => event.preventDefault());
  document.querySelectorAll(".close-dialog").forEach(button => button.addEventListener("click", () => button.closest("dialog").close()));
  $("#save-button").addEventListener("click", () => { $("#session-name").value = defaultName(); $("#save-dialog .dialog-status").textContent = ""; $("#save-dialog").showModal(); });
  $("#save-close").addEventListener("click", () => capture(true));
  $("#save-keep").addEventListener("click", () => capture(false));
  $("#add-shortcut").addEventListener("click", () => openShortcutDialog());
  $("#add-ai").addEventListener("click", () => openShortcutDialog(null, "ai"));
  $("#search-form").addEventListener("submit", event => {
    event.preventDefault();
    const query = $("#search-input").value.trim();
    if (!query) return;
    window.location.assign(SEARCH_URLS[state?.searchProvider || "google"] + encodeURIComponent(query));
  });
  document.querySelectorAll("[data-quick-search]").forEach(button => button.addEventListener("click", () => {
    const url = quickSearchUrl(button.dataset.quickSearch, $("#search-input").value);
    if (url) window.location.assign(url);
  }));
  $("#search-providers").addEventListener("change", async event => {
    if (event.target.name !== "search-provider") return;
    try { state = await send({ type: "setSearchProvider", provider: event.target.value }); renderSearchProvider(); }
    catch (error) { renderSearchProvider(); notify(error.message, true); }
  });
  $("#settings-button").addEventListener("click", () => { $("#settings-dialog .dialog-status").textContent = ""; $("#settings-dialog").showModal(); });
  $("#shortcut-form").addEventListener("submit", async event => {
    event.preventDefault();
    try {
      state = await send({ type: editingShortcutKind === "ai" ? "saveAiShortcut" : "saveShortcut", id: editingShortcutId, title: $("#shortcut-title").value, url: $("#shortcut-url").value });
      render();
      $("#shortcut-dialog").close();
      notify(editingShortcutKind === "ai" ? "IA salva." : "Atalho salvo.");
    } catch (error) { notify(error.message, true); }
  });
  document.querySelectorAll("[data-palette-choice]").forEach(button => button.addEventListener("click", async () => {
    try { state = await send({ type: "setPalette", palette: button.dataset.paletteChoice }); renderTheme(); }
    catch (error) { notify(error.message, true); }
  }));
  $("#choose-background").addEventListener("click", () => $("#background-input").click());
  $("#background-input").addEventListener("change", async event => {
    const file = event.target.files[0];
    if (!file) return;
    try { const image = await compressImage(file); state = await send({ type: "setBackground", image }); renderTheme(); notify("Imagem de fundo atualizada."); }
    catch (error) { notify(error.message, true); }
    finally { event.target.value = ""; }
  });
  $("#remove-background").addEventListener("click", async () => {
    try { state = await send({ type: "setBackground", image: null }); renderTheme(); notify("Imagem de fundo removida."); }
    catch (error) { notify(error.message, true); }
  });
  $("#export-button").addEventListener("click", async () => {
    try {
      const data = await send({ type: "getState" });
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = el("a");
      link.href = url;
      link.download = `flowneo-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      notify("Cópia de segurança exportada.");
    } catch (error) { notify(error.message, true); }
  });
  $("#import-button").addEventListener("click", () => $("#import-input").click());
  $("#import-input").addEventListener("change", async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (file.size > 8000000) throw new Error("O arquivo precisa ter no máximo 8 MB.");
      const data = JSON.parse(await file.text());
      if (!confirm("Importar esta cópia substituirá todas as sessões, atalhos e aparência atuais. Continuar?")) return;
      state = await send({ type: "importData", data });
      render();
      notify("Cópia de segurança importada.");
    } catch (error) { notify(error instanceof SyntaxError ? "O arquivo JSON não pôde ser lido." : error.message, true); }
    finally { event.target.value = ""; }
  });
  try { state = await send({ type: "getState" }); render(); }
  catch (error) { notify(error.message, true); }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.flowneo_data?.newValue) { state = changes.flowneo_data.newValue; render(); }
  });
});
