import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { prepareCiManifest, replacements, verifyCiLock } from '../scripts/prepare-ci-dependencies.mjs';

const checkout = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
// Only undo a complete CI transformation. Exercise authored dependencies as-is locally.
const preparedCheckout = Object.entries(replacements).every(([name, rule]) => checkout.dependencies[name] === rule.to);
const manifest = structuredClone(checkout);
if (preparedCheckout) {
  for (const [name, rule] of Object.entries(replacements)) manifest.dependencies[name] = rule.from;
}

const registryEntry = (name: string, version: string) => ({
  version, resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, integrity: 'fixture',
});
const packages = Object.fromEntries(Object.entries(replacements).map(([name, { to }]) =>
  [`node_modules/${name}`, registryEntry(name, to)]));

describe('disposable CI dependency boundary', () => {
  it('requires the Foottrace 3 range before pinning the reviewed engine and reader', () => {
    const prepared = prepareCiManifest(manifest);
    if (preparedCheckout) expect(prepared).toEqual(checkout);
    expect(manifest.dependencies.foottrace).toBe('^3.3.1');
    expect(prepared.dependencies).toMatchObject({
      'footprint-explainable-ui': '4.0.0', footprintjs: '14.11.0', foottrace: '3.3.1',
    });
    const previous = { ...manifest.dependencies, foottrace: '^1.0.0 || ^2.0.0-rc.1' };
    expect(() => prepareCiManifest({ ...manifest, dependencies: previous }))
      .toThrow('Expected authored dependency: dependencies.foottrace=^3.3.1');
  });

  it('pins only the reviewed runtime dependencies, retaining other declarations and the original', () => {
    const input = { ...manifest, peerDependencies: { unrelated: '^2' }, optionalDependencies: { optional: '^3' } };
    const before = structuredClone(input);
    const result = prepareCiManifest(input);
    const expected = structuredClone(input);
    for (const [name, rule] of Object.entries(replacements)) expected.dependencies[name] = rule.to;
    expect(result).toEqual(expected);
    expect(input).toEqual(before);
  });

  it.each(['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'])('rejects an unreviewed file link in %s', section => {
    const input = { ...manifest, [section]: { ...manifest[section], unexpected: 'file:../other' } };
    expect(() => prepareCiManifest(input)).toThrow('Unexpected local dependency');
  });

  it('rejects a moved or already-replaced link instead of masking a manifest change', () => {
    const name = Object.keys(replacements)[0];
    const input = { ...manifest, dependencies: { ...manifest.dependencies, [name]: 'file:../unexpected' } };
    expect(() => prepareCiManifest(input)).toThrow('Unexpected local dependency');
    input.dependencies[name] = replacements[name].to;
    expect(() => prepareCiManifest(input)).toThrow('Expected authored dependency');
  });

  it('rejects a stale local link or a different registry version after lock refresh', () => {
    expect(() => verifyCiLock({ packages })).not.toThrow();
    expect(() => verifyCiLock({
      packages: { ...packages, 'node_modules/example': { resolved: '../example', link: true } },
    })).toThrow('Unexpected local lock entry');
    expect(() => verifyCiLock({
      packages: { ...packages, 'node_modules/foottrace': { ...packages['node_modules/foottrace'], version: '1.0.0' } },
    })).toThrow('Expected registry lock entry');
  });

  it.each([['foottrace', '2.3.2'], ['footprintjs', '14.0.0'], ['footprint-explainable-ui', '2.2.0']])(
    'rejects a second %s under a sibling or alias while keeping unrelated nesting valid', (name, previous) => {
      const sibling = 'node_modules/footprint-explainable-ui/node_modules/';
      const root = 'node_modules/' + name;
      const check = (extra: object) => verifyCiLock({ packages: { ...packages, ...extra } });
      expect(() => check({ [sibling + 'unrelated']: registryEntry('unrelated', '1.0.0') })).not.toThrow();
      expect(() => check({ [sibling + name]: registryEntry(name, previous) })).toThrow('Duplicate or aliased ' + name);
      expect(() => check({ 'node_modules/alias': { ...packages[root], name } })).toThrow('Duplicate or aliased ' + name);
      expect(() => check({ [root]: { ...packages[root], name: 'foreign' } })).toThrow('Expected registry lock entry');
    },
  );
});

