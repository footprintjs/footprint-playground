import { describe, expect, it } from 'vitest';
import { prepareCiManifest, replacements, verifyCiLock } from '../scripts/prepare-ci-dependencies.mjs';

// Both CI and the engine audit rewrite package.json before running this suite.
// Exercise the pre-install input independently of either temporary checkout.
const manifest = {
  dependencies: {
    'footprint-explainable-ui': 'file:../explainable-ui',
    footprintjs: 'file:../footPrint',
    foottrace: '^3.3.1',
    unrelated: '^1.0.0',
  },
};

const registryEntry = (name: string, version: string) => ({
  version, resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, integrity: 'fixture',
});
const packages = Object.fromEntries(Object.entries(replacements).map(([name, { to }]) =>
  [`node_modules/${name}`, registryEntry(name, to)]));

describe('disposable CI dependency boundary', () => {
  it('requires the Foottrace 3 range before pinning the reviewed engine and reader', () => {
    const prepared = prepareCiManifest(manifest);
    expect(manifest.dependencies.foottrace).toBe('^3.3.1');
    expect(prepared.dependencies).toMatchObject({
      'footprint-explainable-ui': '4.0.1', footprintjs: '15.0.0', foottrace: '3.3.1',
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
    const existing = section === 'dependencies' ? manifest.dependencies : {};
    const input = { ...manifest, [section]: { ...existing, unexpected: 'file:../other' } };
    expect(() => prepareCiManifest(input)).toThrow('Unexpected local dependency');
  });

  it('rejects a moved or already-replaced link instead of masking a manifest change', () => {
    const name = 'footprint-explainable-ui';
    const input = { ...manifest, dependencies: { ...manifest.dependencies, [name]: 'file:../unexpected' } };
    expect(() => prepareCiManifest(input)).toThrow('Unexpected local dependency');
    input.dependencies[name] = replacements[name].to;
    expect(() => prepareCiManifest(input)).toThrow('Expected authored dependency');
  });

  it('refuses to treat the swapped audit package as an authored checkout', () => {
    const dependencies = {
      ...manifest.dependencies,
      'footprint-explainable-ui': '4.0.1',
      footprintjs: 'file:/tmp/footprintjs-candidate.tgz',
    };
    expect(() => prepareCiManifest({ dependencies })).toThrow('Unexpected local dependency: dependencies.footprintjs');
  });

  it.each(['14.11.0', '15.0.0-rc.0'])('rejects engine %s in a stable 15 checkout', (version) => {
    const stale = registryEntry('footprintjs', version);
    expect(() => verifyCiLock({ packages: { ...packages, 'node_modules/footprintjs': stale } }))
      .toThrow('Expected registry lock entry: footprintjs@15.0.0');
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

