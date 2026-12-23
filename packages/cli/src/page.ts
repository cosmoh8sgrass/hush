import { createHash } from 'node:crypto';
import tokens from '../../../apps/web/src/styles/tokens.css' with { type: 'text' };

/**
 * Pages the command line makes itself: the report file and the relay's status page. They wear the
 * web app's colours, straight from its design tokens, and carry everything inside. The app's fonts
 * are files next to it, so here the system's own fonts take their place.
 */

const TOKENS = tokens.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@font-face\s*\{[^}]*\}/g, '').replace(/\n\s*\n+/g, '\n').trim();

const BASE = `
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 var(--font-sans);-webkit-text-size-adjust:100%}
main{max-width:var(--page-narrow);margin:0 auto;padding:32px 20px 48px}
h1{font-size:1.75rem;line-height:1.2;margin:0 0 8px;overflow-wrap:anywhere}
h2{font-size:1.2rem;line-height:1.3;margin:32px 0 8px;overflow-wrap:anywhere}
p{margin:8px 0}
a{color:var(--accent)}
a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
code{font-family:var(--font-mono);font-size:.92em;overflow-wrap:anywhere}
.quiet{color:var(--text-2)}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{text-align:left;vertical-align:top;padding:8px 12px 8px 0;border-bottom:1px solid var(--border)}
th{color:var(--text-2);font-weight:500}
`;

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Only the page's own script may run, and it may only ask the program that served it. */
const allowed = (script: string): string => (script === '' ? '' : `; script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'; connect-src 'self'`);

/** `body` is HTML; the title is plain text. */
export function page(title: string, body: string, css = '', script = ''): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:${allowed(script)}">
<title>${escapeHtml(title)}</title>
<style>
${TOKENS}
${BASE}${css}</style>
</head>
<body>
<main>
${body}
</main>
${script === '' ? '' : `<script>${script}</script>\n`}</body>
</html>
`;
}
