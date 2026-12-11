// True inside the Tauri desktop app (MSP-2.0-Desktop-App), which shares this
// file through its sync. Web-only features use it to stay out of the app's UI:
// the app has no same-origin /api, and its editor is a deep fork.
export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && ('__TAURI__' in window || '__TAURI_INTERNALS__' in window);
}
