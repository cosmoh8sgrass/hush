/**
 * One line on the terminal that shows what the engine is doing. Written to stderr, and only
 * when stderr is a terminal, so a pipe or the slicer's log never sees it.
 */
export function progressLine(enabled: boolean): { update: (fraction: number, stage: string) => void; clear: () => void } {
  const active = enabled && process.stderr.isTTY === true;
  let last = '';
  return {
    update(fraction, stage) {
      if (!active) return;
      const text = `${stage} ${Math.round(fraction * 100)} %`;
      if (text === last) return;
      last = text;
      process.stderr.write(`\r\u001b[K${text}`);
    },
    clear() {
      if (active && last !== '') process.stderr.write('\r\u001b[K');
      last = '';
    },
  };
}

/** The same line for work that has steps and no percentage. */
export function stepLine(enabled: boolean): { update: (text: string) => void; clear: () => void } {
  const active = enabled && process.stderr.isTTY === true;
  return {
    update(text) {
      if (active) process.stderr.write(`\r\u001b[K${text}…`);
    },
    clear() {
      if (active) process.stderr.write('\r\u001b[K');
    },
  };
}
