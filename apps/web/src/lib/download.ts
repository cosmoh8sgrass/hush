/** Offers a picture to the apps of a phone, or saves it where there is no such menu. */
export async function shareOrSave(blob: Blob, fileName: string, text: string): Promise<void> {
  const file = new File([blob], fileName, { type: blob.type });
  // On a computer people look for a file, not for a share menu.
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      return await navigator.share({ files: [file], text });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
    }
  }
  saveBlob(blob, fileName);
}

/** `name` is without its ending. */
export const saveCalendar = (entries: string, name: string): void => saveBlob(new Blob([entries], { type: 'text/calendar' }), `${name}.ics`);

/** Hand a file to the browser's download. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Revoked on a later task, once the browser has started the download. The URL would otherwise pin the file in memory.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
