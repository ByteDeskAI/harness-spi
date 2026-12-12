import '@testing-library/jest-dom/vitest';

if (typeof window !== 'undefined' && typeof window.scrollTo !== 'function') {
  window.scrollTo = () => {};
} else if (typeof window !== 'undefined') {
  window.scrollTo = () => {};
}

// jsdom exposes HTMLDialogElement but omits the native open/close methods.
if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function (): void {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (): void {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
}
