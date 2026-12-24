"use strict";

const manager = document.querySelector("#listening-manager");
const systemColor = window.matchMedia?.("(prefers-color-scheme: dark)");
window.addEventListener("message", event => {
  if (event.source !== manager.contentWindow || !event.data) return;
  if (event.data.type === "listening-manager-fixture" && event.data.value?.current) {
    globalThis.ListeningFixture?.receive(event.data.value);
    return;
  }
  if (event.data.type !== "listening-manager-height") return;
  const height = event.data.height;
  if (Number.isFinite(height) && height > 0 && height < 5000) manager.style.height = Math.ceil(height) + "px";
});

function alignManagerTheme() {
  const host = document.documentElement;
  const scheme = host.dataset.userColorScheme || (systemColor?.matches ? "dark" : "light");
  const hostStyle = getComputedStyle(host);
  const colors = Object.fromEntries(Object.entries({
    "--preview-surface":"--board-bg-color","--preview-ink":"--post-text-color",
    "--preview-line":"--line-color","--preview-accent":"--link-hover-color","--preview-soft":"--link-hover-bg-color"
  }).map(([target,source])=>[target,hostStyle.getPropertyValue(source).trim()]));
  manager.contentWindow?.postMessage({type:"listening-manager-theme",scheme,colors}, location.origin==="null" ? "*" : location.origin);
}
manager.addEventListener("load", () => {
  const returns = manager.contentDocument?.querySelectorAll("#preview-admin-return, [data-stats-return]") || [];
  for (const returnLink of returns) {
    if (!manager.dataset.statsPath) continue;
    returnLink.href = manager.dataset.statsPath;
    returnLink.addEventListener("click", event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      window.location.assign(returnLink.href);
    });
  }
  alignManagerTheme();
});
new MutationObserver(alignManagerTheme).observe(document.documentElement,{attributes:true,attributeFilter:["data-user-color-scheme"]});
systemColor?.addEventListener("change",alignManagerTheme);
