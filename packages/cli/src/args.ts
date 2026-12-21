import { UsageError } from './errors.js';

export interface OptionSpec {
  /** Options that take no value, by long name without the dashes. */
  flags: readonly string[];
  /** Options that take a value. */
  values: readonly string[];
  /** Short forms, e.g. `{ o: 'output' }`. */
  short?: Readonly<Record<string, string>>;
}

export interface ParsedArgs {
  flags: Set<string>;
  values: Map<string, string>;
  positionals: string[];
}

/**
 * Read a command line. Options may come before or after the file, which matters for the
 * slicer: it adds the G-code path as the last argument of whatever command it was given.
 * `--name value` and `--name=value` both work; `--` ends the options.
 */
export function parseArgs(argv: readonly string[], spec: OptionSpec): ParsedArgs {
  const flags = new Set<string>();
  const values = new Map<string, string>();
  const positionals: string[] = [];

  const setValue = (name: string, shown: string, value: string): void => {
    if (values.has(name)) throw new UsageError(`${shown} is given twice.`);
    values.set(name, value);
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    // A lone "-" and anything without a leading dash is a file name.
    if (!arg.startsWith('-') || arg === '-') {
      positionals.push(arg);
      continue;
    }

    let name: string;
    let inline: string | undefined;
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      name = eq < 0 ? arg.slice(2) : arg.slice(2, eq);
      inline = eq < 0 ? undefined : arg.slice(eq + 1);
    } else {
      const long = arg.length === 2 ? spec.short?.[arg.slice(1)] : undefined;
      if (long === undefined) throw new UsageError(`Unknown option ${arg}.`);
      name = long;
    }
    const shown = arg.startsWith('--') ? `--${name}` : arg;

    if (spec.flags.includes(name)) {
      if (inline !== undefined) throw new UsageError(`${shown} does not take a value.`);
      flags.add(name);
    } else if (spec.values.includes(name)) {
      if (inline !== undefined) {
        setValue(name, shown, inline);
      } else {
        const next = argv[i + 1];
        if (next === undefined) throw new UsageError(`${shown} needs a value.`);
        setValue(name, shown, next);
        i++;
      }
    } else {
      throw new UsageError(`Unknown option ${shown}.`);
    }
  }
  return { flags, values, positionals };
}
