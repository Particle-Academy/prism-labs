import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import * as fancy from '@particle-academy/react-fancy';
import { parseAst } from 'vite';

const { ContentRenderer, CHAT_CONTENT_POLICY } = fancy;

// The options are the ones the pages use, which the tests at the end check: the chat policy, never `unsafe`.
const render = (value, format) => renderToString(createElement(ContentRenderer, { value, format, sanitize: CHAT_CONTENT_POLICY }));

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

// Every place of the pages that shows text as Markdown or HTML, read from the source with the options written there.
const KIT = /^@particle-academy\/react-fancy(?:\/|$)/;
const SCRIPT = { '.js': 'js', '.jsx': 'jsx', '.mjs': 'js', '.ts': 'ts', '.mts': 'ts', '.tsx': 'tsx' };

function readSource(file, source) {
    const places = [];
    const problems = [];
    let policyImported = false;
    const problem = (node, what) => problems.push(`${file}:${source.slice(0, node.start).split('\n').length} ${what}`);

    const visit = (node, parent) => {
        if (Array.isArray(node)) return node.forEach((child) => visit(child, parent));
        if (node === null || typeof node !== 'object' || typeof node.type !== 'string') return;

        if (typeof node.source?.value === 'string' && KIT.test(node.source.value)) {
            if (node.type !== 'ImportDeclaration') problem(node, 'import the kit by name');
            for (const one of node.specifiers ?? []) {
                if (node.type !== 'ImportDeclaration') continue;
                if (one.type !== 'ImportSpecifier') problem(one, 'import the kit by name');
                else if (/^(?:ContentRenderer|CHAT_CONTENT_POLICY)$/.test(one.imported.name) && one.local.name !== one.imported.name) problem(one, `do not rename ${one.imported.name}`);
                else if (one.imported.name === 'CHAT_CONTENT_POLICY') policyImported = true;
            }
        }

        if (node.type === 'JSXOpeningElement' && node.name.name === 'ContentRenderer') {
            const options = {};
            for (const one of node.attributes) {
                if (one.type === 'JSXSpreadAttribute') problem(one, 'write the options of ContentRenderer out');
                else options[one.name.name] = one.value;
            }
            const policy = options.sanitize?.expression;
            const hasPolicy = policy?.type === 'Identifier' && policy.name === 'CHAT_CONTENT_POLICY';
            if (!hasPolicy) problem(node, 'ContentRenderer needs sanitize={CHAT_CONTENT_POLICY}');
            if ('unsafe' in options) problem(node, 'ContentRenderer must not be unsafe');
            places.push({ file, format: options.format?.value, sanitize: hasPolicy ? CHAT_CONTENT_POLICY : undefined });
        } else if ((node.type === 'Identifier' || node.type === 'JSXIdentifier') && node.name === 'ContentRenderer'
            && !/^(?:ImportSpecifier|JSXOpeningElement|JSXClosingElement)$/.test(parent.type)) {
            problem(node, 'use ContentRenderer as an element');
        }
        // It draws a Markdown or HTML file with the kit's default options, except as source.
        if (node.type === 'JSXOpeningElement' && node.name.name === 'FileViewer'
            && !node.attributes.some((one) => one.name?.name === 'view' && one.value?.value === 'source')) problem(node, 'FileViewer needs view="source"');
        for (const child of Object.values(node)) visit(child, node);
    };
    visit(parseAst(source, { lang: SCRIPT[extname(file)] }), null);
    if (places.length > 0 && !policyImported) problems.push(`${file} import CHAT_CONTENT_POLICY from the kit`);

    return { places, problems };
}

const pages = fileURLToPath(new URL('../resources/js', import.meta.url));
const read = readdirSync(pages, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && Object.hasOwn(SCRIPT, extname(entry.name)))
    .map((entry) => join(entry.parentPath, entry.name))
    .map((file) => readSource(relative(pages, file).split(sep).join('/'), readFileSync(file, 'utf8')));
const places = read.flatMap((one) => one.places);

test('every page that shows text as Markdown or HTML uses the chat policy', () => {
    assert(places.length > 0, 'No place was found, so nothing was checked.');
    assert.deepEqual(read.flatMap((one) => one.problems), []);
});

const pictures = {
    'a Markdown picture': '![A chart](https://pictures.example/a.png)',
    'a Markdown picture by reference': '![A chart][one]\n\n[one]: https://pictures.example/a.png',
    'an HTML picture': '<p><img src="https://pictures.example/a.png" alt="A chart"></p>',
    'an HTML picture without a scheme': '<p><img src="//pictures.example/a.png" alt="A chart"></p>',
};
const LOADS = /<(?:img|image|picture|source|video|audio|track|svg|iframe|object|embed|link)\b|<[^>]*\s(?:src|srcset|poster|background)\s*=/i;

for (const [index, { file, format, sanitize }] of places.entries()) {
    for (const [name, content] of Object.entries(pictures)) {
        test(`shows a picture as its address, ${file} (${index + 1}): ${name}`, () => {
            const html = renderToString(createElement(ContentRenderer, { value: `Before.\n\n${content}\n\nAfter.`, format, sanitize }));
            assert.doesNotMatch(html, LOADS);
            assert.match(html, /A chart \([^<]*pictures\.example\/a\.png\)/);
            // An address without a scheme stays plain text.
            if (content.includes('https:')) assert.match(html, /<a href="https:\/\/pictures\.example\/a\.png"[^>]*>A chart /);
            assert.match(html, /Before\.[\s\S]*After\./);
        });
    }
}

test('the check of the pages refuses each other way to use ContentRenderer', () => {
    const kit = "import { CHAT_CONTENT_POLICY, ContentRenderer } from '@particle-academy/react-fancy';\n";
    const good = `${kit}export const A = () => <ContentRenderer value="x" format="markdown" sanitize={CHAT_CONTENT_POLICY} />;`;
    assert.deepEqual(readSource('a.tsx', good).problems, []);
    assert.equal(readSource('a.tsx', good).places.length, 1);
    for (const source of [
        `${kit}export const A = () => <ContentRenderer value="x" />;`,
        `${kit}export const A = () => <ContentRenderer value="x" sanitize />;`,
        `${kit}export const A = () => <ContentRenderer value="x" sanitize={false} />;`,
        `${kit}export const A = () => <ContentRenderer value="x" sanitize={undefined} />;`,
        `${kit}export const A = () => <ContentRenderer value="x" sanitize={CHAT_CONTENT_POLICY} unsafe />;`,
        `${kit}export const A = (props) => <ContentRenderer sanitize={CHAT_CONTENT_POLICY} {...props} />;`,
        `${kit}export const A = () => createElement(ContentRenderer, { value: 'x' });`,
        `${kit}const Other = ContentRenderer;`,
        "import { ContentRenderer as Other } from '@particle-academy/react-fancy';",
        "import { ContentRenderer as Other } from '@particle-academy/react-fancy/content-renderer';",
        "import * as kit from '@particle-academy/react-fancy';",
        "export { ContentRenderer } from '@particle-academy/react-fancy';",
        "const kit = await import('@particle-academy/react-fancy');",
        "import { ContentRenderer } from '@particle-academy/react-fancy';\nconst CHAT_CONTENT_POLICY = {};\nexport const A = () => <ContentRenderer value=\"x\" sanitize={CHAT_CONTENT_POLICY} />;",
        "import { FileViewer } from '@particle-academy/fancy-code';\nexport const A = () => <FileViewer filename=\"a.md\" value=\"x\" />;",
    ]) {
        assert.notDeepEqual(readSource('a.tsx', source).problems, [], source);
    }
});
