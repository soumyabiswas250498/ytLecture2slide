// Called only by preparation in an extension-owned worker tab. Bounded delayed
// checks handle YouTube's lazy chat mount without observing the entire page.
export function closeWorkerChat(root: ParentNode = document): () => void {
  let stopped = false;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const cancel = () => {
    stopped = true;
    timers.forEach(clearTimeout);
  };
  const close = () => {
    if (stopped) return;
    const chat = root.querySelector<HTMLElement>("ytd-live-chat-frame");
    if (!chat || chat.hasAttribute("collapsed") || chat.hidden) return;
    // The containing page owns this toggle; never reach into the chat iframe.
    const button = chat.querySelector<HTMLElement>("#show-hide-button button");
    if (!button || button.getAttribute("aria-expanded") === "false") return;
    button.click();
    cancel();
  };
  close();
  if (!stopped) {
    for (const delay of [1000, 3000, 8000]) {
      timers.push(setTimeout(close, delay));
    }
  }
  return cancel;
}
