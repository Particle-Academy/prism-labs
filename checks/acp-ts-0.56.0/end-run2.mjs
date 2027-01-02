// node --expose-gc end-run.mjs <package folder> <claude.exe> <lab> <out folder> <rounds> [limits.json]
// One session. A round: prompt a, the model has it, cancel, prompt b, cancel. In even rounds the second cancel follows at
// once (a may still be open, b never reaches the model); in odd rounds it follows when the model has b. Then a last
// prompt is answered. With shellLines 'run' every prompt is written at once, so each of the two cancels of a round sends an
// interrupt: EXPECTED, written before the pilot: 2 x rounds interrupts to the CLI and as many answers (40 in the pilot of 20
// rounds, 400 in 200), counted by shim.mjs. In an even round the CLI may have begun b before the second interrupt: b may
// reach the model at most once there; that number is recorded. (The first version used the default setting and expected b
// never to arrive in even rounds; its pilot passed but did not take the changed path.) Counted from outside: what the model received, what the prompts returned, processes, handles.
import { execFileSync, fork } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const [pkg, cli, lab, out, roundsText, limitsFile] = process.argv.slice(2), rounds = Number(roundsText);
const started = Date.now(), HARD_STOP = 17 * 60_000;
const { ClaudeDriver, prepareProcessTree } = await import(pathToFileURL(join(pkg, 'dist', 'index.js')).href);
await prepareProcessTree();
const cwd = join(out, 'ws'), home = join(out, 'home'); mkdirSync(cwd, { recursive: true }); mkdirSync(home);
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); }), red = [];
const med = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
/** Linux has no supervisor file: there it is every process of this CLI file and every one started with shim.mjs. */
const linuxProcesses = () => readdirSync('/proc').filter((name) => /^[0-9]+$/.test(name)).flatMap((pid) => {
    try {
        const line = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split(String.fromCharCode(0)), start = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1).split(' ')[19];
        return readlinkSync(`/proc/${pid}/exe`) === resolve(cli) || line.includes(fileURLToPath(new URL('./shim.mjs', import.meta.url))) ? [`${pid} ${start}`] : [];
    } catch { return []; }
});
/** Every process of this CLI file or of the supervisor in this package folder: "pid start". */
const processes = () => process.platform === 'linux' ? linuxProcesses() : execFileSync('powershell', ['-NoProfile', '-Command',
    "Get-CimInstance Win32_Process -Filter \"Name='claude.exe' or Name='prism-acp-supervisor.exe'\" | ForEach-Object { \"$($_.ProcessId) $($_.CreationDate.Ticks)|$($_.ExecutablePath)\" }"], { encoding: 'utf8', windowsHide: true })
    .split('\n').map((line) => line.trim().split('|')).filter(([, file]) => file && [resolve(cli), resolve(pkg)].some((path) => resolve(file).toLowerCase().startsWith(path.toLowerCase()))).map(([id]) => id);
const resources = () => process.getActiveResourcesInfo().sort();
await wait(200); processes(); await wait(200); globalThis.gc();
const before = { processes: processes(), resources: resources() };

const model = fork(fileURLToPath(new URL('./end-model.mjs', import.meta.url)), [], { execArgv: [], windowsHide: true });
const got = new Map(); let port, bytes = 0;
model.on('message', (m) => { if (m.port) port = m.port; else { got.set(m.got, (got.get(m.got) ?? 0) + 1); bytes = Math.max(bytes, m.bytes); } });
const until = async (what, done) => { const end = Date.now() + 40_000; while (!done()) { if (Date.now() > end) throw new Error('waited 40 s for ' + what); if (Date.now() - started > HARD_STOP) throw new Error('hard stop'); await wait(5); } };
await until('the model', () => port !== undefined);
const key = 'lab-fixture-endurance', config = join(out, 'loopback.json');
writeFileSync(config, JSON.stringify({ cli, modelUrl: `http://127.0.0.1:${port}`, key, alwaysYes: false, launcher: join(lab, 'tests', 'fixtures', 'claude-permission', 'loopback-cli.mjs'), record: join(out, 'interrupts.txt') }));
const parentEnv = { HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, TEMP: home, TMP: home, TMPDIR: home };
for (const k of ['PATH', 'Path', 'SystemRoot', 'windir', 'ComSpec', 'PATHEXT', 'SystemDrive', 'ProgramFiles', 'ProgramData']) if (process.env[k] !== undefined) parentEnv[k] = process.env[k];
const ends = []; let problems = 0, exits = 0, asked = 0, during = [], verdict = null, sent = 0;
const samples = [], times = [], every = rounds <= 20 ? 2 : 10;
const sample = (round) => { globalThis.gc(); globalThis.gc(); const list = resources(); samples.push({ round, heap: process.memoryUsage().heapUsed, resources: list.length, timers: list.filter((r) => r === 'Timeout').length }); };
let driver = new ClaudeDriver({
    cwd, binary: process.execPath, binaryArgs: [fileURLToPath(new URL('./shim.mjs', import.meta.url)), config], parentEnv,
    credentials: { mode: 'apiKey', apiKey: key, home }, model: 'claude-sonnet-5-5', permissionMode: 'bypassPermissions', permissionPrompts: { tools: ['Bash'], shellLines: 'run' },
}, {
    onProtocolError: () => { problems += 1; }, onTurnEnd: (outcome) => { ends.push(outcome.stopReason); }, onExit: () => { exits += 1; },
    onRequestPermission: async () => { asked += 1; return { outcome: 'selected', optionId: 'reject_once' }; },
});
const prompt = (name) => { sent += 1; driver.prompt('Do it. PROMPT-' + name); };
try {
    driver.start();
    for (let i = 0; i < rounds; i++) {
        if (ends.length !== 2 * i) { red.push(`before round ${i}: ${ends.length} ends, ${2 * i} prompts`); break; }
        prompt('a' + i); await until('a' + i, () => got.has('a' + i));
        const from = performance.now(); await driver.cancel(); prompt('b' + i);
        if (i % 2 === 1) await until('b' + i, () => got.has('b' + i));
        await driver.cancel(); await until('both ends of round ' + i, () => ends.length >= 2 * i + 2 || exits > 0);
        times.push(performance.now() - from);
        if (exits > 0) { red.push('the session ended in round ' + i); break; }
        if (i === (rounds >> 1)) during = processes();
        if (i % every === every - 1) { await wait(20); sample(i); }
    }
    if (red.length === 0) { prompt('final'); await until('the last prompt', () => ends.length > 2 * rounds || exits > 0); }
} catch (error) { red.push(error.message); } finally { verdict = await driver.stop({ graceMs: 0 }); }
await wait(1_500);
const want = [...Array(2 * rounds).fill('cancelled'), 'end_turn'];
if (JSON.stringify(ends) !== JSON.stringify(want)) red.push(`prompts sent ${sent}, ends ${ends.length}, cancelled ${ends.filter((e) => e === 'cancelled').length}, last ${ends.at(-1)}`);
const early = [...Array(rounds).keys()].filter((i) => i % 2 === 0 && got.has('b' + i)).length;
const names = [...Array(rounds).keys()].flatMap((i) => (i % 2 === 1 || got.has('b' + i) ? ['a' + i, 'b' + i] : ['a' + i])).concat('final');
const record = join(out, 'interrupts.txt'), noted = existsSync(record) ? readFileSync(record, 'utf8').split('\n').filter(Boolean) : [];
const interrupts = noted.filter((line) => line === 'interrupt').length, answers = noted.filter((line) => line === 'answer success').length;
if (interrupts !== 2 * rounds || answers !== 2 * rounds) red.push(`${interrupts} interrupts and ${answers} answers, expected ${2 * rounds}`);
if (JSON.stringify([...got.keys()]) !== JSON.stringify(names) || [...got.values()].some((n) => n !== 1)) red.push(`the model received ${[...got.values()].reduce((a, b) => a + b, 0)} requests, expected ${names.length} in order, one each`);
if (problems > 0) red.push(`${problems} problems reported`);
if (asked > 0) red.push(`${asked} questions`);
driver = null; const gone = new Promise((done) => { model.once('exit', done); }); model.disconnect(); await gone; await wait(200); globalThis.gc();
const left = processes().filter((id) => !before.processes.includes(id)), after = resources();
if (during.filter((id) => !before.processes.includes(id)).length < 2) red.push('the process check saw no CLI and supervisor during the run, so it shows nothing');
if (left.length > 0) red.push('processes left: ' + left.join(', '));
if (JSON.stringify(after) !== JSON.stringify(before.resources)) red.push(`handles before ${before.resources} after ${after}`);
const q = Math.max(1, Math.floor(samples.length / 4)), part = (key, end) => med((end ? samples.slice(-q) : samples.slice(1, 1 + q)).map((s) => s[key]));
const quarter = Math.max(1, Math.floor(times.length / 4)), measured = {};
for (const key of ['heap', 'resources', 'timers']) if (samples.length > 1) measured[key + 'Growth'] = part(key, true) - part(key, false);
Object.assign(measured, { roundMsFirst: Math.round(med(times.slice(0, quarter))), roundMsLast: Math.round(med(times.slice(-quarter))), roundMsMax: Math.round(Math.max(...times)) });
if (limitsFile) for (const [key, limit] of Object.entries(JSON.parse(readFileSync(limitsFile, 'utf8')))) if (!(measured[key] <= limit)) red.push(`${key} ${measured[key]} > ${limit}`);
writeFileSync(join(out, 'samples.json'), JSON.stringify({ samples, times }));
console.log(JSON.stringify({ rounds, sent, ends: ends.length, interrupts, answers, requests: got.size, secondPromptBegunInEvenRounds: early, largestRequest: bytes, treeEmpty: verdict?.treeEmpty, treeVerified: verdict?.treeVerified, seenDuring: during.length, left: left.length, handles: after, ...measured, seconds: Math.round((Date.now() - started) / 1000) }, null, 1));
console.log(red.length === 0 ? 'PASS' : 'RED ' + JSON.stringify(red));
process.exitCode = red.length === 0 ? 0 : 1; // No process.exit(): a handle that is still open keeps this process alive, and the caller's time limit shows it.
