// Jednoduchý toast: modulový stav + hook, aby `pasteImage` nemusela poznať React.
import { useSyncExternalStore } from 'react';

let current = null;
let timer = null;
const listeners = new Set();

function emit() {
  listeners.forEach((l) => l());
}

export function showToast(message, ms = 1500) {
  current = { message, id: Date.now() };
  emit();
  clearTimeout(timer);
  timer = setTimeout(() => {
    current = null;
    emit();
  }, ms);
}

export function useToast() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
