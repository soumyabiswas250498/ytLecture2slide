// Mute media when running inside the extension's hidden offscreen iframe
const isExtensionFrame =
  window.self !== window.top &&
  (location.ancestorOrigins?.[0]?.startsWith("chrome-extension://") ||
    location.search.includes("yt_poc_frame=1"));

if (isExtensionFrame) {
  const muteAll = () => {
    for (const el of document.querySelectorAll("video, audio")) {
      const media = el as HTMLMediaElement;
      if (!media.muted) media.muted = true;
      if (media.volume !== 0) media.volume = 0;
    }
  };

  muteAll();
  const observer = new MutationObserver(muteAll);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("playing", muteAll, true);
  window.addEventListener("volumechange", muteAll, true);
  setInterval(muteAll, 250);
}
