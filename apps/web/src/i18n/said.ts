import type { ToolTexts } from './tool/en';
import { en } from './tool/en';

/** Something the page itself has to say, kept so that it can still be said in another language. */
export class PageError extends Error {
  constructor(readonly say: (t: ToolTexts) => string) {
    super(say(en));
    this.name = 'PageError';
  }
}
