// Windows engine fixtures are synthetic files, not real host installations.
// Keep native path/fs semantics, but explicitly select the Windows catalog.
// Node test files run in isolated processes; only the relevant sequential
// tests override the flag and restore it even if an assertion throws.
export function useWindowsCatalog(t) {
  if (process.platform === 'win32') return;
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...descriptor, value: 'win32' });
  t.after(() => Object.defineProperty(process, 'platform', descriptor));
}
