/** Action opens a durable extension page; imported state never enters background. */
const api = (globalThis as typeof globalThis & { browser: {
  browserAction: { onClicked: { addListener(listener: () => void): void } };
  runtime: { getURL(path: string): string };
  tabs: { create(options: { url: string }): Promise<unknown> };
} }).browser;
api.browserAction.onClicked.addListener(() => {
  void api.tabs.create({ url: api.runtime.getURL('ui/index.html') }).catch(() => {
    // Do not log imported/browser data. Another action click can retry opening.
  });
});
