const MENU_ID = 'mdclip';
const COPY_MESSAGE = { type: 'mdclip-copy' };
const CONTENT_FILES = [
  'vendor/Readability.js',
  'vendor/turndown.js',
  'vendor/turndown-plugin-gfm.js',
  'content.js',
];

function ensureMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: 'mdclip',
      contexts: ['page', 'selection'],
    });
  });
}

chrome.runtime.onInstalled.addListener(ensureMenu);
chrome.runtime.onStartup.addListener(ensureMenu);

async function sendCopyMessage(tabId) {
  return chrome.tabs.sendMessage(tabId, COPY_MESSAGE);
}

async function injectContentScripts(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: CONTENT_FILES,
  });
}

function isMissingReceiverError(error) {
  const message = String(error?.message || error || '');
  return message.includes('Receiving end does not exist') || message.includes('Could not establish connection');
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab?.id) return;

  try {
    let result;
    try {
      result = await sendCopyMessage(tab.id);
    } catch (error) {
      if (!isMissingReceiverError(error)) throw error;
      await injectContentScripts(tab.id);
      result = await sendCopyMessage(tab.id);
    }

    if (result?.ok) return;
    throw new Error(result?.error || 'Unknown failure');
  } catch (error) {
    console.error('mdclip failed:', error);
    try {
      await chrome.tabs.sendMessage(tab.id, {
        type: 'mdclip-copy-failed',
        error: String(error?.message || error),
      });
    } catch {}
  }
});
