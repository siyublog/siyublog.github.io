"use strict";

(() => {
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const channel = local && typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("listening-private-preview-v1") : null;
  let latest = null;
  let receiver = null;
  let receivedRevision = 0;

  function send() {
    if (latest) channel?.postMessage({type:"saved-archive", ...latest});
  }
  channel?.addEventListener("message", event => {
    const message = event.data;
    if (message?.type === "request-saved-archive") { send(); return; }
    if (message?.type !== "saved-archive" || !receiver ||
        !Number.isSafeInteger(message.revision) || message.revision <= receivedRevision ||
        message.daily?.format !== "listening-daily") return;
    receivedRevision = message.revision;
    receiver(message);
  });

  globalThis.ListeningPreviewSync = {
    saved(entry) {
      if (!channel) return;
      latest = {revision:entry.revision, daily:ListeningPublicData.create(entry.archive,entry.revision)};
      send();
    },
    receive(callback) {
      receiver = callback;
      channel?.postMessage({type:"request-saved-archive"});
    },
    clear() { latest = null; }
  };
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && receiver) channel?.postMessage({type:"request-saved-archive"});
  });
})();
