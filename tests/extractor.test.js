const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT_FILES = [
  'vendor/Readability.js',
  'vendor/turndown.js',
  'vendor/turndown-plugin-gfm.js',
  'content.js',
];

async function runClipper(html, url = 'https://example.com/post', options = {}) {
  const dom = new JSDOM(html, {
    url,
    pretendToBeVisual: true,
    runScripts: 'outside-only',
  });

  let listener;
  let clipboard = '';

  dom.window.chrome = {
    runtime: {
      onMessage: {
        addListener(fn) { listener = fn; },
      },
    },
  };
  Object.defineProperty(dom.window.navigator, 'clipboard', {
    configurable: true,
    value: {
      async writeText(text) { clipboard = text; },
    },
  });

  for (const file of SCRIPT_FILES) {
    dom.window.eval(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  }

  if (options.select) {
    options.select(dom.window);
  }

  assert.equal(typeof listener, 'function', 'content script registered message listener');

  const response = await new Promise((resolve) => {
    const keepAlive = listener({ type: 'mdclip-copy' }, {}, resolve);
    assert.equal(keepAlive, true, 'listener keeps async response alive');
  });

  assert.equal(response.ok, true, response.error || 'copy response should be ok');
  assert.equal(clipboard, response.markdown, 'clipboard receives generated markdown');
  return clipboard;
}

async function testSudomarchyRegression() {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures/sudomarchy-hyprland.html'), 'utf8');
  const md = await runClipper(html, 'https://sudomarchy.com/posts/hyprland-workspaces-are-special');

  assert.match(md, /^# Hyprland Workspaces Are Special/m);
  assert.match(md, /^Source: https:\/\/sudomarchy\.com\/posts\/hyprland-workspaces-are-special/m);
  assert.match(md, /## 1\. Name it/);
  assert.match(md, /```\nhyprctl dispatch togglespecialworkspace music\n```/);
  assert.match(md, /`music` is just the name/);
  assert.match(md, /with \*\*SUPER \+ S\*\*\./);
  assert.doesNotMatch(md, /Your browser does not support the video tag/i);
  assert.doesNotMatch(md, /\[https:\/\/sudomarchy\.com\/posts\/hyprland-workspaces-are-special#1-name-it\]/);
  assert.doesNotMatch(md, /^Copy$/m);
  assert.doesNotMatch(md, /Previous Post|Next Post|Sudomarchy on X|Send an email/i);
}

async function testGenericArticleWithRelativeUrlsAndTable() {
  const html = `<!doctype html>
    <title>Fixture Article | Site</title>
    <nav>home docs login</nav>
    <main>
      <article>
        <h1><a href="#top">Fixture Article</a></h1>
        <p>Read the <a href="/docs/start">docs</a> and use <code>hello_world()</code>.</p>
        <img src="/images/a.png" alt="Diagram">
        <table><tr><th>Name</th><th>Value</th></tr><tr><td>A</td><td>B</td></tr></table>
        <pre><code class="language-js">const x = 1;\nconsole.log(x);</code></pre>
      </article>
    </main>
    <footer>copyright noise</footer>`;
  const md = await runClipper(html, 'https://example.com/blog/post');

  assert.match(md, /^# Fixture Article/m);
  assert.match(md, /\[docs\]\(https:\/\/example\.com\/docs\/start\)/);
  assert.match(md, /!\[Diagram\]\(https:\/\/example\.com\/images\/a\.png\)/);
  assert.match(md, /\| Name \| Value \|/);
  assert.match(md, /```js\nconst x = 1;\nconsole\.log\(x\);\n```/);
  assert.doesNotMatch(md, /copyright noise|home docs login/);
}

async function testSelectionOverridesFullPage() {
  const html = `<!doctype html>
    <title>Selection Fixture | Site</title>
    <article>
      <h1>Selection Fixture</h1>
      <p id="first">First paragraph should not be copied.</p>
      <p id="selected">Selected <strong>important</strong> text with <a href="/relative">a link</a>.</p>
      <p id="last">Last paragraph should not be copied.</p>
    </article>`;

  const md = await runClipper(html, 'https://example.com/selection', {
    select(window) {
      const range = window.document.createRange();
      range.selectNode(window.document.querySelector('#selected'));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    },
  });

  assert.match(md, /^# Selection Fixture/m);
  assert.match(md, /Selected \*\*important\*\* text with \[a link\]\(https:\/\/example\.com\/relative\)\./);
  assert.doesNotMatch(md, /First paragraph should not be copied|Last paragraph should not be copied/);
}

(async () => {
  await testSudomarchyRegression();
  await testGenericArticleWithRelativeUrlsAndTable();
  await testSelectionOverridesFullPage();
  console.log('All extractor tests passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
