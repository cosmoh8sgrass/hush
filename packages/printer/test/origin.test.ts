import { describe, expect, it } from 'vitest';
import { isHomeHost, originProblem } from '../src/index.js';

describe('where the page may talk to a printer', () => {
  it.each(['localhost', '127.0.0.1', '10.0.0.7', '172.16.0.2', '172.31.9.9', '192.168.1.20', '169.254.3.4', 'nas', 'nas.local', 'nas.lan', 'pi.home.arpa'])('takes %s for a place at home', (host) => {
    expect(isHomeHost(host)).toBe(true);
  });

  it.each(['u1-hush.example.workers.dev', 'local.example.com', '8.8.8.8', '172.32.0.1', '100.64.1.2', '11.0.0.1', '192.169.1.1', '10.example.com', '[2001:db8::1]', ''])('does not take "%s" for one', (host) => {
    expect(isHomeHost(host)).toBe(false);
  });

  it('says how to open the page when the printer or the browser would refuse it', () => {
    expect(originProblem('http://192.168.1.20:4874')).toBeNull();
    expect(originProblem('http://nas.local:4874')).toBe('The printer does not answer a page that was opened as nas.local:4874. Open this page by the number address of the computer that runs Hush, such as http://192.168.1.20:4874.');
    expect(originProblem('https://nas.local')).toContain('Open this page with http');
  });
});
