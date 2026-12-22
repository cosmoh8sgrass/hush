/**
 * On Windows, a program started by a double click, or by a file dropped on it, gets a console window
 * of its own that closes the moment the program ends, with everything it said.
 */

/** Whether nothing but this program uses its console, so the window goes when the program does. */
async function ownWindow(): Promise<boolean> {
  if (process.platform !== 'win32' || process.versions['bun'] === undefined) return false;
  try {
    const { dlopen, ptr } = await import('bun:ffi');
    const kernel = dlopen('kernel32.dll', {
      GetConsoleProcessList: { args: ['ptr', 'u32'], returns: 'u32' },
      GetConsoleWindow: { args: [], returns: 'u64' },
    });
    const { GetConsoleProcessList, GetConsoleWindow } = kernel.symbols;
    // A program that starts Hush without a window has nobody to press a key.
    const own = GetConsoleWindow() !== 0n && GetConsoleProcessList(ptr(new Uint32Array(4)), 4) === 1;
    kernel.close();
    return own;
  } catch {
    // Without an answer the window closes as it always did.
    return false;
  }
}

/**
 * Wait for Enter when the window would close too soon: when asked to, or when Hush was started with
 * nothing but files, which is what a double click or a drop does. A program that starts Hush with
 * options, like the slicer, is never kept waiting.
 */
export async function keepWindow(asked: boolean, argv: readonly string[]): Promise<void> {
  if (process.stdin.isTTY !== true || process.stdout.isTTY !== true || process.env['SLIC3R_PP_HOST'] !== undefined) return;
  if (!asked && (argv.some((arg) => arg.startsWith('-')) || !(await ownWindow()))) return;
  process.stdout.write('\nPress Enter to close this window.');
  await new Promise<void>((resolve) => process.stdin.once('data', () => resolve()));
  process.stdin.pause();
}
