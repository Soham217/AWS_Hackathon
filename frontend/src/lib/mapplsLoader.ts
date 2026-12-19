/**
 * Waits for the Mappls SDK global (`window.mappls`) to be available.
 * The SDK script in index.html loads asynchronously, so React components
 * must wait before calling `new mappls.Map(...)`.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    mappls: any;
  }
}

export function mapplsReady(): Promise<void> {
  return new Promise((resolve) => {
    if (window.mappls) { resolve(); return; }
    const interval = setInterval(() => {
      if (window.mappls) { clearInterval(interval); resolve(); }
    }, 50);
  });
}
