#!/usr/bin/env bun
// The entry stays one import long. When it imported the error classes itself, Bun's bundler
// (1.3.4 and 1.4.5) emitted errors.ts twice, `instanceof` failed in the release files and every
// usage error came out as a bug report. The tests run against the built files and catch a return.
import { main } from './cli.js';

main(process.argv.slice(2));
