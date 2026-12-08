const send = async message => {
  const result = await chrome.runtime.sendMessage(message);
  if (!result?.ok) throw new Error(result?.error || "Não foi possível concluir a ação.");
  return result.data;
};

const nameInput = document.querySelector("#popup-session-name");
const status = document.querySelector("#popup-status");
const buttons = [document.querySelector("#popup-save-close"), document.querySelector("#popup-save-keep")];
nameInput.value = `Estudos de ${new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(new Date())}`;

async function capture(closeTabs) {
  if (!nameInput.reportValidity()) return;
  buttons.forEach(button => button.disabled = true);
  status.textContent = "Guardando abas…";
  status.classList.remove("error");
  try {
    const result = await send({ type: "capture", name: nameInput.value, closeTabs });
    let message = `${result.saved} ${result.saved === 1 ? "aba salva" : "abas salvas"}`;
    if (closeTabs) message += `; ${result.closed} fechadas`;
    if (result.skipped) message += `; ${result.skipped} ignoradas`;
    status.textContent = `${message}.`;
  } catch (error) {
    status.textContent = error.message;
    status.classList.add("error");
  } finally {
    buttons.forEach(button => button.disabled = false);
  }
}

buttons[0].addEventListener("click", () => capture(true));
buttons[1].addEventListener("click", () => capture(false));
document.querySelector("#open-home").addEventListener("click", async () => {
  await chrome.tabs.create({ url: chrome.runtime.getURL("newtab.html") });
  window.close();
});
document.querySelector("#open-dashboard").addEventListener("click", async () => {
  await chrome.tabs.create({ url: chrome.runtime.getURL("tabs.html") });
  window.close();
});
