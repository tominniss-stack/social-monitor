/**
 * Tiny global notification bus (no dependency). `toast()` can be called from any
 * client code; `<Toaster />` in the root layout renders the messages.
 */
export type ToastKind = 'error' | 'success' | 'info';

export interface ToastDetail {
  id: string;
  message: string;
  kind: ToastKind;
  /** Sticky toasts stay until dismissed (e.g. "no workspace access"). */
  sticky?: boolean;
}

export const TOAST_EVENT = 'sm:toast';

export function toast(message: string, kind: ToastKind = 'error', opts: { sticky?: boolean; id?: string } = {}): void {
  if (typeof window === 'undefined') return;
  const detail: ToastDetail = { id: opts.id ?? `${kind}:${message}`, message, kind, sticky: opts.sticky };
  window.dispatchEvent(new CustomEvent<ToastDetail>(TOAST_EVENT, { detail }));
}
