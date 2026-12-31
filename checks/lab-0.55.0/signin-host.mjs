// One sign-in through signInClaudeAccount of a packed prism-acp, as a host calls it. The only thing it says is one line
// FACTS {...} of yes/no, numbers and names from a fixed list. It never prints a link, a code or the text of an error.
// signin.mjs reads that line, checks it again and prints nothing else of this process.
import { spawnSync } from 'node:child_process';
import fs, { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CODE, OPENER, PRINTED } from './signin-links.mjs';

const { module, base, cli, plan, page, ending, fault, timeoutMs } = JSON.parse(process.env.SIGNIN_CASE), windows = process.platform === 'win32';
delete process.env.SIGNIN_CASE;
const facts = {}, wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const tell = (exit) => { process.stdout.write(`\nFACTS ${JSON.stringify(facts)}\n`, () => process.exit(exit)); };
const crashed = (error) => { if ('crashed' in facts) return; facts.crashed = true; facts.crashCode = ['ENOENT', 'EPERM', 'EBUSY', 'EINVAL', 'ENAMETOOLONG'].includes(error?.code) ? error.code : 'other'; tell(3); };
process.on('uncaughtException', crashed); process.on('unhandledRejection', crashed);

const [home, temp, state, shims] = ['home', 'temp', 'state', 'shims'].map((name) => { const dir = join(base, name); mkdirSync(dir, { recursive: true }); return dir; });
// Everything of this call that is temporary goes into an empty folder of its own.
for (const name of ['TMPDIR', 'TEMP', 'TMP']) process.env[name] = temp;

// What the package's opener helper received is seen where the package reads it. It stays in memory.
const opened = [], read = fs.readFileSync;
fs.readFileSync = function readFile(path, ...rest) { const got = read.call(this, path, ...rest); if (typeof path === 'string' && /^url(?:-[0-9]+)?$/.test(basename(path))) opened.push(String(got)); return got; };
syncBuiltinESMExports();
const { signInClaudeAccount } = await import(pathToFileURL(module).href);

// The usual ways to a real browser, first on PATH: each only notes that it was called. On Windows there is no such stand-in.
const browserNoted = join(state, 'browser');
if (!windows) for (const name of ['open', 'xdg-open', 'sensible-browser', 'x-www-browser', 'www-browser', 'gnome-open', 'kde-open', 'gio', 'google-chrome', 'chromium', 'firefox']) writeFileSync(join(shims, name), `#!/bin/sh\n: > '${browserNoted}'\n`, { mode: 0o755 });
const env = { HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, TEMP: temp, TMP: temp, TMPDIR: temp, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
for (const name of ['SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'ProgramFiles', 'ProgramData', 'LANG']) if (process.env[name] !== undefined) env[name] = process.env[name];
env.PATH = [...(windows ? [] : [shims]), process.env.PATH ?? process.env.Path].join(delimiter);

/** How many processes run now: of this CLI file, and of the usual browsers. Only the two numbers leave this function. */
function running() {
    const file = cli ?? '-', browsers = /(?:^|[\\/])(?:msedge|chrome|google chrome|chromium|firefox|safari|iexplore|brave)(?:\.exe)?$/i;
    const result = windows
        ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { if ($_.ExecutablePath) { $_.ExecutablePath } else { $_.Name } }'], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 })
        : spawnSync('ps', ['-axo', 'comm='], { encoding: 'utf8', maxBuffer: 1 << 26 });
    if (result.status !== 0) throw new Error('no process list');
    const names = result.stdout.split(/\r?\n/).map((line) => line.trim()), same = (name) => (windows ? name.toLowerCase() === file.toLowerCase() : name === file || name === basename(file));
    return { cli: names.filter(same).length, browsers: names.filter((name) => browsers.test(name)).length };
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const FORM = /^https:\/\/(?:claude\.ai|claude\.com|platform\.claude\.com|console\.anthropic\.com)\/(?:[\w-]+\/)*oauth\/authorize\?[\w%-][\x21-\x7e]*$/;

const before = cli === undefined ? undefined : running();
const urls = [], account = join(base, 'account'), controller = new AbortController(), began = performance.now();
let urlAt, codeAt, signal, onCode, codeStarted = new Promise((done) => { onCode = done; }), onLink, linkOut = new Promise((done) => { onLink = done; });
const result = signInClaudeAccount(account, {
    ...(cli === undefined ? { binary: process.execPath, binaryArgs: [join(import.meta.dirname, 'signin-cli.mjs'), state, plan] } : { binary: cli }),
    parentEnv: env, signal: controller.signal, ...(page === undefined ? {} : { page }), ...(timeoutMs === undefined ? {} : { timeoutMs }),
    onUrl: (url) => {
        urls.push(url); urlAt ??= performance.now(); onLink();
        if (plan === 'browser') writeFileSync(join(state, 'returned'), '');
        if (fault === 'throws in the callback') throw new Error(`the link was ${url}`);
        if (fault === 'throws later') setTimeout(() => { throw new Error(`the link was ${url}`); }, 1);
        if (fault === 'rejects later') void Promise.reject(new Error(`the link was ${url}`));
        if (fault === 'breaks with a stack trace') { process.removeAllListeners('uncaughtException'); setTimeout(() => { throw new Error(`the link was ${url}`); }, 1); }
        if (fault === 'prints it') { console.log(url); console.error(url); facts[url] = url; facts.outcome = url; }
    },
    ...(ending === 'no code option' ? {} : { onCodeRequested: (ended) => {
        codeAt = performance.now(); signal = ended; onCode();
        return ending === 'give the code' ? CODE : new Promise(() => {});
    } }),
}).then((status) => (status.signedIn ? 'signed in' : 'not signed in'), (error) => (typeof error?.code === 'string' ? error.code : error?.name === 'ClaudeAccountError' ? 'refused option' : 'other'));

if (ending === 'abort') {
    // The code request, or the end of the call if none comes.
    await Promise.race([codeStarted, result]);
    await wait(1_000);
    if (cli !== undefined) { const now = running(); facts.cliRan = now.cli > before.cli; facts.browserProcessesAppeared = now.browsers > before.browsers; }
    controller.abort();
}
const outcome = await result;
if (fault !== 'prints it') facts.outcome = outcome;
facts.seconds = Math.round((performance.now() - began) / 1000);
await wait(300);
const noted = existsSync(join(state, 'cli.jsonl')) ? readFileSync(join(state, 'cli.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
Object.assign(facts, {
    linkCalls: urls.length, linkHasTheForm: urls.length > 0 && urls.every((url) => FORM.test(url)),
    codeAsked: codeAt !== undefined, codeAskedAtOnce: codeAt !== undefined && codeAt - urlAt >= 0 && codeAt - urlAt < 500,
    openerHelperCalled: opened.length > 0, openerLinkHasTheForm: opened.length > 0 && opened.every((url) => FORM.test(url)), linkIsTheOpeners: urls.some((url) => opened.includes(url)),
    codeSignalFired: signal?.aborted === true,
    temporaryFilesLeft: readdirSync(temp).filter((name) => /^prism-acp/.test(name)).length, accountFolderLeft: existsSync(account),
});
if (cli === undefined) {
    const pid = noted.find((one) => one.pid !== undefined)?.pid;
    Object.assign(facts, { cliRan: pid !== undefined, cliStillRuns: pid !== undefined && alive(pid), linkIsThePrinted: urls.length > 0 && urls.every((url) => url === PRINTED), linkIsTheMadeUpOpeners: urls.includes(OPENER), codeReachedTheCli: noted.some((one) => one.code === true) });
} else facts.cliStillRuns = running().cli > before.cli;
facts.browserCommandCalled = existsSync(browserNoted);
tell(0);
