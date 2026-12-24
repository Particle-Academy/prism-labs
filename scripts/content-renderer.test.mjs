import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { ContentRenderer } from '@particle-academy/react-fancy';

// The options are the ones the pages use: sanitised by default, never `unsafe`.
const render = (value, format) => renderToString(createElement(ContentRenderer, { value, format }));

// Reads the tags of the output, so that plain text that only mentions a tag or an attribute is not a failure.
function assertSafe(html) {
    for (const [tag, name] of html.matchAll(/<([a-z][\w:-]*)(?:"[^"]*"|'[^']*'|[^'">])*>/gi)) {
        assert(!/^(?:script|iframe|object|embed|style|base|meta|link)$/i.test(name), `Unexpected element: ${tag}`);
        for (const [, attribute, double, single, bare] of tag.matchAll(/[\s/"']([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
            const value = (double ?? single ?? bare)
                .replace(/&#x([\da-f]+);?/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
                .replace(/&#(\d+);?/g, (_, code) => String.fromCodePoint(Number(code)))
                .replace(/&colon;/gi, ':')
                .replace(/&(?:tab|newline);/gi, '')
                .replace(/[\u0000-\u0020]/g, '');
            assert(!/^on/i.test(attribute), `Unexpected event handler: ${tag}`);
            assert(!/^(?:javascript|vbscript|data:text\/html)/i.test(value), `Unexpected address: ${tag}`);
        }
    }
}

const untrusted = {
    'script element': '<script>alert(1)</script>',
    'script element in mixed case': '<ScRiPt src="https://example.test/a.js"></sCrIpT>',
    'event handler on an image': '<img src="x" onerror="alert(1)">',
    'event handler without quotes': '<img src=x onerror=alert(1)>',
    'event handler after a slash': '<svg/onload=alert(1)></svg>',
    'event handler on a paragraph': '<p onclick="alert(1)">text</p>',
    'javascript address': '<a href="javascript:alert(1)">link</a>',
    'javascript address with an entity': '<a href="java&#115;cript:alert(1)">link</a>',
    'javascript address with a tab': '<a href="java&#9;script:alert(1)">link</a>',
    'embedded page': '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
};

test('runs without a browser document', () => {
    assert.equal(typeof globalThis.DOMParser, 'undefined');
    assert.equal(typeof globalThis.document, 'undefined');
});

for (const format of ['markdown', 'html']) {
    for (const [name, content] of Object.entries(untrusted)) {
        test(`renders untrusted ${format} safely on the server: ${name}`, () => {
            const html = render(`${content}\n\n<p>The text after it stays.</p>`, format);
            assertSafe(html);
            assert.match(html, /The text after it stays\./);
        });
    }
}

test('renders untrusted markdown safely on the server: markdown link and image', () => {
    assertSafe(render('[link](javascript:alert(1)) and ![image](javascript:alert(1))', 'markdown'));
});

test('keeps ordinary markdown on the server', () => {
    const html = render('## Heading\n\n**Bold** and `code`, a [link](https://example.test/page).\n\n- first\n- second', 'markdown');
    assert.match(html, /<h2[^>]*>Heading<\/h2>/);
    assert.match(html, /<strong>Bold<\/strong>/);
    assert.match(html, /<code>code<\/code>/);
    assert.match(html, /<a [^>]*href="https:\/\/example\.test\/page"/);
    assert.match(html, /<li>first<\/li>/);
});

test('the check itself refuses each kind of unsafe output', () => {
    for (const html of ['<script>1</script>', '<img src="x" onerror="1">', '<svg/onload=1>', '<a href="java&#115;cript:1">a</a>']) {
        assert.throws(() => assertSafe(html), assert.AssertionError);
    }
    assertSafe('<p>&lt;script&gt; and onerror= as plain text</p>');
});
