// C5: a scripted CLI, no model. A background turn runs and has shown output; a prompt is started inside it; the
// interrupt is answered with a receipt that names nothing; then the background turn ends as aborted, without the
// prompt's id. After that it says nothing more and stays alive.
import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const { frames } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const note = (dir, frame) => appendFileSync(frames, JSON.stringify({ at: Date.now(), dir, line: JSON.stringify(frame) }) + '\n');
const say = (frame) => { note('out', frame); process.stdout.write(JSON.stringify(frame) + '\n'); };
const session_id = '00000000-0000-4000-8000-000000000001';
createInterface({ input: process.stdin }).on('line', (line) => {
    const frame = JSON.parse(line); note('in', frame);
    if (frame.request?.subtype === 'initialize') {
        say({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response: { models: [], claude_code_version: '2.1.354' } } });
        say({ type: 'system', subtype: 'init', session_id, tools: [], mcp_servers: [] });
        // The output comes as stream frames first, as from the real CLI: the driver shows text only from them.
        const stream = (event) => say({ type: 'stream_event', session_id, parent_tool_use_id: null, event });
        stream({ type: 'message_start', message: { id: 'msg_background', type: 'message', role: 'assistant', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } });
        stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
        stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'BG-OUT' } });
        say({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_background', role: 'assistant', content: [{ type: 'text', text: 'BG-OUT' }], usage: { input_tokens: 10, output_tokens: 5 } } });
    } else if (frame.type === 'user') say({ type: 'command_lifecycle', command_uuid: frame.uuid, state: 'started' });
    else if (frame.request?.subtype === 'interrupt') {
        say({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response: { cancelled: [], still_queued: [] } } });
        say({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 1, stop_reason: null, terminal_reason: 'aborted_streaming', result: null, session_id, origin: { kind: 'task-notification' }, usage: { input_tokens: 10, output_tokens: 5 } });
    }
}).on('close', () => process.exit(0));
