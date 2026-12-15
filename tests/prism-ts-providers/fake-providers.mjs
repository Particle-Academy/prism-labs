// A loopback stand-in for the two provider endpoints the prism-ts lane calls: Anthropic Messages and OpenAI Responses.
//
// It exists to check the lane's WIRING without a key or a network: scenario.mjs --loopback points the packed package at it.
// It is not a substitute for the providers, and the lane's live job is what proves a candidate. What it does copy is the
// one rule this lane is about, refused the way the providers refuse it, with a 400:
//
//   Anthropic: every tool_result must answer a tool_use in the assistant turn just before it, and every tool_use must be
//              answered in the turn just after it. A request carrying either needs `tools`.
//   OpenAI:    a function_call and a function_call_output need a string call_id; every output must answer an earlier
//              call; every call must have an output; a reasoning item must be followed by the item it belongs to.
//
// It listens on 127.0.0.1 only, on a port the OS picks, and makes no outbound connection.

import { createServer } from 'node:http';

export const A = 1234;
export const B = 5678;

const ANTHROPIC_TOOL_USE_ID = 'toolu_lab_1';
const OPENAI_CALL = Object.freeze({ id: 'fc_lab_1', call_id: 'call_lab_1' });

function refuse(provider, message) {
    return {
        status: 400,
        body: provider === 'anthropic'
            ? { type: 'error', error: { type: 'invalid_request_error', message } }
            : { error: { type: 'invalid_request_error', code: null, param: null, message } },
    };
}

// --- Anthropic --------------------------------------------------------------------------------------------------
const blocksOf = message => (Array.isArray(message?.content) ? message.content.filter(block => block && typeof block === 'object') : []);

export function anthropicProblem(body) {
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    if (messages.length === 0) return 'messages: at least one message is required';
    const usesTools = messages.some(message => blocksOf(message).some(block => block.type === 'tool_use' || block.type === 'tool_result'));
    if (usesTools && (!Array.isArray(body.tools) || body.tools.length === 0)) return 'Requests which include `tool_use` or `tool_result` blocks must define tools.';
    for (const [at, message] of messages.entries()) {
        for (const result of blocksOf(message).filter(block => block.type === 'tool_result')) {
            const before = messages[at - 1];
            if (message.role !== 'user' || before?.role !== 'assistant' || !blocksOf(before).some(block => block.type === 'tool_use' && block.id === result.tool_use_id)) {
                return `messages.${at}.content: unexpected \`tool_use_id\` found in \`tool_result\` blocks: ${result.tool_use_id}. Each \`tool_result\` block must have a corresponding \`tool_use\` block in the previous message.`;
            }
        }
        if (message.role !== 'assistant') continue;
        for (const use of blocksOf(message).filter(block => block.type === 'tool_use')) {
            if (!blocksOf(messages[at + 1]).some(block => block.type === 'tool_result' && block.tool_use_id === use.id)) {
                return `messages.${at}: \`tool_use\` ids were found without \`tool_result\` blocks immediately after: ${use.id}.`;
            }
        }
    }
    return null;
}

function resultText(content) {
    if (typeof content === 'string') return content;
    return (Array.isArray(content) ? content : []).filter(part => part?.type === 'text').map(part => part.text).join('');
}

function anthropicReply(body, sequence) {
    const last = body.messages.at(-1);
    const answered = blocksOf(last).find(block => block.type === 'tool_result');
    const content = answered
        ? [{ type: 'text', text: `The sum is ${resultText(answered.content)}.` }]
        : [{ type: 'tool_use', id: ANTHROPIC_TOOL_USE_ID, name: 'add', input: { a: A, b: B } }];
    return {
        id: `msg_lab_${sequence}`, type: 'message', role: 'assistant', model: body.model, content,
        stop_reason: answered ? 'end_turn' : 'tool_use', stop_sequence: null, usage: { input_tokens: 20, output_tokens: 8 },
    };
}

function anthropicEvents(message) {
    const events = [['message_start', { type: 'message_start', message: { ...message, content: [], stop_reason: null, usage: { input_tokens: 20, output_tokens: 1 } } }]];
    for (const [index, block] of message.content.entries()) {
        if (block.type === 'text') {
            events.push(['content_block_start', { type: 'content_block_start', index, content_block: { type: 'text', text: '' } }]);
            events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text: block.text } }]);
        } else {
            events.push(['content_block_start', { type: 'content_block_start', index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } }]);
            events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } }]);
        }
        events.push(['content_block_stop', { type: 'content_block_stop', index }]);
    }
    events.push(['message_delta', { type: 'message_delta', delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: 8 } }]);
    events.push(['message_stop', { type: 'message_stop' }]);
    return events;
}

// --- OpenAI Responses -----------------------------------------------------------------------------------------
export function openaiProblem(body) {
    const input = Array.isArray(body?.input) ? body.input : null;
    if (input === null || input.length === 0) return "Missing required parameter: 'input'.";
    const calls = new Set();
    for (const [at, item] of input.entries()) {
        if (item?.type === 'function_call' || item?.type === 'function_call_output') {
            if (typeof item.call_id !== 'string' || item.call_id === '') return `Invalid type for 'input[${at}].call_id': expected a string, but got ${JSON.stringify(item.call_id ?? null)} instead.`;
        }
        if (item?.type === 'function_call') calls.add(item.call_id);
        if (item?.type === 'function_call_output' && !calls.has(item.call_id)) return `No tool call found for function call output with call_id ${item.call_id}.`;
        if (item?.type === 'reasoning') {
            const next = input[at + 1];
            if (!(next?.type === 'function_call' || next?.type === 'message' || next?.role === 'assistant')) return `Item '${item.id}' of type 'reasoning' was provided without its required following item.`;
        }
    }
    const outputs = new Set(input.filter(item => item?.type === 'function_call_output').map(item => item.call_id));
    for (const call of calls) if (!outputs.has(call)) return `No tool output found for function call ${call}.`;
    return null;
}

function openaiReply(body, sequence) {
    const answered = body.input.findLast(item => item?.type === 'function_call_output');
    const output = answered
        ? [{ type: 'message', id: `msg_lab_${sequence}`, status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: `The sum is ${answered.output}.`, annotations: [] }] }]
        : [
            { type: 'reasoning', id: `rs_lab_${sequence}`, summary: [] },
            { type: 'function_call', id: OPENAI_CALL.id, call_id: OPENAI_CALL.call_id, name: 'add', arguments: JSON.stringify({ a: A, b: B }), status: 'completed' },
        ];
    return {
        id: `resp_lab_${sequence}`, object: 'response', created_at: 1, status: 'completed', model: body.model, output,
        usage: { input_tokens: 20, input_tokens_details: { cached_tokens: 0 }, output_tokens: 8, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 28 },
    };
}

function openaiEvents(response) {
    const events = [['response.created', { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } }]];
    for (const [index, item] of response.output.entries()) {
        events.push(['response.output_item.added', { type: 'response.output_item.added', output_index: index, item_id: item.id, item: { ...item, status: 'in_progress' } }]);
        if (item.type === 'message') {
            const text = item.content[0].text;
            events.push(['response.output_text.delta', { type: 'response.output_text.delta', output_index: index, item_id: item.id, content_index: 0, delta: text }]);
            events.push(['response.output_text.done', { type: 'response.output_text.done', output_index: index, item_id: item.id, content_index: 0, text }]);
        }
        events.push(['response.output_item.done', { type: 'response.output_item.done', output_index: index, item_id: item.id, item }]);
    }
    events.push(['response.completed', { type: 'response.completed', response }]);
    return events;
}

// --- Server ---------------------------------------------------------------------------------------------------
/** Start the fake on 127.0.0.1. Resolves to { origin, requests, close }; `requests` records path, stream and status only. */
export function startFakeProviders() {
    const requests = [];
    let sequence = 0;
    const server = createServer((request, response) => {
        const chunks = [];
        request.on('data', chunk => chunks.push(chunk));
        request.on('end', () => {
            sequence += 1;
            const provider = request.url === '/v1/messages' ? 'anthropic' : request.url === '/v1/responses' ? 'openai' : null;
            let body = null;
            try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* refused below */ }
            const authenticated = provider === 'anthropic'
                ? typeof request.headers['x-api-key'] === 'string' && request.headers['x-api-key'] !== '' && typeof request.headers['anthropic-version'] === 'string'
                : /^Bearer \S+$/.test(request.headers.authorization ?? '');
            let outcome;
            if (request.method !== 'POST' || provider === null) outcome = { status: 404, body: { error: { message: 'Not found.' } } };
            else if (!authenticated) outcome = { status: 401, body: { error: { message: 'Missing credentials.' } } };
            else if (body === null || typeof body !== 'object') outcome = refuse(provider, 'The request body is not JSON.');
            else {
                const problem = provider === 'anthropic' ? anthropicProblem(body) : openaiProblem(body);
                if (problem !== null) outcome = refuse(provider, problem);
                else outcome = { status: 200, body: provider === 'anthropic' ? anthropicReply(body, sequence) : openaiReply(body, sequence) };
            }
            const stream = body?.stream === true;
            requests.push({ provider, stream, status: outcome.status });
            if (stream && outcome.status === 200) {
                response.writeHead(200, { 'content-type': 'text/event-stream' });
                for (const [event, data] of provider === 'anthropic' ? anthropicEvents(outcome.body) : openaiEvents(outcome.body)) {
                    response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
                }
                response.end();
                return;
            }
            response.writeHead(outcome.status, { 'content-type': 'application/json' });
            response.end(JSON.stringify(outcome.body));
        });
    });
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            resolve({ origin: `http://127.0.0.1:${port}`, requests, close: () => new Promise(done => server.close(done)) });
        });
    });
}
