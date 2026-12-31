// node checks/lab-0.55.0/signin.mjs <group>: the sign-in rows of the Lab proof of @particle-academy/prism-acp 0.55.0, on one system
// and one version of the Claude CLI. What a row expects stands here, written before the first run on GitHub.
//
// No sign-in is ever completed with the real CLI: the host never gives it a code, never opens a link, and ends the call. The home
// folder is new and empty. Of a host process only yes/no, numbers and names from a fixed list are printed. Whatever else it
// writes is counted, and not shown, so that no link can reach the log. No file of it is uploaded.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { MARK } from './signin-links.mjs';

const here = import.meta.dirname, run = process.env.LAB_RUN ?? resolve(here, '..', '..', '..', 'run'), windows = process.platform === 'win32';
const version = process.env.CLI_VERSION, system = `${process.platform}-${process.arch}`;
const cli = join(run, 'cli', 'node_modules', '@anthropic-ai', `claude-code-${system}`, windows ? 'claude.exe' : 'claude');
const pack = join(run, 'pack', 'particle-academy-prism-acp-0.55.0.tgz'), PACK_SHA256 = '2e314e9034843085151c2cee1332a3287dbee5fcbf2f2c5027538f5171025c71';
const modules = { new: join(run, 'new'), noguard: join(run, 'noguard'), last: join(run, 'last', 'node_modules', '@particle-academy', 'prism-acp') };
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name).slice(dir.length + 1).split(sep).join('/')).sort();
const different = (a, b) => [...new Set([...files(a), ...files(b)])].filter((file) => !existsSync(join(a, file)) || !existsSync(join(b, file)) || sha(join(a, file)) !== sha(join(b, file)));

const group = process.argv[2], rows = [];
const row = (name, got, want, ok = got === want) => { rows.push([ok ? 'green' : 'RED', name, got, want]); console.log(`${new Date().toISOString().slice(11, 19)} ${ok ? 'green' : 'RED  '} ${name}: ${got}${ok ? '' : ` | expected ${want}`}`); };

const NAMES = ['signed in', 'not signed in', 'refused option', 'other', 'aborted', 'timeout', 'refusedUrl', 'noUrl', 'codeRequired', 'invalidCode', 'failed', 'noManualUrl', 'ENOENT', 'EPERM', 'EBUSY', 'EINVAL', 'ENAMETOOLONG'];
const KEYS = ['outcome', 'seconds', 'crashed', 'crashCode', 'linkCalls', 'linkHasTheForm', 'codeAsked', 'codeAskedAtOnce', 'openerHelperCalled', 'openerLinkHasTheForm', 'linkIsTheOpeners', 'codeSignalFired', 'temporaryFilesLeft', 'accountFolderLeft',
    'cliRan', 'cliStillRuns', 'linkIsThePrinted', 'linkIsTheMadeUpOpeners', 'codeReachedTheCli', 'browserProcessesAppeared', 'browserCommandCalled'];
/** One call in a host process of its own. Only checked facts come back. */
function host(options, module = 'new') {
    // A short path: the package makes a socket in the temporary folder, and macOS takes at most 103 characters for one.
    // realpath: on macOS the temporary folder is a link, and the CLI's path is compared as the system reports it.
    const base = realpathSync(mkdtempSync(join(windows ? tmpdir() : '/tmp', 'lab-signin-')));
    try {
        const result = spawnSync(process.execPath, [join(here, 'signin-host.mjs')], { encoding: 'utf8', timeout: 90_000, windowsHide: true, maxBuffer: 1 << 26, cwd: base, env: { ...process.env, SIGNIN_CASE: JSON.stringify({ ...options, base, module: join(modules[module], 'dist', 'index.js') }) } });
        const all = `${result.stdout}${result.stderr}`, line = all.split(/\r?\n/).filter((one) => one.startsWith('FACTS ')).at(-1);
        const held = all.includes(MARK) ? ', a made-up link among them' : '';
        let facts; try { facts = JSON.parse(line.slice(6)); } catch { return { facts: {}, note: `no facts, exit ${result.status}, ${all.length} characters not shown${held}` }; }
        const odd = Object.entries(facts).filter(([key, value]) => !KEYS.includes(key) || !(typeof value === 'boolean' || Number.isInteger(value) || NAMES.includes(value))).length;
        if (odd > 0) return { facts: {}, note: `${odd} facts are not of the fixed list and are not shown${held}` };
        const rest = all.length - line.length - all.split(line).length;
        return { facts, note: rest > 4 ? `${rest} further characters not shown` : '' };
    } finally { rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
}
/** One row: the facts named in `want`, in that order. */
function check(name, options, want, module) {
    const { facts, note } = host(options, module), show = (one) => Object.keys(want).map((key) => `${key} ${key in one ? one[key] : 'missing'}`).join(', ');
    row(name, show(facts), show(want));
    console.log(`      ${facts.seconds ?? '-'} s${note === '' ? '' : `; ${note}`}${Object.keys(want).every((key) => facts[key] === want[key]) ? '' : `; all facts ${JSON.stringify(facts)}`}`);
}
const GONE = { cliRan: true, cliStillRuns: false, temporaryFilesLeft: 0, accountFolderLeft: false };
const FAULTS = ['throws in the callback', 'throws later', 'rejects later', 'prints it', 'breaks with a stack trace'];

const groups = {
    setup() {
        row('packed file sha256', sha(pack), PACK_SHA256);
        const sums = {
            'win32-x64 2.1.310': 'f9a3920634ae3b961ee92c2eb58d0051f5f8852b120983d0a4f57b6a5efeba61', 'win32-x64 2.1.354': '93abcc68fac0d2ae8fd38ad83a4e87318b899e441faf9ab1403632f380bd874f', 'win32-x64 2.1.358': '3aa9da6362ba934b2fd096415918aab8281aa8c9d0fd03341477de9fbfaf5454',
            'linux-x64 2.1.310': 'b73676430af12f97316a798b8371f81d640f90a58bdcb8f3ce56a835bb47df56', 'linux-x64 2.1.354': '90de4f327e39b750d9592f5c5254b398f43b5dbc6faa91dc688b7006966ed7e5', 'linux-x64 2.1.358': 'b4867406bbf4053e627d466a46dde08b509962e4f0cd240deefc08ed440617d5',
            'darwin-arm64 2.1.310': 'ffb64331bc0ee1b69efb7c2c428bd3ab516bc31b75bf60886b356c97c1c25ffd', 'darwin-arm64 2.1.354': '249230c523fc20284f09e5f944511769cc4662a0e5799b37dbe545bd8d887618', 'darwin-arm64 2.1.358': '82c0947e258f28cc8531d6d37fb367f06f2731c9bc06368a54038250c34b8d89',
        };
        row(`Claude CLI ${version}, ${system}, sha256`, sha(cli), sums[`${system} ${version}`]);
        row('0.54.0 from npm: version', JSON.parse(readFileSync(join(modules.last, 'package.json'), 'utf8')).version, '0.54.0');
        // A copy without the guard for a temporary folder that disappears.
        const file = join(modules.noguard, 'dist', 'claude', 'login.js'), text = readFileSync(file, 'utf8');
        const guard = /try \{\s*names = readdirSync\(dir\);\s*\}\s*catch \{\s*return \[\];\s*\}/g;
        if (text.match(guard)?.length !== 1) throw new Error('the guard is not there exactly once');
        writeFileSync(file, text.replace(guard, () => 'names = readdirSync(dir);'));
        row('the copy without the guard differs in', different(modules.new, modules.noguard).join(), 'dist/claude/login.js');
    },
    // First: a failing run names no link. Every fault puts a made-up link where a careless check would print it.
    quiet() {
        const result = spawnSync(process.execPath, [join(here, 'signin.mjs'), 'faults'], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26, env: { ...process.env, GITHUB_STEP_SUMMARY: '' } }), text = `${result.stdout}${result.stderr}`;
        const red = text.split(/\r?\n/).filter((line) => / RED {3}/.test(line)).length;
        row('five faults that hold a link: rows that fail', String(red), String(FAULTS.length));
        // The faults came about: the callback's error, two errors that the host caught, a link among the facts, and a plain crash.
        const count = (part) => text.split(part).length - 1;
        row('five faults that hold a link: each came about', [count('"outcome":"failed"'), count('"crashed":true,"crashCode":"other"'), count('are not shown, a made-up link among them'), count('characters not shown, a made-up link among them')].join(' '), '1 2 1 1');
        row('five faults that hold a link: exit', String(result.status), '1');
        row('five faults that hold a link: the link, its form or its mark in the output', String([MARK, 'oauth', 'authorize', 'https:', 'claude.ai'].filter((one) => text.includes(one)).length), '0');
        // Shown only once it is known to be clean.
        if (rows.every(([state]) => state === 'green')) console.log(text.replace(/^/gm, '      | '));
    },
    faults() { for (const fault of FAULTS) check(`fault: ${fault}`, { plan: 'code', page: 'manual', ending: 'give the code', fault }, { outcome: 'signed in', linkIsThePrinted: true }); },
    standin() {
        const manual = { page: 'manual' }, normal = { outcome: 'signed in', linkCalls: 1, linkIsTheMadeUpOpeners: true, codeAsked: false, openerHelperCalled: true, cliRan: true, cliStillRuns: false, temporaryFilesLeft: 0, accountFolderLeft: true };
        for (const [module, name] of [['new', '0.55.0'], ['last', '0.54.0']]) check(`S1 ${name} no page: the opener's link, no code, signed in`, { plan: 'browser', ending: 'none' }, normal, module);
        check('S1 0.55.0 page automatic: the same', { plan: 'browser', ending: 'none', page: 'automatic' }, normal);
        check('S2 0.55.0 manual: the printed link, the code at once, signed in', { ...manual, plan: 'code', ending: 'give the code' }, { outcome: 'signed in', linkCalls: 1, linkIsThePrinted: true, linkIsTheOpeners: false, codeAsked: true, codeAskedAtOnce: true, openerHelperCalled: true, codeReachedTheCli: true, codeSignalFired: true, cliRan: true, cliStillRuns: false, temporaryFilesLeft: 0, accountFolderLeft: true });
        check('S2 0.54.0 does not know the option: the opener\'s link, no code', { ...manual, plan: 'code', ending: 'give the code', timeoutMs: 8_000 }, { outcome: 'timeout', linkCalls: 1, linkIsTheMadeUpOpeners: true, codeAsked: false, ...GONE }, 'last');
        const from = Date.now();
        check('S3 manual, nothing printed: noManualUrl', { ...manual, plan: 'silent', ending: 'none' }, { outcome: 'noManualUrl', linkCalls: 0, codeAsked: false, openerHelperCalled: true, ...GONE });
        const took = Math.round((Date.now() - from) / 1000); row('S3 it took 30 seconds, and not much more', took >= 30 && took <= 45 ? 'yes' : `${took} s`, 'yes');
        check('S4 manual, the opener gets the link that is out: noManualUrl', { ...manual, plan: 'link last', ending: 'none' }, { outcome: 'noManualUrl', linkCalls: 1, codeAsked: true, codeSignalFired: true, codeReachedTheCli: false, ...GONE });
        check('S5 manual, a wrong host: refusedUrl', { ...manual, plan: 'wrong host', ending: 'none' }, { outcome: 'refusedUrl', linkCalls: 0, codeAsked: false, ...GONE });
        const nothing = { cliRan: false, linkCalls: 0, temporaryFilesLeft: 0, accountFolderLeft: false };
        check('S6 manual without onCodeRequested: refused before the CLI runs', { ...manual, plan: 'code', ending: 'no code option' }, { outcome: 'codeRequired', ...nothing });
        for (const page of ['Manual', 'other', null, 1]) check(`S6 page ${JSON.stringify(page)}: refused before the CLI runs`, { page, plan: 'code', ending: 'none' }, { outcome: 'refused option', ...nothing });
        check('S7 manual, abort while the code is awaited', { ...manual, plan: 'code', ending: 'abort' }, { outcome: 'aborted', linkCalls: 1, linkIsThePrinted: true, codeAsked: true, codeSignalFired: true, codeReachedTheCli: false, ...GONE });
    },
    guard() {
        const gone = { page: 'manual', plan: 'folder', ending: 'abort' };
        check('S8 the temporary folder disappears', gone, { outcome: 'aborted', linkCalls: 1, linkIsThePrinted: true, codeAsked: true, ...GONE });
        check('S8 the same without the guard: the host process breaks', gone, { crashed: true, crashCode: 'ENOENT' }, 'noguard');
    },
    real() {
        const want = { outcome: 'aborted', linkCalls: 1, linkHasTheForm: true, codeAsked: true, codeAskedAtOnce: true, openerHelperCalled: true, openerLinkHasTheForm: true, linkIsTheOpeners: false, browserCommandCalled: false, browserProcessesAppeared: false, codeSignalFired: true, ...GONE };
        check(`R1 real CLI ${version}, ${system}, manual: the printed link, the code request, then abort`, { cli, page: 'manual', ending: 'abort' }, want);
        check(`R2 the same with a second new home folder`, { cli, page: 'manual', ending: 'abort' }, want);
    },
    last() {
        row('files of the package folder that differ from the packed file', different(join(run, 'tarcheck'), modules.new).join() || 'none', 'none');
        row('packed file sha256', sha(pack), PACK_SHA256);
        row(`Claude CLI ${version} is still the same file`, existsSync(cli) ? 'yes' : 'no', 'yes');
    },
};
groups[group]();
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### sign-in ${group}\n\n| | row | result | expected |\n|---|---|---|---|\n${rows.map((one) => `| ${one.map((cell) => cell.replaceAll('|', '/')).join(' | ')} |`).join('\n')}\n\n`);
if (rows.length === 0 || rows.some(([state]) => state === 'RED')) process.exitCode = 1;
