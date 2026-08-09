(() => {
  'use strict';

  const MESSAGE_COPY = 'mdclip-copy';
  const MESSAGE_FAILED = 'mdclip-copy-failed';
  const MIN_ARTICLE_CHARS = 280;
  const FALLBACK_TEXT_CUTOFF = 120000;

  const JUNK_SELECTORS = [
    'script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe',
    'video', 'audio', 'source', 'track', 'object', 'embed',
    'nav', 'footer', 'aside', 'form', 'button', 'input', 'textarea', 'select',
    'dialog', '[role="dialog"]', '[role="navigation"]', '[role="banner"]', '[role="complementary"]',
    '[aria-hidden="true"]', '[hidden]', '[inert]',
    '.advertisement', '.ads', '.ad', '.promo', '.newsletter', '.cookie', '.cookies',
    '.modal', '.popup', '.share', '.social', '.comments', '.comment', '.sidebar',
    '.copy-button', '.copy', '[data-copy]', '[data-testid*="copy" i]', '[class*="copy-button" i]'
  ];

  const FALLBACK_TEXT_PATTERNS = [
    /^your browser does not support the (video|audio) tag\.?$/i,
    /^this browser does not support the (video|audio) element\.?$/i,
  ];

  function normalizeSpaces(text) {
    return (text || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t\f\v]+/g, ' ')
      .replace(/\s+([.,;:!?])/g, '$1')
      .trim();
  }

  function isVisibleElement(el) {
    if (!(el instanceof Element)) return false;
    const style = getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0 || normalizeSpaces(el.textContent).length > 0;
  }

  function textLen(el) {
    return normalizeSpaces(el?.textContent || '').length;
  }

  function removeJunk(root) {
    root.querySelectorAll(JUNK_SELECTORS.join(',')).forEach((el) => el.remove());
    root.querySelectorAll('*').forEach((el) => {
      const txt = normalizeSpaces(el.textContent || '');
      if (!txt) return;
      if (FALLBACK_TEXT_PATTERNS.some((re) => re.test(txt))) el.remove();
    });
  }

  function absolutizeUrls(root) {
    root.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href');
      if (!href || href.startsWith('javascript:') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
      try { a.setAttribute('href', new URL(href, location.href).href); } catch {}
    });
    root.querySelectorAll('img[src], source[src], video[src], audio[src]').forEach((el) => {
      const src = el.getAttribute('src');
      if (!src || src.startsWith('data:')) return;
      try { el.setAttribute('src', new URL(src, location.href).href); } catch {}
    });
  }

  function cleanDocumentClone(doc = document) {
    const clone = doc.cloneNode(true);
    removeJunk(clone);
    absolutizeUrls(clone);
    return clone;
  }

  function pickHeuristicRoot() {
    const preferredSelectors = [
      'article', 'main', '[role="main"]',
      '#article', '#content', '#main-content', '#post',
      '.article', '.post', '.post-content', '.entry-content', '.article-content',
      '.content', '.markdown-body', '.prose', '.docs-content', '.documentation'
    ];

    const preferred = preferredSelectors
      .flatMap((sel) => Array.from(document.querySelectorAll(sel)))
      .filter((el, idx, arr) => arr.indexOf(el) === idx)
      .filter((el) => isVisibleElement(el) && textLen(el) >= MIN_ARTICLE_CHARS)
      .sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
    if (preferred[0]) return preferred[0];

    const candidates = Array.from(document.querySelectorAll('article, main, section, div'))
      .filter((el) => isVisibleElement(el) && textLen(el) >= MIN_ARTICLE_CHARS)
      .sort((a, b) => scoreCandidate(b) - scoreCandidate(a));

    return candidates[0] || document.body;
  }

  function scoreCandidate(el) {
    const len = textLen(el);
    const paragraphs = el.querySelectorAll('p').length;
    const headings = el.querySelectorAll('h1,h2,h3').length;
    const code = el.querySelectorAll('pre,code').length;
    const links = el.querySelectorAll('a').length;
    const linkText = Array.from(el.querySelectorAll('a')).reduce((sum, a) => sum + textLen(a), 0);
    const linkDensityPenalty = len ? Math.min(0.6, linkText / len) * 900 : 0;
    const chromePenalty = el.matches('nav, footer, aside, header') ? 2000 : 0;
    return len + paragraphs * 120 + headings * 80 + code * 50 - links * 8 - linkDensityPenalty - chromePenalty;
  }

  function extractByReadability() {
    if (typeof Readability !== 'function') return null;
    try {
      const clone = cleanDocumentClone(document);
      const article = new Readability(clone, {
        charThreshold: MIN_ARTICLE_CHARS,
        classesToPreserve: ['language-*', 'highlight', 'astro-code'],
        keepClasses: true,
      }).parse();
      if (!article || normalizeSpaces(article.textContent).length < MIN_ARTICLE_CHARS) return null;
      const parser = new DOMParser();
      const parsed = parser.parseFromString(`<article>${article.content}</article>`, 'text/html');
      const root = parsed.body.firstElementChild;
      removeJunk(root);
      absolutizeUrls(root);
      return {
        root,
        title: normalizeSpaces(article.title || document.title || ''),
        byline: normalizeSpaces(article.byline || ''),
        excerpt: normalizeSpaces(article.excerpt || ''),
        method: 'readability',
      };
    } catch (error) {
      console.debug('[mdclip] Readability failed, falling back:', error);
      return null;
    }
  }

  function extractByHeuristic() {
    const root = pickHeuristicRoot().cloneNode(true);
    removeJunk(root);
    absolutizeUrls(root);
    return {
      root,
      title: normalizeSpaces(document.querySelector('h1')?.textContent || document.title || ''),
      byline: '',
      excerpt: '',
      method: 'heuristic',
    };
  }

  function extractSelection() {
    const selection = document.getSelection?.();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;

    const selectedText = normalizeSpaces(selection.toString());
    if (!selectedText) return null;

    const wrapper = document.createElement('article');
    for (let i = 0; i < selection.rangeCount; i += 1) {
      const range = selection.getRangeAt(i);
      if (range.collapsed) continue;
      wrapper.appendChild(range.cloneContents());
    }

    removeJunk(wrapper);
    absolutizeUrls(wrapper);

    if (!normalizeSpaces(wrapper.textContent || '')) return null;

    return {
      root: wrapper,
      title: normalizeSpaces(document.querySelector('h1')?.textContent || document.title || ''),
      byline: '',
      excerpt: '',
      method: 'selection',
    };
  }

  function plainInline(node) {
    return normalizeSpaces(node?.textContent || '');
  }

  function fenceFor(code) {
    const longest = Math.max(2, ...Array.from(code.matchAll(/`+/g), (m) => m[0].length));
    return '`'.repeat(longest + 1);
  }

  function detectCodeLanguage(node) {
    const target = node.querySelector?.('code') || node;
    const classes = Array.from(target?.classList || []);
    const cls = classes.find((c) => /^(language|lang)-[\w#+.-]+$/i.test(c));
    if (cls) return cls.replace(/^(language|lang)-/i, '').toLowerCase();
    return '';
  }

  function configureTurndown() {
    const service = new TurndownService({
      headingStyle: 'atx',
      hr: '---',
      bulletListMarker: '-',
      codeBlockStyle: 'fenced',
      fence: '```',
      emDelimiter: '*',
      strongDelimiter: '**',
      linkStyle: 'inlined',
      linkReferenceStyle: 'full',
      preformattedCode: true,
      blankReplacement: () => '',
    });

    if (globalThis.turndownPluginGfm?.gfm) {
      service.use(globalThis.turndownPluginGfm.gfm);
    }

    service.remove(JUNK_SELECTORS.join(','));

    service.addRule('cleanHeadings', {
      filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
      replacement(_content, node) {
        const level = Number(node.nodeName.charAt(1));
        const text = plainInline(node);
        return text ? `\n\n${'#'.repeat(level)} ${text}\n\n` : '';
      },
    });

    service.addRule('portableLinks', {
      filter: (node) => node.nodeName === 'A' && node.getAttribute('href'),
      replacement(content, node) {
        const text = normalizeSpaces(content || node.textContent || '');
        const href = node.getAttribute('href') || '';
        if (!text) return '';
        if (!href || href === text) return text;
        if (href.startsWith('#') && text.replace(/^#/, '') === href.slice(1)) return text;
        const title = node.getAttribute('title');
        const titlePart = title ? ` "${title.replace(/"/g, '&quot;')}"` : '';
        return `[${text}](${href}${titlePart})`;
      },
    });

    service.addRule('portableImages', {
      filter: 'img',
      replacement(_content, node) {
        const alt = normalizeSpaces(node.getAttribute('alt') || '');
        const src = node.getAttribute('src') || '';
        const title = normalizeSpaces(node.getAttribute('title') || '');
        if (!src) return '';
        return `![${alt}](${src}${title ? ` "${title.replace(/"/g, '&quot;')}"` : ''})`;
      },
    });

    service.addRule('codeBlocksWithLanguage', {
      filter: 'pre',
      replacement(_content, node) {
        const codeNode = node.querySelector('code');
        const code = (codeNode ? codeNode.textContent : node.textContent || '').replace(/\n+$/g, '');
        if (!code.trim()) return '';
        const lang = detectCodeLanguage(node);
        const fence = fenceFor(code);
        return `\n\n${fence}${lang}\n${code}\n${fence}\n\n`;
      },
    });

    service.addRule('inlineCodeStableSpacing', {
      filter: (node) => node.nodeName === 'CODE' && node.parentNode?.nodeName !== 'PRE',
      replacement(_content, node) {
        const code = node.textContent || '';
        if (!code) return '';
        const fence = code.includes('`') ? '``' : '`';
        const needsPadding = code.startsWith(' ') || code.endsWith(' ') || code.includes('`');
        return needsPadding ? `${fence} ${code.trim()} ${fence}` : `${fence}${code}${fence}`;
      },
    });

    return service;
  }

  function stripTitleSuffix(title) {
    return normalizeSpaces(title)
      .replace(/\s+[|•·–—-]\s+[^|•·–—-]{2,80}$/u, '')
      .trim();
  }

  function startsWithEquivalentHeading(markdown, title) {
    const firstLine = markdown.split('\n').find((line) => line.trim());
    if (!firstLine) return false;
    const cleanFirst = normalizeSpaces(firstLine.replace(/^#+\s*/, ''));
    const cleanTitle = normalizeSpaces(title);
    return cleanFirst === cleanTitle || stripTitleSuffix(cleanFirst) === stripTitleSuffix(cleanTitle);
  }

  function postProcessMarkdown(markdown, meta) {
    let md = markdown
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    const title = stripTitleSuffix(meta.title || document.title || '');
    const header = [];
    if (title && !startsWithEquivalentHeading(md, title)) header.push(`# ${title}`);
    header.push(`Source: ${location.href}`);
    if (meta.byline) header.push(`Author: ${meta.byline}`);

    return `${header.join('\n')}\n\n${md}`
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function htmlToMarkdown(root, meta) {
    if (typeof TurndownService !== 'function') {
      return fallbackTextMarkdown(meta);
    }
    const service = configureTurndown();
    const markdown = service.turndown(root);
    return postProcessMarkdown(markdown, meta);
  }

  function fallbackTextMarkdown(meta) {
    const root = pickHeuristicRoot();
    let text = root.innerText || document.body.innerText || document.title || '';
    text = text.slice(0, FALLBACK_TEXT_CUTOFF).replace(/\n{3,}/g, '\n\n').trim();
    return postProcessMarkdown(text, meta || { title: document.title });
  }

  function extractMarkdown() {
    const extraction = extractSelection() || extractByReadability() || extractByHeuristic();
    const markdown = htmlToMarkdown(extraction.root, extraction);
    return {
      markdown,
      chars: markdown.length,
      method: extraction.method,
      title: extraction.title,
    };
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      textarea.style.left = '-9999px';
      textarea.style.top = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const ok = document.execCommand('copy');
      textarea.remove();
      return ok;
    }
  }

  function toast(message, ok = true) {
    const id = '__copy_page_as_markdown_toast__';
    document.getElementById(id)?.remove();
    const el = document.createElement('div');
    el.id = id;
    el.textContent = message;
    el.style.cssText = [
      'position:fixed', 'z-index:2147483647', 'top:16px', 'right:16px',
      'max-width:360px', 'padding:10px 12px', 'border-radius:10px',
      'font:13px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
      'box-shadow:0 8px 24px rgba(0,0,0,.24)',
      ok ? 'background:#111827;color:#fff' : 'background:#7f1d1d;color:#fff',
    ].join(';');
    document.documentElement.appendChild(el);
    setTimeout(() => el.remove(), 2200);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === MESSAGE_COPY) {
      (async () => {
        try {
          const result = extractMarkdown();
          const copied = await copyText(result.markdown);
          if (!copied) throw new Error('Clipboard write failed');
          toast(`Copied Markdown (${result.chars.toLocaleString()} chars)`);
          sendResponse({ ok: true, ...result });
        } catch (error) {
          console.error('[mdclip] failed:', error);
          toast('Copy failed', false);
          sendResponse({ ok: false, error: String(error?.message || error) });
        }
      })();
      return true;
    }

    if (msg?.type === MESSAGE_FAILED) {
      toast(`Copy failed${msg.error ? `: ${msg.error}` : ''}`, false);
    }
  });
})();
