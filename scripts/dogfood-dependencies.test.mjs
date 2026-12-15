import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { inventory, assertInventoryComplete, siblingRepositories, checkNpmCurrency, checkComposerCurrency, checkComposerAliasCurrency, candidatePins, npmSiblingRef, NPM_SIBLINGS, PORT_SIBLINGS, PORTS, portSiblingRef, portPins } from './dogfood-dependencies.mjs';

test('every manifest path is a checkout, including ACP and future satellites', () => {
    const manifest = JSON.parse(readFileSync(new URL('../composer.json', import.meta.url), 'utf8'));
    if (!manifest.require['particle-academy/prism-acp']) {
        manifest.repositories.push({ type: 'path', url: '../prism-acp' });
        manifest.require['particle-academy/prism-acp'] = 'dev-main';
    }
    assert.ok(siblingRepositories(manifest).includes('prism-acp'));
    manifest.repositories.push({ type: 'path', url: '../prism-new-satellite' });
    manifest.require['particle-academy/prism-new-satellite'] = 'dev-main';
    assert.ok(siblingRepositories(manifest).includes('prism-new-satellite'));
});

test('unapproved paths, duplicate paths and empty inventories fail closed', () => {
    for (const url of ['../other', '../../prism', '../prism/../../secret', '../prism;whoami', 'https://example.test/prism', '../PRISM']) {
        assert.throws(() => siblingRepositories({ repositories: [{ type: 'path', url }], require: {} }));
    }
    assert.throws(() => siblingRepositories({ repositories: [] }));
    assert.throws(() => siblingRepositories({ repositories: [{ type: 'path', url: '../prism' }], require: {} }));
    assert.throws(() => siblingRepositories({ repositories: [{ type: 'path', url: '../prism' }, { type: 'path', url: '../prism' }], require: { 'particle-academy/prism': 'dev-main' } }));
});

test('currency distinguishes current, stale, missing and failed registry evidence', async () => {
    const manifest = { dependencies: { '@particle-academy/example': '^1.0.0' } };
    const lock = { packages: { 'node_modules/@particle-academy/example': { version: '1.0.0' } } };
    const metadata = version => async (_url, options) => {
        assert.equal(options.headers['Cache-Control'], 'no-cache');
        return { ok: true, json: async () => ({ version }) };
    };
    assert.equal((await checkNpmCurrency(manifest, lock, metadata('1.0.0')))[0].current, true);
    assert.equal((await checkNpmCurrency(manifest, lock, metadata('2.0.0')))[0].current, false);
    assert.equal((await checkNpmCurrency(manifest, {}, metadata('1.0.0')))[0].current, false);
    await assert.rejects(checkNpmCurrency(manifest, lock, async () => ({ ok: false, status: 503 })));
    await assert.rejects(checkNpmCurrency(manifest, lock, metadata(undefined)));
    await assert.rejects(checkNpmCurrency({}, {}, metadata('1.0.0')));
});

test('Composer release currency excludes path aliases and compares stable registry versions', async () => {
    const manifest = { repositories: [{ type: 'path', url: '../prism' }], require: { 'particle-academy/prism': 'dev-main as 0.130.0', 'particle-academy/fancy-flow-php': '0.63.0' } };
    const lock = { packages: [{ name: 'particle-academy/fancy-flow-php', version: 'v0.64.0' }] };
    const metadata = async (url, options) => {
        assert.equal(url, 'https://repo.packagist.org/p2/particle-academy/fancy-flow-php.json');
        assert.equal(options.headers['Cache-Control'], 'no-cache');
        return { ok: true, json: async () => ({ packages: { 'particle-academy/fancy-flow-php': [{ version: 'dev-main' }, { version: 'v0.9.0' }, { version: 'v0.64.0' }] } }) };
    };
    assert.equal((await checkComposerCurrency(manifest, lock, metadata))[0].current, true);
    lock.packages[0].version = 'v0.63.0';
    assert.equal((await checkComposerCurrency(manifest, lock, metadata))[0].current, false);
    await assert.rejects(checkComposerCurrency(manifest, lock, async () => ({ ok: false, status: 503 })));
    await assert.rejects(checkComposerCurrency(manifest, lock, async () => ({ ok: true, json: async () => ({}) })));
});

const aliasManifest = alias => ({ repositories: [{ type: 'path', url: '../prism' }, { type: 'path', url: '../prism-acp' }], require: { 'particle-academy/prism': alias, 'particle-academy/prism-acp': 'dev-main' } });
const aliasMetadata = versions => async (url, options) => {
    assert.equal(url, 'https://repo.packagist.org/p2/particle-academy/prism.json');
    assert.equal(options.headers['Cache-Control'], 'no-cache');
    assert.equal(options.headers.Pragma, 'no-cache');
    assert.equal(options.cache, 'no-store');
    return { ok: true, json: async () => ({ packages: { 'particle-academy/prism': versions.map(version => ({ version })) } }) };
};

test('path aliases check stable currency independently of their dev-main source lock', async () => {
    const metadata = aliasMetadata(['dev-main', '0.144.0-beta.1', 'v0.9.0', 'v0.143.0', '0.142.0']);
    assert.deepEqual(await checkComposerAliasCurrency(aliasManifest('dev-main as 0.143.0'), metadata), [
        { name: 'particle-academy/prism', alias: '0.143.0', latest: '0.143.0', current: true, ahead: false },
    ]);
    assert.equal((await checkComposerAliasCurrency(aliasManifest('dev-main as 0.135.0'), metadata))[0].current, false);
    const ahead = (await checkComposerAliasCurrency(aliasManifest('dev-main as 0.144.0'), metadata))[0];
    assert.equal(ahead.current, true);
    assert.equal(ahead.ahead, true);
});

test('alias currency fails closed on malformed labels, empty inventory and failed or missing registry evidence', async () => {
    for (const alias of ['dev-main as ^0.143', 'dev-main as 0.143.0-beta.1', 'dev-main as latest', '^0.143', 'dev-main as 0.143.0 || *', undefined, null, ['dev-main as 0.143.0'], {}, 42]) {
        await assert.rejects(checkComposerAliasCurrency(aliasManifest(alias), aliasMetadata(['0.143.0'])));
    }
    await assert.rejects(checkComposerAliasCurrency(aliasManifest('dev-main'), aliasMetadata(['0.143.0'])));
    await assert.rejects(checkComposerAliasCurrency(aliasManifest('dev-main as 0.143.0'), async () => ({ ok: false, status: 503 })));
    await assert.rejects(checkComposerAliasCurrency(aliasManifest('dev-main as 0.143.0'), aliasMetadata(['dev-main', '0.144.0-alpha.1'])));
    await assert.rejects(checkComposerAliasCurrency(aliasManifest('dev-main as 0.143.0'), async () => ({ ok: true, json: async () => ({}) })));
});

test('the shared stable selector orders numeric versions without integer precision loss', async () => {
    const metadata = aliasMetadata(['9007199254740993.0.0', '9007199254740992.99.99', '2.0.0']);
    assert.equal((await checkComposerAliasCurrency(aliasManifest('dev-main as 9007199254740992.99.99'), metadata))[0].current, false);
});

test('all actual manifest aliases and the noncanonical stable ACP pin are checked', async () => {
    const manifest = JSON.parse(readFileSync(new URL('../composer.json', import.meta.url), 'utf8'));
    const declared = Object.entries(manifest.require).filter(([name, value]) => /^dev-main as \d+\.\d+\.\d+$/.test(value)
        || (name === 'particle-academy/prism-acp' && /^\d+\.\d+\.\d+$/.test(value)));
    assert.ok(declared.length > 0);
    const called = [];
    const results = await checkComposerAliasCurrency(manifest, async url => {
        const name = new URL(url).pathname.slice('/p2/'.length, -'.json'.length);
        called.push(name);
        const alias = manifest.require[name].match(/^(?:dev-main as )?(\d+\.\d+\.\d+)$/)?.[1];
        assert.ok(alias, 'Only explicit release aliases or exact stable consumers belong in this guard.');
        return { ok: true, json: async () => ({ packages: { [name]: [{ version: alias }] } }) };
    });
    assert.deepEqual(called.sort(), declared.map(([name]) => name).sort());
    assert.equal(results.length, declared.length);
    assert.ok(results.every(result => result.current));
});

test('an exact stable noncanonical consumer refuses both stale and unpublished versions', async () => {
    const name = 'particle-academy/prism-acp';
    const manifest = version => ({ repositories: [{ type: 'path', url: '../prism-acp', canonical: false,
        options: { versions: { [name]: 'dev-main' } } }], require: { [name]: version } });
    const metadata = async url => {
        assert.equal(url, `https://repo.packagist.org/p2/${name}.json`);
        return { ok: true, json: async () => ({ packages: { [name]: [{ version: 'v0.1.1' }, { version: 'v0.1.0' }] } }) };
    };
    assert.equal((await checkComposerAliasCurrency(manifest('0.1.1'), metadata))[0].current, true);
    assert.equal((await checkComposerAliasCurrency(manifest('0.1.0'), metadata))[0].current, false);
    const ahead = (await checkComposerAliasCurrency(manifest('0.1.2'), metadata))[0];
    assert.equal(ahead.current, false);
    assert.equal(ahead.ahead, true);
    for (const malformed of ['^0.1.1', '0.1.1 || *', 'latest']) {
        await assert.rejects(checkComposerAliasCurrency(manifest(malformed), metadata));
    }
});

test('candidate pins name a known sibling, a plain branch and a full commit, or fail closed', () => {
    const known = ['prism', 'prism-harness', ...NPM_SIBLINGS];
    assert.ok(NPM_SIBLINGS.includes('prism-acp-ts'));
    const sha = 'fe0289a'.padEnd(40, '0');
    assert.deepEqual(candidatePins({}, known), {});
    assert.deepEqual(candidatePins({ 'prism-acp-ts': { branch: 'main', sha } }, known), { 'prism-acp-ts': { branch: 'main', sha } });
    assert.ok(candidatePins({ 'prism-harness': { branch: 'release/0.26.x', sha } }, known));
    for (const pins of [
        null, [], { 'prism-other': { branch: 'main', sha } }, { prism: null },
        { prism: { branch: 'main', sha: 'fe0289a' } }, { prism: { branch: 'main', sha: sha.toUpperCase() } },
        { prism: { branch: '', sha } }, { prism: { branch: 'main;whoami', sha } }, { prism: { branch: '../main', sha } },
        { prism: { branch: '--upload-pack=x', sha } }, { prism: { branch: '-main', sha } }, { prism: { sha } },
    ]) assert.throws(() => candidatePins(pins, known), undefined, JSON.stringify(pins));
});

test('the harness ports are pinnable siblings, and a pin for one is held to the same rules', () => {
    assert.deepEqual([...PORT_SIBLINGS], ['prism-harness-ts', 'prism-harness-py', 'prism-ts']);
    const known = ['prism', ...NPM_SIBLINGS, ...PORT_SIBLINGS];
    const sha = 'b'.repeat(40);
    assert.ok(candidatePins({ 'prism-harness-ts': { branch: 'release/0.11.x', sha }, 'prism-harness-py': { branch: 'release/0.5.x', sha } }, known));
    assert.throws(() => candidatePins({ 'prism-harness-ts': { branch: 'release/0.11.x', sha: 'b'.repeat(39) } }, known));
    assert.throws(() => candidatePins({ 'prism-harness-ts': { branch: 'release/0.11.x', sha } }, ['prism', ...NPM_SIBLINGS]));
    assert.equal(portSiblingRef('prism-harness-py', {}), 'main');
    assert.equal(portSiblingRef('prism-harness-ts', { 'prism-harness-ts': { branch: 'release/0.11.x', sha } }), sha);
    assert.throws(() => portSiblingRef('prism-acp-ts', {}), /not a packed port sibling/);
    const pins = { 'prism-harness-ts': { branch: 'release/0.11.x', sha } };
    assert.deepEqual(portPins(pins, 'pull_request'), pins);
    for (const event of ['push', 'workflow_dispatch', 'schedule', 'pull_request_target', undefined]) assert.deepEqual(portPins(pins, event), {});
});

test('prism-ts is a packed port: pinnable at a commit, packed as a tarball, and given its own provider scenario', () => {
    const sha = 'c'.repeat(40);
    const known = ['prism', ...NPM_SIBLINGS, ...PORT_SIBLINGS];
    // The pin a draft candidate PR writes for a prism-ts release candidate.
    const pins = candidatePins({ 'prism-ts': { branch: 'chore/version-0.12.1', sha } }, known);
    assert.equal(portSiblingRef('prism-ts', portPins(pins, 'pull_request')), sha);
    assert.equal(portSiblingRef('prism-ts', portPins(pins, 'workflow_dispatch')), 'main');
    assert.throws(() => candidatePins({ 'prism-ts': { branch: 'main', sha: 'c'.repeat(12) } }, known), /Malformed pin/);
    // Every packed port names how it is packed and the scenario files a consumer project gets; nothing else.
    assert.deepEqual(Object.keys(PORTS).sort(), [...PORT_SIBLINGS].sort());
    assert.deepEqual(PORTS['prism-ts'], { kind: 'npm', package: '@particle-academy/prism', scenario: ['tests/prism-ts-providers/scenario.mjs', 'tests/prism-ts-providers/fake-providers.mjs'] });
    assert.equal(PORTS['prism-harness-ts'].kind, 'npm');
    assert.equal(PORTS['prism-harness-py'].kind, 'python');
    for (const port of Object.values(PORTS)) {
        assert.ok(Object.isFrozen(port) && Object.isFrozen(port.scenario));
        for (const file of port.scenario) assert.match(file, /^tests\/[a-z-]+(?:\/[a-z]+)?\/[a-z-]+\.(?:mjs|py)$/);
    }
});

test('an npm sibling is checked out at its candidate pin, else main; nothing else resolves', () => {
    const sha = 'a'.repeat(40);
    assert.equal(npmSiblingRef('prism-acp-ts', {}), 'main');
    assert.equal(npmSiblingRef('prism-acp-ts', { 'prism-acp-ts': { branch: 'feat/x', sha } }), sha);
    assert.throws(() => npmSiblingRef('prism-acp', {}), /not an npm sibling/);
});

test('the evidence record names a missing sibling instead of crashing, and then fails closed', () => {
    const workspace = mkdtempSync(join(tmpdir(), 'dogfood-inventory-'));
    try {
        const repo = dir => {
            mkdirSync(dir, { recursive: true });
            execFileSync('git', ['init', '-q'], { cwd: dir });
            execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: dir });
        };
        const lab = join(workspace, 'prism-labs');
        repo(lab);
        writeFileSync(join(lab, 'composer.lock'), '{}');
        writeFileSync(join(lab, 'package-lock.json'), '{}');
        repo(join(workspace, 'prism-present'));

        // An earlier step failed before --checkout, so prism-absent was never cloned: record what exists.
        const evidence = inventory(lab, ['prism-present', 'prism-absent']);
        const [present, absent] = evidence.siblings;
        assert.equal(present.checked_out, true);
        assert.match(present.sha, /^[0-9a-f]{40}$/);
        assert.deepEqual(absent, { path: '../prism-absent', checked_out: false });
        assert.throws(() => assertInventoryComplete(evidence), /prism-absent/);
        assert.doesNotThrow(() => assertInventoryComplete(inventory(lab, ['prism-present'])));
    } finally {
        rmSync(workspace, { recursive: true, force: true });
    }
});
