import { afterEach, expect, it, vi } from "vitest";
import { closeWorkerChat } from "./chat";
afterEach(() => vi.useRealTimers());
function fixture(collapsed = false) {
  const button = { click: vi.fn(), getAttribute: () => null };
  const chat = {
    hidden: false,
    hasAttribute: () => collapsed,
    querySelector: () => button,
  };
  const root = { querySelector: vi.fn().mockReturnValue(chat) };
  return { button, root: root as unknown as ParentNode };
}
it("closes through the native toggle exactly once", () => {
  vi.useFakeTimers();
  const { root, button } = fixture();
  closeWorkerChat(root);
  vi.runAllTimers();
  expect(button.click).toHaveBeenCalledOnce();
});
it("never reopens collapsed chat", () => {
  vi.useFakeTimers();
  const { root, button } = fixture(true);
  closeWorkerChat(root);
  vi.runAllTimers();
  expect(button.click).not.toHaveBeenCalled();
});
it("handles delayed and absent chat with bounded checks and cancellation", () => {
  vi.useFakeTimers();
  const { root, button } = fixture();
  vi.mocked(root.querySelector).mockReturnValueOnce(null);
  closeWorkerChat(root);
  vi.advanceTimersByTime(1000);
  expect(button.click).toHaveBeenCalledOnce();
  const absent = { querySelector: vi.fn().mockReturnValue(null) };
  const cancel = closeWorkerChat(absent as unknown as ParentNode);
  cancel();
  vi.runAllTimers();
  expect(absent.querySelector).toHaveBeenCalledOnce();
});
