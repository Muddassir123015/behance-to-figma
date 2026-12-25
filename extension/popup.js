import { DEFAULT_WORKER_URL } from './config.js';

const tabStatus = document.getElementById('tabStatus');
const captureBtn = document.getElementById('captureBtn');
const resultCard = document.getElementById('resultCard');
const studyTitle = document.getElementById('studyTitle');
const studyMeta = document.getElementById('studyMeta');
const codeBox = document.getElementById('codeBox');
const syncCodeValue = document.getElementById('syncCodeValue');
const copyCodeBtn = document.getElementById('copyCodeBtn');
const copyJsonBtn = document.getElementById('copyJsonBtn');
const errorBox = document.getElementById('errorBox');
const relayUrlInput = document.getElementById('relayUrlInput');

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
      const comps = m.components || [];
      for (const c of comps) {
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

async function init() {
  const stored = await chrome.storage.local.get(['relayUrl']);
  relayUrlInput.value = stored.relayUrl || DEFAULT_WORKER_URL;

  relayUrlInput.addEventListener('change', async () => {
    const clean = relayUrlInput.value.trim().replace(/\/+$/, '') || DEFAULT_WORKER_URL;
    relayUrlInput.value = clean;
    await chrome.storage.local.set({ relayUrl: clean });
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id && typeof tab.url === 'string' && /behance\.net\/gallery\/\d+/i.test(tab.url)) {
    activeTabId = tab.id;
    tabStatus.textContent = 'Behance case study detected. Ready to capture!';
    tabStatus.classList.add('ready');
    captureBtn.disabled = false;
  } else {
    tabStatus.textContent = 'Open a Behance gallery page (behance.net/gallery/...) to capture.';
    captureBtn.disabled = true;
  }
}

captureBtn.addEventListener('click', async () => {
  if (!activeTabId) return;
  clearError();
  captureBtn.disabled = true;
  captureBtn.textContent = 'Capturing…';

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: activeTabId },
      files: ['extractor.js'],
    });
    const study = results && results[0] && results[0].result;
    if (!study || !Array.isArray(study.modules)) {
      throw new Error('Could not extract case study modules from this tab.');
    }

    capturedJson = JSON.stringify(study);
    studyTitle.textContent = study.title || 'Behance Case Study';
    studyMeta.textContent = `${study.modules.length} modules · ${countAssets(study)}`;
    resultCard.classList.remove('hidden');

    const relayBase = (relayUrlInput.value.trim() || DEFAULT_WORKER_URL).replace(/\/+$/, '');
    try {
      const res = await fetch(`${relayBase}/api/capture`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: capturedJson,
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.message || `Relay HTTP ${res.status}`);
      }
      lastSyncCode = data.formattedCode || data.code;
      syncCodeValue.textContent = lastSyncCode;
      codeBox.classList.remove('hidden');
    } catch (relayErr) {
      codeBox.classList.add('hidden');
      showError(
        `Relay unavailable (${relayErr instanceof Error ? relayErr.message : String(relayErr)}). Use "Copy Raw JSON" below and paste it into Figma.`
      );
    }
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  } finally {
    captureBtn.disabled = false;
    captureBtn.textContent = 'Capture Case Study';
  }
});

copyCodeBtn.addEventListener('click', async () => {
  if (!lastSyncCode) return;
  await navigator.clipboard.writeText(lastSyncCode);
  copyCodeBtn.textContent = 'Copied!';
  setTimeout(() => {
    copyCodeBtn.textContent = 'Copy Sync Code';
  }, 1600);
});

copyJsonBtn.addEventListener('click', async () => {
  if (!capturedJson) return;
  await navigator.clipboard.writeText(capturedJson);
  copyJsonBtn.textContent = 'JSON Copied!';
  setTimeout(() => {
    copyJsonBtn.textContent = 'Copy Raw JSON (Offline Fallback)';
  }, 1600);
});

void init();
