// --- Network guard: installed before anything else is loaded ---------------------------------------------------
// The packed package reaches the network through fetch and, for a guarded media fetch, through Node's own http client.
// So the guard sits in two places: fetch is limited to the origins this run allows, and below every client a socket may
// only connect to the host and port of those origins. In --loopback that is the loopback fake alone.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

const MODE = process.argv[2];
if (MODE !== '--live' && MODE !== '--loopback') throw new Error('Usage: node scenario.mjs --live | --loopback');
// Real providers are called from GitHub Actions only, never from a person's machine.
if (MODE === '--live' && process.env.GITHUB_ACTIONS !== 'true') throw new Error('--live runs in GitHub Actions only.');

const LIVE_ORIGINS = ['https://api.anthropic.com', 'https://api.openai.com'];
const allowedOrigins = new Set(MODE === '--live' ? LIVE_ORIGINS : []);
const blocked = [];
let letThrough = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (!allowedOrigins.has(url.origin)) {
        blocked.push(url.origin);
        return Promise.reject(new Error(`The network guard refused ${url.origin}.`));
    }
    letThrough += 1;
    return realFetch(input, init);
};
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guardedConnect(...args) {
    // Node's own clients hand their arguments over as one list; a direct caller gives options, or a port and a host.
    const given = Array.isArray(args[0]) ? args[0][0] : args[0];
    const options = typeof given === 'object' && given !== null ? given : { port: given, host: typeof args[1] === 'string' ? args[1] : undefined };
    const target = options.path ? `pipe ${options.path}` : `${options.host ?? 'localhost'}:${options.port}`;
    const allowed = [...allowedOrigins].map(origin => new URL(origin)).map(url => `${url.hostname}:${url.port || (url.protocol === 'https:' ? 443 : 80)}`);
    if (!allowed.includes(target)) {
        blocked.push(`socket ${target}`);
        throw new Error(`The network guard refused a socket to ${target}.`);
    }
    return connect.apply(this, args);
};
// Prove the guard is live before trusting it: each refusal recorded must be exactly the probe's own.
async function mustBlock(name, attempt, expected) {
    try {
        await attempt();
    } catch {
        // expected: the guard is live
    }
    if (blocked.length !== 1 || !expected.includes(blocked[0])) throw new Error(`The network guard is not live for ${name}: ${JSON.stringify(blocked)}`);
    blocked.length = 0;
}
const get = (module, url) => new Promise((done, failed) => { module.get(url, done).on('error', failed); });
await mustBlock('fetch', () => globalThis.fetch('https://example.com/'), ['https://example.com']);
await mustBlock('node:http', () => get(http, 'http://example.com/'), ['socket example.com:80']);
await mustBlock('node:https', () => get(https, 'https://example.com/'), ['socket example.com:443']);
await mustBlock('node:net', () => net.connect(80, '93.184.216.34'), ['socket 93.184.216.34:80']);

// --- The package, resolved by name from the consumer project, from an installed tarball -----------------------
// Lab consumer scenario for @particle-academy/prism (prism-ts), the TypeScript port of Prism core.
//
// It proves a candidate the way a consumer meets it: the packed tarball, installed into a throwaway project, public
// exports only. For Anthropic and for OpenAI Responses, each over text and over stream:
//   a. one turn in which the model must call a local `add` tool;
//   b. the call answered with a tool result;
//   c. the whole history persisted as a consumer persists it: toObject(), JSON, messageFromObject(), additionalContent kept;
//   d. the history replayed in a NEW request, which the provider must accept (HTTP 200) and answer with the tool's result.
// The OpenAI stream case is the G-432 case: a streamed call has no result id. The text cases store the provider's
// content the way this package stores a turn's replay state, WITHOUT the tool calls, which is the G-416 case.
// Two controls run first: a tool result with no call before it must be REFUSED by the package, by name and before any
// request is sent. In --loopback the fake must also refuse the same result when it is sent past the package, or nothing
// here could tell a broken pairing from a working one.
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const PACKAGE = '@particle-academy/prism';
const here = dirname(fileURLToPath(import.meta.url));
const installed = join(here, 'node_modules', ...PACKAGE.split('/'));
const entry = fileURLToPath(import.meta.resolve(PACKAGE));
if (!entry.startsWith(installed + sep)) throw new Error(`${PACKAGE} resolved outside the consumer project: ${entry}`);
if (lstatSync(installed).isSymbolicLink() || realpathSync(installed) !== installed) throw new Error(`${PACKAGE} is a link, not an installed artifact.`);
const lockFile = join(here, 'package-lock.json');
if (!existsSync(lockFile)) throw new Error('The consumer project has no package-lock.json.');
const resolved = JSON.parse(readFileSync(lockFile, 'utf8')).packages?.[`node_modules/${PACKAGE}`]?.resolved ?? '';
if (!/^file:.+\.tgz$/.test(resolved)) throw new Error(`${PACKAGE} was not installed from a packed tarball (resolved: ${resolved || 'none'}).`);
const version = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')).version;
console.log(`Installed ${PACKAGE} ${version} from ${resolved}`);
if (process.env.PRISM_TS_SHA) console.log(`Candidate commit: ${process.env.PRISM_TS_SHA}`);
console.log(`Mode: ${MODE === '--live' ? 'live providers' : 'loopback fake providers'}`);

const prism = await import(PACKAGE);
const {
    AssistantMessage, ErrorEvent, Image, Prism, PrismError, StreamEndEvent, TextDeltaEvent, Tool, ToolCall, ToolCallEvent, ToolChoice,
    ToolResult, ToolResultMessage, UserMessage, fetchStreamTransport, fetchTransport, messageFromObject,
} = prism;
for (const [name, value] of Object.entries({ AssistantMessage, ErrorEvent, Image, Prism, PrismError, StreamEndEvent, TextDeltaEvent, Tool, ToolCall, ToolCallEvent, ToolResult, ToolResultMessage, UserMessage, fetchStreamTransport, fetchTransport, messageFromObject })) {
    if (typeof value !== 'function') throw new Error(`${PACKAGE} does not export ${name}.`);
}
if (ToolChoice?.Any === undefined) throw new Error(`${PACKAGE} does not export ToolChoice.Any.`);

// The package's own guarded media fetch, whichever client it uses, must meet the guard too.
await mustBlock('fetchPublic()', () => Image.fromUrl('http://93.184.216.34/x').fetchPublic(), ['http://93.184.216.34', 'socket 93.184.216.34:80']);

// --- Endpoints and models ---------------------------------------------------------------------------------------
// Small, current models: the two the Lab's own provider request-shape check uses (app/Lab/ProviderFollowupPlan.php).
const MODELS = Object.freeze({ anthropic: 'claude-haiku-5-5', openai: 'gpt-6-luna' });
// Every *-4-* model is retired.
for (const model of Object.values(MODELS)) if (/-4-/.test(model)) throw new Error(`Retired model: ${model}`);
// Output bounds: enough for one tool call or a one-line answer, with room for OpenAI reasoning tokens.
const MAX_TOKENS = Object.freeze({ anthropic: 128, openai: 512 });

let fake = null;
let A = 1234;
let B = 5678;
if (MODE === '--loopback') {
    const fakeModule = await import(new URL('./fake-providers.mjs', import.meta.url));
    ({ A, B } = fakeModule);
    fake = await fakeModule.startFakeProviders();
    allowedOrigins.add(fake.origin);
    // Configuration, never a per-call url: the package reads these, and a configured url may be loopback.
    process.env.ANTHROPIC_URL = `${fake.origin}/v1`;
    process.env.OPENAI_URL = `${fake.origin}/v1`;
    process.env.ANTHROPIC_API_KEY = 'loopback-not-a-key';
    process.env.OPENAI_API_KEY = 'loopback-not-a-key';
} else {
    // Live: the official endpoints, and the package's default Responses format. Only whether these are SET is read.
    for (const name of ['ANTHROPIC_URL', 'OPENAI_URL', 'OPENAI_API_FORMAT']) {
        if (process.env[name] !== undefined) throw new Error(`${name} must not be set for the live run.`);
    }
}
const SUM = String(A + B);

// --- Rig ------------------------------------------------------------------------------------------------------
const add = new Tool()
    .as('add')
    .for('Add two integers and return their sum.')
    .withNumberParameter('a', 'The first integer.')
    .withNumberParameter('b', 'The second integer.')
    .using(({ a, b }) => String(Number(a) + Number(b)));

const SYSTEM = 'You are a terse calculator. Use the add tool for arithmetic. After the tool answers, reply with the sum as digits only.';
const PROMPT = `What is ${A} + ${B}? Use the add tool.`;

/**
 * The function_call items a request body sends (OpenAI Responses), by item id and call_id. Only the BODY is read; the
 * request's headers, which carry the key, are never touched.
 */
function sentFunctionCalls(body) {
    try {
        const input = JSON.parse(body)?.input;
        return Array.isArray(input) ? input.filter(item => item?.type === 'function_call').map(item => ({ id: item.id ?? null, call_id: item.call_id ?? null })) : [];
    } catch {
        return [];
    }
}

/**
 * The package's own transports, wrapped to record each response's status, the parsed body of a non-stream one, and
 * the provider's own error body, in full, for any response that is not a 2xx. The request's headers are never read.
 */
function recorder() {
    const calls = [];
    return {
        calls,
        transport: async request => {
            const response = await fetchTransport(request);
            calls.push({ status: response.status, body: response.body, sent: sentFunctionCalls(request.body), error: response.status >= 300 ? response.rawBody : undefined });
            return response;
        },
        streamTransport: async request => {
            const response = await fetchStreamTransport(request);
            const call = { status: response.status, body: null, sent: sentFunctionCalls(request.body) };
            calls.push(call);
            if (response.status < 300) return response;
            // Tee the error body as the package reads it, so the provider's exact answer is on record.
            const { chunks } = response;
            call.error = '';
            return { ...response, chunks: (async function* tee() { for await (const chunk of chunks) { call.error += chunk; yield chunk; } })() };
        },
    };
}

/** What each request of a case sent and got back: status, the function_call ids sent, and any provider error verbatim. */
const exchanges = rec => rec.calls.map(call => ({ status: call.status, ...(call.sent.length ? { sent_function_calls: call.sent } : {}), ...(call.error !== undefined ? { provider_error: call.error } : {}) }));

class Failure extends Error {}
function must(condition, message) {
    if (!condition) throw new Failure(message);
}

/** A text consumer cannot read a turn that ends on tool calls from asText(); the package refuses it. Read the body it was handed. */
function turnFromBody(provider, body) {
    if (provider === 'anthropic') {
        const blocks = Array.isArray(body?.content) ? body.content : [];
        const toolCalls = blocks.filter(block => block.type === 'tool_use').map(block => new ToolCall(block.id, block.name, block.input));
        const text = blocks.filter(block => block.type === 'text').map(block => block.text).join('');
        // Stored the way this package stores a turn's replay state: the provider's blocks without the tool_use blocks,
        // which the message carries as its tool calls. That is the shape G-416 is about.
        const stored = blocks.filter(block => block.type !== 'tool_use');
        return { message: new AssistantMessage(text, toolCalls, { content_blocks: stored, stop_reason: body?.stop_reason ?? null }), stored: `content_blocks: ${stored.length}` };
    }
    const output = Array.isArray(body?.output) ? body.output : [];
    const toolCalls = output.filter(item => item.type === 'function_call').map(item => new ToolCall(item.id, item.name, item.arguments, typeof item.call_id === 'string' ? item.call_id : null));
    const text = output.filter(item => item.type === 'message').flatMap(item => item.content ?? []).filter(part => part.type === 'output_text').map(part => part.text).join('');
    // Likewise without the function_call items (the package's own responseReplayItems drops them from a stored turn).
    const stored = output.filter(item => item.type !== 'function_call');
    return { message: new AssistantMessage(text, toolCalls, stored.length > 0 ? { output_items: stored } : {}), stored: `output_items: ${stored.length}` };
}

/** Drain a stream as a consumer does: deltas into text, calls into tool calls; an error event fails the turn. */
async function drain(events) {
    let text = '';
    const toolCalls = [];
    let end = null;
    for await (const event of events) {
        if (event instanceof TextDeltaEvent) text += event.delta;
        else if (event instanceof ToolCallEvent) toolCalls.push(event.toolCall);
        else if (event instanceof ErrorEvent) throw new Failure(`stream error event ${event.code}: ${event.message}`);
        else if (event instanceof StreamEndEvent) end = event;
    }
    must(end !== null, 'the stream ended without a StreamEndEvent');
    return { text, toolCalls, finishReason: end.finishReason };
}

const request = (provider, rec) => Prism.text()
    .using(provider, MODELS[provider], { transport: rec.transport, streamTransport: rec.streamTransport })
    .withSystemPrompt(SYSTEM)
    .withTools([add])
    .withMaxTokens(MAX_TOKENS[provider]);

const digits = text => text.replace(/[\s,._]/g, '');
const short = text => (text.length > 160 ? `${text.slice(0, 157)}...` : text);
const describe = error => (error instanceof PrismError ? `PrismError ${error.code}${error.httpStatus ? ` (HTTP ${error.httpStatus})` : ''}: ${short(String(error.message))}` : short(String(error?.message ?? error)));

/** A request with a tool result and no call, as it would go out if nothing stopped it. */
const UNPAIRED = Object.freeze({
    anthropic: { path: '/v1/messages', headers: { 'x-api-key': 'loopback-not-a-key', 'anthropic-version': '2023-06-01' }, body: { model: MODELS.anthropic, max_tokens: 1, tools: [{ name: 'add', input_schema: { type: 'object' } }], messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_lab_unpaired', content: SUM }] }] } },
    openai: { path: '/v1/responses', headers: { authorization: 'Bearer loopback-not-a-key' }, body: { model: MODELS.openai, input: [{ type: 'function_call_output', call_id: 'call_lab_unpaired', output: SUM }] } },
});

/** The control: a tool result with no call before it. The package must refuse it by name, and nothing may be sent. */
async function control(provider) {
    const rec = recorder();
    const result = { case: `${provider} control: an unpaired tool result is refused before sending`, provider, mode: 'text', model: MODELS[provider] };
    const before = { letThrough, arrived: fake?.requests.length ?? 0 };
    try {
        let refused = null;
        try {
            await request(provider, rec).withMessages([
                new UserMessage(PROMPT),
                new ToolResultMessage([new ToolResult('call_lab_unpaired', 'add', { a: A, b: B }, SUM, 'call_lab_unpaired')]),
            ]).asText();
        } catch (error) {
            refused = error;
        }
        must(refused instanceof PrismError && refused.code === 'unresolved_tool_result', `expected PrismError unresolved_tool_result, got ${refused === null ? 'a response' : describe(refused)}`);
        must(rec.calls.length === 0 && letThrough === before.letThrough, `a request was sent (HTTP ${rec.calls.map(call => call.status).join(', ') || 'none recorded'})`);
        if (fake !== null) {
            must(fake.requests.length === before.arrived, 'a request reached the loopback server');
            const { path, headers, body } = UNPAIRED[provider];
            const answer = await globalThis.fetch(`${fake.origin}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
            must(answer.status === 400 && fake.requests.length === before.arrived + 1, `the fake answered the unpaired result with HTTP ${answer.status}, not 400`);
        }
        return { ...result, statuses: [], exchanges: [], pass: true, detail: describe(refused) };
    } catch (error) {
        return { ...result, statuses: rec.calls.map(call => call.status), exchanges: exchanges(rec), pass: false, error: describe(error) };
    }
}

async function runCase(provider, mode) {
    const rec = recorder();
    const name = `${provider} ${mode}${provider === 'openai' && mode === 'stream' ? ' (G-432: a call with no result id)' : ''}`;
    const result = { case: name, provider, mode, model: MODELS[provider] };
    try {
        const user = new UserMessage(PROMPT);

        // a. One turn in which the model must call add.
        let assistant;
        if (mode === 'text') {
            let refused = null;
            try {
                await request(provider, rec).withMessages([user]).withToolChoice(ToolChoice.Any).asText();
            } catch (error) {
                refused = error;
            }
            must(rec.calls[0]?.status === 200, `turn 1: expected HTTP 200, got ${rec.calls[0]?.status ?? 'no request'} (${describe(refused)})`);
            must(refused instanceof PrismError && refused.code === 'tool_loop_not_supported', `turn 1: expected tool_loop_not_supported, got ${refused === null ? 'a response' : describe(refused)}`);
            const turn = turnFromBody(provider, rec.calls[0].body);
            assistant = turn.message;
            result.stored = turn.stored;
        } else {
            const turn = await drain(request(provider, rec).withMessages([user]).withToolChoice(ToolChoice.Any).asStream());
            must(rec.calls[0]?.status === 200, `turn 1: expected HTTP 200, got ${rec.calls[0]?.status ?? 'no request'}`);
            // A stream hands a consumer no provider content to store.
            assistant = new AssistantMessage(turn.text, turn.toolCalls, {});
            result.stored = 'none (a stream carries no provider content)';
        }
        must(assistant.toolCalls.length > 0, 'turn 1: the model made no tool call');
        must(assistant.toolCalls.every(call => call.name === 'add'), `turn 1: unexpected tool ${assistant.toolCalls.map(call => call.name).join(', ')}`);
        result.tool_calls = assistant.toolCalls.length;
        result.result_id = assistant.toolCalls.every(call => call.resultId === null) ? 'none' : 'present';
        if (provider === 'openai' && mode === 'stream') must(result.result_id === 'none', 'G-432: the streamed OpenAI call carries a result id, so this case no longer proves the no-result-id path');

        // b. Answer every call with a tool result.
        const results = assistant.toolCalls.map(call => {
            const args = call.parsedArguments();
            return new ToolResult(call.id, call.name, args, String(Number(args.a) + Number(args.b)), call.resultId);
        });
        must(results.some(item => item.result === SUM), `turn 1: the model did not add ${A} and ${B} (got ${results.map(item => item.result).join(', ')})`);

        // c. Persist the conversation as a consumer does, and read it back.
        const stored = JSON.stringify([user, assistant, new ToolResultMessage(results)].map(message => message.toObject()));
        const history = JSON.parse(stored).map(object => messageFromObject(object));
        must(history[1] instanceof AssistantMessage, 'persist: the assistant message did not come back as one');
        must(isDeepStrictEqual(history[1].additionalContent, assistant.additionalContent), 'persist: additionalContent did not survive the round trip');
        must(isDeepStrictEqual(history[1].toolCalls.map(call => call.toObject()), assistant.toolCalls.map(call => call.toObject())), 'persist: the tool calls did not survive the round trip');

        // d. Replay the whole history in a new request; the provider must accept it and answer with the tool's result.
        let finalText;
        if (mode === 'text') {
            let response = null;
            let failure = null;
            try {
                response = await request(provider, rec).withMessages(history).asText();
            } catch (error) {
                failure = error;
            }
            must(rec.calls[1]?.status === 200, `replay: expected HTTP 200, got ${rec.calls[1]?.status ?? 'no request'} (${describe(failure)})`);
            must(response !== null, `replay: ${describe(failure)}`);
            finalText = response.text;
        } else {
            let turn = null;
            try {
                turn = await drain(request(provider, rec).withMessages(history).asStream());
            } catch (error) {
                must(rec.calls[1]?.status === 200, `replay: expected HTTP 200, got ${rec.calls[1]?.status ?? 'no request'} (${describe(error)})`);
                throw error;
            }
            must(rec.calls[1]?.status === 200, `replay: expected HTTP 200, got ${rec.calls[1]?.status ?? 'no request'}`);
            must(turn.toolCalls.length === 0, 'replay: the model called a tool again instead of answering');
            finalText = turn.text;
        }
        result.final = short(finalText);
        must(digits(finalText).includes(SUM), `replay: the final answer does not contain ${SUM}`);
        return { ...result, statuses: rec.calls.map(call => call.status), exchanges: exchanges(rec), pass: true };
    } catch (error) {
        return { ...result, statuses: rec.calls.map(call => call.status), exchanges: exchanges(rec), pass: false, error: describe(error) };
    }
}

// --- Run ------------------------------------------------------------------------------------------------------
const results = [];
for (const provider of ['anthropic', 'openai']) {
    results.push(await control(provider));
    for (const mode of ['text', 'stream']) results.push(await runCase(provider, mode));
}
if (fake !== null) await fake.close();

for (const result of results) {
    console.log(`${result.pass ? 'PASS' : 'FAIL'}  ${result.case}  [${result.model}; HTTP ${result.statuses.join(', ') || '-'}]`);
    for (const key of ['stored', 'tool_calls', 'result_id', 'final', 'detail', 'error']) if (result[key] !== undefined) console.log(`      ${key}: ${result[key]}`);
    // Every request in full: the function_call item ids and call_ids it sent, and the provider's exact error body.
    for (const [at, exchange] of (result.exchanges ?? []).entries()) {
        const sent = exchange.sent_function_calls?.map(call => `id=${call.id} call_id=${call.call_id}`).join('; ');
        console.log(`      request ${at + 1}: HTTP ${exchange.status}${sent ? `; sent function_call ${sent}` : ''}`);
        if (exchange.provider_error !== undefined) console.log(`      request ${at + 1} provider response: ${exchange.provider_error}`);
    }
}
writeFileSync(join(here, 'results.json'), `${JSON.stringify({ package: PACKAGE, version, commit: process.env.PRISM_TS_SHA ?? null, mode: MODE.slice(2), models: MODELS, results }, null, 2)}\n`);
if (blocked.length > 0) {
    console.log(`FAIL  the network guard refused: ${[...new Set(blocked)].join(', ')}`);
    process.exitCode = 1;
}
const failed = results.filter(result => !result.pass).length;
console.log(`${results.length - failed} of ${results.length} passed.`);
if (failed > 0) process.exitCode = 1;
