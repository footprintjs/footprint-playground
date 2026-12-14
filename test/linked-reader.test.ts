import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveConfig } from 'vite';
import { expect, it } from 'vitest';
import config from '../vite.config';

it('resolves linked engine and UI imports through the same reader as the app', async () => {
  // A linked sibling can have its own development copy of Foottrace.
  const root = mkdtempSync(join(tmpdir(), 'playground-reader-'));
  try {
    const projects = ['app', 'footPrint', 'explainable-ui'];
    for (const project of projects) {
      const dir = join(root, project, 'node_modules', 'foottrace');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(root, project, 'index.js'), 'export {};');
      writeFileSync(join(dir, 'package.json'), JSON.stringify({
        name: 'foottrace', exports: { '.': './index.js', './cause': './cause.js' },
      }));
      for (const entry of ['index', 'cause']) writeFileSync(join(dir, entry + '.js'), 'export {};');
    }
    const resolved = await resolveConfig({
      configFile: false, envFile: false, root: join(root, 'app'), resolve: config.resolve,
    }, 'build');
    const resolve = resolved.createResolver();
    for (const id of ['foottrace', 'foottrace/cause']) {
      const [app, engine, ui] = await Promise.all(projects.map(project =>
        resolve(id, join(root, project, 'index.js'))));
      expect(app).toContain('/app/node_modules/foottrace/');
      expect(engine).toBe(app);
      expect(ui).toBe(app);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
