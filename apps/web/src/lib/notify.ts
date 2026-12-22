/** Whether the owner can still be asked. */
export const canAskToTell = (): boolean => 'Notification' in globalThis && Notification.permission === 'default';

/** A word on the desktop, for an owner who said yes to it and is looking at another window. */
export function tell(title: string, body: string): void {
  if (!('Notification' in globalThis) || Notification.permission !== 'granted' || document.hasFocus()) return;
  const note = new Notification(title, { body, icon: new URL('./icon-192.png', document.baseURI).href });
  note.onclick = () => {
    window.focus();
    note.close();
  };
}
