import { describe } from 'vitest';
import { corpusTests, samplePrintTests } from './corpus-files.js';

describe('corpus', () => {
  samplePrintTests();
  corpusTests(0);
});
