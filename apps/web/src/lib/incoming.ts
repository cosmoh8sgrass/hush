/** Print files that come from outside the page: a double click in the file manager, or another app's share menu. */

interface LaunchQueue {
  setConsumer(consumer: (launch: { files: readonly FileSystemFileHandle[] }) => void): void;
}

/** Files the installed app is opened with. Browsers without the launch queue never call. */
export function onOpenedWith(take: (files: File[]) => void): void {
  const queue = (window as { launchQueue?: LaunchQueue }).launchQueue;
  queue?.setConsumer(({ files }) => {
    if (files.length > 0) void Promise.all(files.map((handle) => handle.getFile())).then(take, () => {});
  });
}

/** Where the service worker (`build/sw.js`) leaves files that were shared with the app. */
const SHARED = 'shared-files';

/** The files that were shared, once. */
export async function takeShared(): Promise<File[]> {
  const cache = await caches.open(SHARED);
  const files = await Promise.all(
    (await cache.keys()).map(async (request) => {
      const response = (await cache.match(request)) as Response;
      return new File([await response.blob()], decodeURIComponent(new URL(request.url).pathname.split('/').pop() as string));
    }),
  );
  await caches.delete(SHARED);
  return files;
}
