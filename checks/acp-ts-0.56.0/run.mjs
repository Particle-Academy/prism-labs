// node checks/acp-ts-0.56.0/run.mjs <group>: the rows of the Lab proof of @particle-academy/prism-acp 0.56.0, on one system and one CLI version.
// What a group expects stands here, written before the first run. A group goes on after a red row and fails at its end.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

const here = import.meta.dirname, lab = resolve(here, '..', '..'), run = resolve(lab, '..', 'run'), out = join(run, 'out'), windows = process.platform === 'win32';
const slash = (path) => path.split(sep).join('/');
const version = process.env.CLI_VERSION, cli = join(run, 'cli', 'node_modules', '@anthropic-ai', `claude-code-${windows ? 'win32' : 'linux'}-x64`, windows ? 'claude.exe' : 'claude');
const old = join(run, 'old', 'node_modules', '@particle-academy', 'prism-acp'), pack = join(run, 'pack', 'particle-academy-prism-acp-0.56.0.tgz');
const PACK_SHA256 = process.env.PACK_SHA256 || 'not given';
const last = join(run, 'last', 'node_modules', '@particle-academy', 'prism-acp');
const codex = (one) => join(run, `codex-${one}`, 'node_modules', '@openai', 'codex', 'vendor', windows ? 'x86_64-pc-windows-msvc' : 'x86_64-unknown-linux-musl', 'bin', windows ? 'codex.exe' : 'codex');
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => slash(join(one.parentPath, one.name)).slice(slash(dir).length + 1)).sort();
/** The files that differ between two folders. */
const different = (a, b) => [...new Set([...files(a), ...files(b)])].filter((file) => !existsSync(join(a, file)) || !existsSync(join(b, file)) || sha(join(a, file)) !== sha(join(b, file)));

const group = process.argv[2], rows = [];
const row = (name, got, want, ok = got === want) => { rows.push([ok ? 'green' : 'RED', name, got, want]); console.log(`${new Date().toISOString().slice(11, 19)} ${ok ? 'green' : 'RED  '} ${name}: ${got}${ok ? '' : ` | expected ${want}`}`); };
/** Runs a script with its output in out/<name>.log and gives the names of its green and red tests. */
function script(name, args, { env = {}, module = 'new', loaded = false, minutes = 10 } = {}) {
    const log = join(out, `${name}.log`), began = Date.now();
    const result = spawnSync(process.execPath, [...(loaded ? ['--import', new URL('./loaded.mjs', import.meta.url).href] : []), ...args], {
        cwd: lab, encoding: 'utf8', timeout: minutes * 60_000, maxBuffer: 1 << 28, windowsHide: true,
        env: { ...process.env, LAB_ROOT: lab, LAB_CLAUDE_CLI: cli, LAB_CODEX_NEW: codex('0.180.0'), LAB_CODEX_OLD: codex('0.163.0'), LAB_PRISM_ACP_MODULE: join(module === 'old' ? old : module === 'last' ? last : join(run, module), 'dist', 'index.js'), ...(loaded ? { LOADED_LOG: join(out, `loaded-${name}.log`) } : {}),
            // The timelines of new-rows4.test.mjs. The workflow uploads every folder out/frames-*.
            ...(/^b/.test(name) ? { TIMES_DIR: join(out, `frames-times-${name}`) } : {}), ...env },
    });
    const text = `${result.stdout}${result.stderr}`; writeFileSync(log, text);
    const top = text.split('failing tests')[0].split(/\r?\n/), named = (mark) => top.filter((line) => line.startsWith(`${mark} `)).map((line) => line.slice(2).replace(/ [(][0-9.]+ms[)]$/, ''));
    // The heading "✖ failing tests:" is cut off above and leaves a line with the mark alone.
    return { text, exit: result.status, green: named('✔'), red: named('✖').filter((one) => one.trim() !== ''), seconds: Math.round((Date.now() - began) / 1000) };
}
const short = (names) => names.map((name) => name.split(':')[0]).sort().join('; ');
const B = ['B1 own text', 'B2 both fields empty', 'B3 without the option', ...['default', 'run'].flatMap((lines) => ['open', 'over'].flatMap((when) => ['no', 'yes'].map((answer) => `B4 ${lines} ${when} ${answer}`))), 'B5 no', 'B5 yes', 'B6 made-up value', 'B6 no value', 'B6 real value'];
const C = ['C1 early', 'C1 late', 'C2 early', 'C2 late', 'C3 taken in', 'C3 waiting', 'C4 command', 'C4 helper', 'C5'];
const E = ['E1', 'E2', 'E3', 'E4', 'E5 cancelled', 'E5 completes', 'E5 cut', 'E5 refused', 'E6 capable', 'E6 plain'];
const F = ['F1 new', 'F1 old', 'F2 new', 'F2 old', 'F3 new', 'F3 old', 'F4 new', 'F4 old'];
const G = ['G1', 'G2', 'G3', 'G4'];
const H = ['H1 no', 'H1 yes', 'H2 no', 'H2 yes', 'H3', 'H4 other', 'H4 own'];
const S = ['S0 first', 'S1 other', 'S2 changed'];
const D = ['D1 after', 'D1 before', 'D2 after', 'D2 before', 'D2 refused'];

/**
 * 0.51.0 ONLY. That version reports a cancelled prompt as end_turn when the CLI sends one more request to the model and finishes
 * the turn before the interrupt reaches it. Such a red B5 row is accepted, and no other one. Everything is read from the row's own
 * record: `events` is its timeline, `run` its B5-RUN line. The other things the row checks have to be right as well, because
 * the row stops at its first difference. Gives null for accepted, else what is different.
 */
function notTheKnownFault(events, run, answer) {
    const of = (who, what) => events.filter((one) => one.who === who && one.what === what), is = (got, want) => JSON.stringify(got) === JSON.stringify(want);
    const ends = of('host', 'turn end').map((one) => one.outcome?.stopReason), requests = of('model', 'request').map((one) => one.prompt);
    if (!is(ends, ['end_turn', 'end_turn'])) return `ends ${JSON.stringify(ends)}`;
    if (!is(requests, ['first', 'first+result', 'second', 'second+result'])) return `requests ${JSON.stringify(requests)}`;
    if (run?.answer !== answer || run.extra !== 1 || run.cancelledCallRan !== false) return `B5-RUN ${JSON.stringify(run)}`;
    const [refusal, ...more] = run.results?.[0] ?? [];
    if (more.length > 0 || refusal?.isError !== true || !refusal.text.includes('The request was cancelled.') || refusal.text.includes('TOOL-OUTPUT')) return 'the further request holds something else than the refusal';
    const ran = of('model', 'command ran').length, questions = of('host', 'question').length;
    return ran === (answer === 'yes' ? 1 : 0) && questions === 2 ? null : `commands run ${ran}, questions ${questions}`;
}
/** The red B5 rows of one run of 0.51.0 that are accepted, each printed with its reason. */
function knownFaults(name, r) {
    const all = r.text.split(/\r?\n/).filter((line) => line.startsWith('B5-RUN ')).map((line) => JSON.parse(line.slice(7)));
    // Every B5 row prints one B5-RUN line, in the order of the rows. If one is missing, no line can be given to a row for certain.
    const order = name === 'b73' ? ['B5 yes', 'B5 no'] : [1, 2, 3, 4, 5].flatMap((n) => [`B5 yes run ${n}`, `B5 no run ${n}`]);
    const dir = join(out, `frames-times-${name}`), accepted = [];
    for (const red of r.red.map((one) => one.split(':')[0]).filter((one) => one.startsWith('B5'))) {
        const lines = existsSync(dir) ? readdirSync(dir).filter((one) => one.replace(/^[0-9]+-/, '') === `${red.replaceAll(' ', '-')}.jsonl`) : [];
        const problem = all.length !== order.length || !order.includes(red) ? `${all.length} B5-RUN lines, expected ${order.length}` : lines.length !== 1 ? `${lines.length} timelines`
            : notTheKnownFault(readFileSync(join(dir, lines[0]), 'utf8').trim().split('\n').map((line) => JSON.parse(line)), all[order.indexOf(red)], red.split(' ')[1]);
        if (problem === null) accepted.push(red);
        console.log(problem === null ? `      ACCEPTED on 0.51.0, ${name} ${red}: ends end_turn, end_turn and one further model request with the refusal (${lines[0]})` : `      NOT accepted, ${name} ${red}: ${problem}`);
    }
    console.log(`      accepted on 0.51.0 in ${name}: ${accepted.length}`);
    return accepted;
}

const groups = {
    setup() {
        mkdirSync(out);
        row('packed file sha256', sha(pack), PACK_SHA256);
        row('files in the packed file', String(files(join(run, 'tarcheck')).length), '114');
        const cliSums = {
            'win32 2.1.310': 'f9a3920634ae3b961ee92c2eb58d0051f5f8852b120983d0a4f57b6a5efeba61', 'win32 2.1.354': '93abcc68fac0d2ae8fd38ad83a4e87318b899e441faf9ab1403632f380bd874f',
            'win32 2.1.358': '3aa9da6362ba934b2fd096415918aab8281aa8c9d0fd03341477de9fbfaf5454', 'linux 2.1.358': 'b4867406bbf4053e627d466a46dde08b509962e4f0cd240deefc08ed440617d5',
            'linux 2.1.310': 'b73676430af12f97316a798b8371f81d640f90a58bdcb8f3ce56a835bb47df56', 'linux 2.1.354': '90de4f327e39b750d9592f5c5254b398f43b5dbc6faa91dc688b7006966ed7e5',
        };
        row(`Claude CLI ${version} sha256`, sha(cli), cliSums[`${process.platform} ${version}`]);
        row('0.51.0 from npm: version', JSON.parse(readFileSync(join(old, 'package.json'), 'utf8')).version, '0.51.0');
        row('0.51.0 from npm: driver.js sha256', sha(join(old, 'dist', 'claude', 'driver.js')), '3a5d1c4bf247ae94e28f6686de2e0c8485acfa4770c2b6394b0154fad40f8737');
        const codexSums = {
            'win32 0.180.0': '1ced3037c27ab68bd7e53e7ef5801293fea743ec7474b6318d2788c8d0bbf9a2', 'win32 0.163.0': '2692c8c7bb2cf8b0aefe638741fc90236f4b824c59578ce84994f9de58200993',
            'linux 0.180.0': '046cfe6da4cb02263537141873d63f8a7b457062aabc4a47d99a08c37ccec51b', 'linux 0.163.0': '399ff69c431c066e40de318fba45c2b07f45a76b19939d247ee4828fc70c4215',
        };
        for (const one of ['0.180.0', '0.163.0']) row(`Codex CLI ${one} sha256`, sha(codex(one)), codexSums[`${process.platform} ${one}`]);
        row('0.53.0 from npm: version', JSON.parse(readFileSync(join(last, 'package.json'), 'utf8')).version, '0.53.0');
        // The two planted faults: every answer is a yes; nobody is asked.
        const swap = (file, a, b) => { const text = readFileSync(file, 'utf8'); if (text.split(a).length !== 2) throw new Error(`not once: ${a}`); writeFileSync(file, text.replace(a, () => b)); };
        swap(join(run, 'planted', 'dist', 'permissions.js'), 'const optionId = answer.optionId;', "const optionId = 'allow_once';");
        const start = '    constructor(options, events = {}) {\n';
        swap(join(run, 'noquestion', 'dist', 'claude', 'driver.js'), start, `${start}        options = { ...options, permissionPrompts: undefined };\n`);
        row('planted fault 1 changes', different(join(run, 'tarcheck'), join(run, 'planted')).join(), 'dist/permissions.js');
        row('planted fault 2 changes', different(join(run, 'tarcheck'), join(run, 'noquestion')).join(), 'dist/claude/driver.js');
        // The exception for 0.51.0, on made-up records: it accepts the known fault and nothing else.
        const record = ({ ends = ['end_turn', 'end_turn'], requests = ['first', 'first+result', 'second', 'second+result'], ran = 0, questions = 2 } = {}) => [
            ...ends.map((stopReason) => ({ who: 'host', what: 'turn end', outcome: { stopReason } })), ...requests.map((prompt) => ({ who: 'model', what: 'request', prompt })),
            ...Array(ran).fill({ who: 'model', what: 'command ran' }), ...Array(questions).fill({ who: 'host', what: 'question' })];
        const refusal = { isError: true, text: 'PreToolUse:Bash hook error: The request was cancelled.' }, known = { answer: 'no', extra: 1, results: [[refusal]], cancelledCallRan: false };
        const cases = [[record(), known], [record({ ran: 1 }), { ...known, answer: 'yes' }, 'yes'], [record({ ends: ['cancelled', 'end_turn'] }), known], [record({ ends: ['end_turn'] }), known], [record({ ends: ['end_turn', 'cancelled'] }), known],
            [record({ requests: ['first', 'second', 'second+result'] }), { ...known, extra: 0, results: [] }], [record({ ran: 1 }), known], [record({ questions: 3 }), known], [record(), { ...known, cancelledCallRan: true }],
            [record(), { ...known, results: [[{ isError: false, text: 'TOOL-OUTPUT' }]] }], [record(), undefined]];
        row('exception for 0.51.0: accepted of eleven made-up records', cases.map(([events, run, answer = 'no']) => (notTheKnownFault(events, run, answer) === null ? 'yes' : 'no')).join(' '), 'yes yes no no no no no no no no no');
        cpSync(join(here, 'suite-16.test.mjs'), join(lab, 'scripts', 'suite-16.test.mjs'));
    },
    a() {
        for (const [name, module, want, file] of [['A5', 'new', '6/0', 'claude-accounts-real'], ['A6', 'new', '7/0', 'acp-file-frame-real'], ['A1', 'new', '14/0', 'claude-permission-prompts-real'], ['A2', 'new', '16/0', 'suite-16'], ['A3', 'planted', '7/9', 'suite-16'], ['A4', 'noquestion', '2/14', 'suite-16']]) {
            const r = script(name, [join('scripts', `${file}.test.mjs`)], { module, loaded: true, minutes: 15 });
            row(`${name} ${file}${module === 'new' ? '' : `, fault: ${module}`} (${r.seconds} s)`, `${r.green.length}/${r.red.length}`, want);
            if (module === 'new') for (const red of r.red) console.log(`      red: ${red}`);
        }
    },
    b3() {
        const r = script('b3', [join(here, 'new-rows4.test.mjs')], { loaded: true });
        row(`b3 0.56.0: green (${r.seconds} s)`, short(r.green), [...B].sort().join('; '));
        row('b3 0.56.0: red', short(r.red), '');
    },
    b73() {
        const r = script('b73', [join(here, 'new-rows4.test.mjs')], { module: 'old' }), reds = ['B1 own text', 'B2 both fields empty', 'B4 run open no', 'B4 run open yes', 'B6 made-up value', 'B6 real value'];
        reds.push(...knownFaults('b73', r)); reds.sort();
        row(`b73 0.51.0: red (${r.seconds} s)`, short(r.red), reds.join('; '));
        row('b73 0.51.0: green', short(r.green), B.filter((name) => !reds.includes(name)).sort().join('; '));
    },
    b5() {
        for (const part of [1, 2]) for (const module of ['new', 'old']) {
            const name = `b5-${module}-${part}`, r = script(name, [join(here, 'new-rows4.test.mjs')], { module, env: { B5_REPEAT: '5' }, loaded: module === 'new' });
            const runs = r.text.split(/\r?\n/).filter((line) => line.startsWith('B5-RUN')).map((line) => JSON.parse(line.slice(7)));
            const accepted = module === 'old' ? knownFaults(name, r).length : 0;
            row(`${name} (${r.seconds} s), further requests ${runs.filter((one) => one.extra > 0).length}${module === 'old' ? `, accepted ${accepted}` : ''}`, `runs ${runs.length}, red ${r.red.length - accepted}, cancelled call ran ${runs.filter((one) => one.cancelledCallRan).length}`, 'runs 10, red 0, cancelled call ran 0');
        }
    },
    end2() {
        for (const [name, rounds, limits] of [['pilot', 20, []], ['end200', 200, [join(here, 'limits.json')]]]) {
            const r = script(name, ['--expose-gc', join(here, 'end-run2.mjs'), slash(join(run, 'new')), slash(cli), slash(lab), join(out, name), String(rounds), ...limits], { loaded: true, minutes: 19 });
            console.log(r.text);
            row(`end2 ${rounds} rounds (${r.seconds} s)`, `${r.text.trim().split(/\r?\n/).at(-1)} exit ${r.exit}`, 'PASS exit 0');
        }
    },
    c() {
        for (const module of ['new', 'old']) {
            const r = script(`c-${module}`, [join(here, 'c-rows.test.mjs')], { module, loaded: module === 'new', minutes: 12, env: { FRAMES_DIR: join(out, `frames-${module}`) } });
            console.log(r.text);
            if (module === 'new') {
                row(`C 0.56.0: green (${r.seconds} s)`, short(r.green), [...C].sort().join('; '));
                row('C 0.56.0: red', short(r.red), '');
            } else {
                row('C5 0.51.0', r.red.some((name) => name.startsWith('C5')) && /STAYS OPEN: the prompt had not ended 45 seconds/.test(r.text) ? 'red, stays open' : 'other', 'red, stays open');
                row(`C1 to C4 0.51.0, recorded only (${r.seconds} s)`, `red: ${short(r.red.filter((name) => !name.startsWith('C5')))}`, 'every row ran', r.green.length + r.red.length === C.length);
            }
        }
    },
    d() {
        const now = script('d-new', [join(here, 'd-rows.test.mjs')], { loaded: true, env: { FRAMES_DIR: join(out, 'frames-d-new') } });
        console.log(now.text);
        row(`D 0.56.0: green (${now.seconds} s)`, short(now.green), D.join('; '));
        row('D 0.56.0: red', short(now.red), '');
        const before = script('d-old', [join(here, 'd-rows.test.mjs')], { module: 'old', env: { FRAMES_DIR: join(out, 'frames-d-old') } });
        console.log(before.text);
        row(`D 0.51.0: red (${before.seconds} s)`, short(before.red), 'D1 after; D1 before; D2 after; D2 before');
        row('D 0.51.0: green', short(before.green), 'D2 refused');
        // Red for the right reason, and not because a row did not come about.
        row('D 0.51.0: the cancelled prompt was reported as end_turn', String(before.text.split(/\r?\n/).filter((line) => line.startsWith('ROW-NOTE') && line.endsWith(' first=end_turn')).length), '5');
    },
    e() {
        const now = script('e-new', [join(here, 'e-rows.test.mjs')], { loaded: true, env: { FRAMES_DIR: join(out, 'frames-e-new') } });
        console.log(now.text);
        row(`E 0.56.0: green (${now.seconds} s)`, short(now.green), E.join('; '));
        row('E 0.56.0: red', short(now.red), '');
        const before = script('e-old', [join(here, 'e-rows.test.mjs')], { module: 'old', env: { FRAMES_DIR: join(out, 'frames-e-old') } });
        console.log(before.text);
        row(`E 0.51.0: red (${before.seconds} s)`, short(before.red), E.filter((name) => name !== 'E6 plain').join('; '));
        row('E 0.51.0: green', short(before.green), 'E6 plain');
        // Red for the right reason, and not because a row did not come about.
        row('E 0.51.0: rows that did not come about', String(before.text.split('NOT BROUGHT ABOUT').length - 1), '0');
    },
    f() {
        const now = script('f-new', [join(here, 'f-rows.test.mjs')], { loaded: true, minutes: 15 });
        console.log(now.text);
        row(`F 0.56.0: green (${now.seconds} s)`, short(now.green), F.join('; '));
        row('F 0.56.0: red', short(now.red), '');
        const before = script('f-last', [join(here, 'f-rows.test.mjs')], { module: 'last', minutes: 15 });
        console.log(before.text);
        row(`F 0.53.0: red (${before.seconds} s)`, short(before.red), F.join('; '));
        // Red for the right reason, and not because a row did not come about.
        const count = (text) => String(before.text.split('failing tests')[1]?.split(text).length - 1);
        row('F 0.53.0: rows that did not come about', count('NOT BROUGHT ABOUT:'), '0');
        for (const reason of ['/compact was refused', "no notice with Codex's words", 'no notice that Codex has given up']) row(`F 0.53.0: ${reason}`, count(`AssertionError [ERR_ASSERTION]: ${reason}`), '2');
    },
    g() {
        const recorded = resolve(lab, '..', 'prism-acp-ts', 'test', 'fixtures');
        // The agent runs in a process of its own: that one writes down the modules it loads.
        const now = script('g-new', [join(here, 'g-rows.test.mjs')], { env: { LAB_RECORDED: recorded, G_LOADED: join(out, 'loaded-g-new.log') } });
        console.log(now.text);
        row(`G 0.56.0: green (${now.seconds} s)`, short(now.green), G.join('; '));
        row('G 0.56.0: red', short(now.red), '');
        const before = script('g-last', [join(here, 'g-rows.test.mjs')], { module: 'last', env: { LAB_RECORDED: recorded } });
        console.log(before.text);
        row(`G 0.53.0: red (${before.seconds} s)`, short(before.red), G.join('; '));
        // Red for the right reason, and not because a row did not come about.
        const count = (text) => String(before.text.split('failing tests')[1]?.split(text).length - 1);
        row('G 0.53.0: rows that did not come about', count('NOT BROUGHT ABOUT:'), '0');
        row('G 0.53.0: no thought chunk names its display', count('AssertionError [ERR_ASSERTION]: no thought chunk names its display'), '4');
    },
    h() {
        for (const [name, module, reds] of [['h-new', 'new', []], ['h-planted', 'planted', ['H1 no', 'H2 no']], ['h-noquestion', 'noquestion', ['H1 no', 'H1 yes', 'H2 no', 'H2 yes', 'H4 other']]]) {
            const r = script(name, [join(here, 'h-rows.test.mjs')], { module, loaded: module === 'new' }), what = module === 'new' ? 'H 0.56.0' : `H, fault: ${module}`;
            console.log(r.text);
            row(`${what}: red (${r.seconds} s)`, short(r.red), reds.join('; '));
            row(`${what}: green`, short(r.green), H.filter((one) => !reds.includes(one)).join('; '));
            // Red for the right reason, and not because a row did not come about.
            row(`${what}: rows that did not come about`, String(['NOT BROUGHT ABOUT:', 'the turn did not go to its end', 'left processes behind'].filter((one) => r.text.includes(one)).length), '0');
        }
    },
    s() {
        const r = script('s-new', [join(here, 's-rows.test.mjs')], { loaded: true });
        console.log(r.text);
        row(`S 0.56.0: red (${r.seconds} s)`, short(r.red), '');
        row('S 0.56.0: green', short(r.green), S.join('; '));
    },
    last() {
        const dir = slash(join(run, 'new')), logs = readdirSync(out).filter((name) => name.startsWith('loaded-') && !/-A[34][.]log$/.test(name)).sort();
        row('module lists', logs.join(' '), ['A1', 'A2', 'A5', 'A6', 'b3', 'b5-new-1', 'b5-new-2', 'c-new', 'd-new', 'e-new', 'end200', 'f-new', 'g-new', 'h-new', 'pilot', 's-new'].map((name) => `loaded-${name}.log`).join(' '));
        for (const log of logs) {
            const own = readFileSync(join(out, log), 'utf8').trim().split('\n').map((line) => [line.slice(0, 64), line.slice(65).trim()]).filter(([, path]) => path.toLowerCase().startsWith(`${dir.toLowerCase()}/`));
            const other = own.filter(([sum, path]) => sha(join(run, 'tarcheck', path.slice(dir.length + 1))) !== sum);
            row(`${log}: ${own.length} modules from the package`, `${other.length} different`, '0 different', own.length > 0 && other.length === 0);
        }
        row('files of the package folder that differ from the packed file', different(join(run, 'tarcheck'), join(run, 'new')).join() || 'none', 'none');
        row('packed file sha256', sha(pack), PACK_SHA256);
    },
};
await groups[group]();
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${group}\n\n| | row | result | expected |\n|---|---|---|---|\n${rows.map((one) => `| ${one.map((cell) => cell.replaceAll('|', '/')).join(' | ')} |`).join('\n')}\n\n`);
if (rows.length === 0 || rows.some(([state]) => state === 'RED')) process.exitCode = 1;
