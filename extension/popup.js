import { DEFAULT_WORKER_URL } from './config.js';

const idleView = document.getElementById('idleView');
const tabStatus = document.getElementById('tabStatus');
const tabStatusText = document.getElementById('tabStatusText');
const captureBtn = document.getElementById('captureBtn');
const resultView = document.getElementById('resultView');
const studyTitle = document.getElementById('studyTitle');
const studyMeta = document.getElementById('studyMeta');
const codeBox = document.getElementById('codeBox');
const syncCodeValue = document.getElementById('syncCodeValue');
const copyHint = document.getElementById('copyHint');
const copyCodeBtn = document.getElementById('copyCodeBtn');
const copyJsonBtn = document.getElementById('copyJsonBtn');
const recaptureBtn = document.getElementById('recaptureBtn');
const errorBox = document.getElementById('errorBox');

let activeTabId = null;
let capturedJson = '';
let lastSyncCode = '';

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.classList.remove('hidden');
}

function clearError() {
  errorBox.classList.add('hidden');
}

function countAssets(study) {
  let images = 0;
  let gifs = 0;
  let videos = 0;
  let grids = 0;
  for (const m of study.modules || []) {
    if (m.type === 'image') images++;
    else if (m.type === 'gif') gifs++;
    else if (m.type === 'video') videos++;
    else if (m.type === 'media_collection' || m.type === 'grid') {
      grids++;
      for (const c of m.components || []) {
        if (c.type === 'gif') gifs++;
        else if (c.type === 'video') videos++;
        else images++;
      }
      for (const row of m.rows || []) {
        for (const it of row.items || []) {
          if (it.type === 'gif') gifs++;
          else if (it.type === 'video') videos++;
          else images++;
        }
      }
    }
  }
  const parts = [];
  if (images) parts.push(`${images} img`);
  if (gifs) parts.push(`${gifs} GIF`);
  if (videos) parts.push(`${videos} video`);
  if (grids) parts.push(`${grids} grid`);
  return parts.length ? parts.join(' · ') : `${(study.modules || []).length} modules`;
}

async function runCapture() {
  if (!activeTabId) return;
  clearError();
  captureBtn.disabled = true;
  captureBtn.textContent = 'Capturing…';

  try {
    let results;
    try {
      results = await chrome.scripting.executeScript({
        target: { tabId: activeTabId },
        files: ['extractor.js'],
        world: 'MAIN',
      });
    } catch (_) {
      results = await chrome.scripting.executeScript({
        target: { tabId: activeTabId },
        files: ['extractor.js'],
      });
    }

    const study = results && results[0] && results[0].result;
    if (!study || !Array.isArray(study.modules)) {
      throw new Error('Could not read case study from this tab.');
    }

    if (study.modules.length === 0) {
      const dbg = study._debug
        ? ` (${study._debug.projectModuleImgs}/${study._debug.totalImgsOnPage} imgs)`
        : '';
      throw new Error(
        `No media found${dbg}. Scroll briefly on Behance to load images, then retry.`
      );
    }

    capturedJson = JSON.stringify(study);
    studyTitle.textContent = study.title || 'Behance Case Study';
    studyMeta.textContent = countAssets(study);
    idleView.classList.add('hidden');
    resultView.classList.remove('hidden');

    const relayBase = DEFAULT_WORKER_URL.replace(/\/+$/, '');
    try {
      const res = await fetch(`${relayBase}/api/capture`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: capturedJson,
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.message || `HTTP ${res.status}`);
      }
      lastSyncCode = data.formattedCode || data.code;
      syncCodeValue.textContent = lastSyncCode;
      codeBox.classList.remove('hidden');
      copyCodeBtn.classList.remove('hidden');

      // Auto-copy Sync Code so user can immediately paste in Figma!
      try {
        await navigator.clipboard.writeText(lastSyncCode);
        copyHint.textContent = '✓ Copied — paste in Figma (Cmd+V)';
        copyHint.classList.add('copied');
      } catch (_) {
        copyHint.textContent = 'Click Copy Code, then paste in Figma';
        copyHint.classList.remove('copied');
      }
    } catch (relayErr) {
      codeBox.classList.add('hidden');
      copyCodeBtn.classList.add('hidden');
      showError(
        `Relay unreachable (${relayErr instanceof Error ? relayErr.message : String(relayErr)}). Click "Copy JSON" and paste in Figma.`
      );
    }
  } catch (err) {
    idleView.classList.remove('hidden');
    resultView.classList.add('hidden');
    showError(err instanceof Error ? err.message : String(err));
  } finally {
    captureBtn.disabled = false;
    captureBtn.textContent = 'Capture for Figma';
  }
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id && typeof tab.url === 'string' && /behance\.net\/gallery\/\d+/i.test(tab.url)) {
    activeTabId = tab.id;
    tabStatusText.textContent = 'Ready on Behance';
    tabStatus.classList.add('ready');
    captureBtn.disabled = false;
  } else {
    tabStatusText.textContent = 'Open a Behance case study tab';
    captureBtn.disabled = true;
  }
}

captureBtn.addEventListener('click', () => {
  void runCapture();
});

recaptureBtn.addEventListener('click', () => {
  idleView.classList.remove('hidden');
  resultView.classList.add('hidden');
  clearError();
  void runCapture();
});

copyCodeBtn.addEventListener('click', async () => {
  if (!lastSyncCode) return;
  await navigator.clipboard.writeText(lastSyncCode);
  copyHint.textContent = '✓ Copied — paste in Figma (Cmd+V)';
  copyHint.classList.add('copied');
  copyCodeBtn.textContent = 'Copied ✓';
  setTimeout(() => {
    copyCodeBtn.textContent = 'Copy Code';
  }, 1500);
});

copyJsonBtn.addEventListener('click', async () => {
  if (!capturedJson) return;
  await navigator.clipboard.writeText(capturedJson);
  copyJsonBtn.textContent = 'Copied ✓';
  setTimeout(() => {
    copyJsonBtn.textContent = 'Copy JSON';
  }, 1500);
});

void init();
