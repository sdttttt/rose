import { describe, expect, it } from 'vitest';
import { loadProject, startDevServer } from '../src';
import { createTempProject, manifestOf } from './helpers';

describe('startDevServer', () => {
  it(
    'serves the page with the manifest title and the generated entry',
    { timeout: 120_000 },
    async () => {
      const dir = await createTempProject({
        'game.json': manifestOf({ title: '开发服务器' }),
        'story/scenes/main.json': '[{ "op": "end" }]',
        'assets/images/bg.svg': '<svg/>',
      });
      const project = await loadProject(dir);
      const server = await startDevServer(project, { port: 0 });
      try {
        const url = server.resolvedUrls?.local[0];
        if (!url) throw new Error('dev server did not resolve a local url');

        const html = await fetch(url).then((response) => response.text());
        expect(html).toContain('<title>开发服务器</title>');
        expect(html).toContain('/entry.ts');

        const entry = await fetch(new URL('entry.ts', url)).then((response) => response.text());
        expect(entry).toContain('virtual:rose-entry');
      } finally {
        await server.close();
      }
    },
  );
});
