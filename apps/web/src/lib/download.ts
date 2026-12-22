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
