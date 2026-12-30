// The model of the endurance run, in a process of its own. It tells the parent which prompt arrived. It never answers a
// prompt that is going to be cancelled, and answers PROMPT-final with "done".
import { createServer } from 'node:http';
const server = createServer(async (request, response) => {
    response.on('error', () => {});
    let raw = '';
    try { for await (const chunk of request) raw += chunk; } catch { return; }
    if (!request.url.includes('/messages') || request.url.includes('count_tokens')) { response.writeHead(404); response.end('{}'); return; }
    const body = JSON.parse(raw), tools = (body.tools ?? []).length > 0;
    const name = [...JSON.stringify(body.messages).matchAll(/PROMPT-(\w+)/g)].at(-1)?.[1] ?? null;
    if (tools) { process.send({ got: name, bytes: raw.length }); if (name !== 'final') return; }
    const message = { id: 'msg_end', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 5, output_tokens: 5 } };
    if (!body.stream) { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(message)); return; }
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const event = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    event('message_start', { message: { ...message, content: [], stop_reason: null } });
    event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'done' } });
    event('content_block_stop', { index: 0 });
    event('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
    event('message_stop', {}); response.end();
});
server.on('connect', (_request, socket) => { socket.on('error', () => {}); socket.end('HTTP/1.1 502 Blocked\r\n\r\n'); });
server.listen(0, '127.0.0.1', () => process.send({ port: server.address().port }));
process.on('disconnect', () => process.exit(0));
