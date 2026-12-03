'use strict';
const $ = selector => document.querySelector(selector);
const task = $('#task');
let lastResult = null;
let busy = false;

function updateCount() { $('#character-count').textContent = `${task.value.length.toLocaleString()} / 4,000`; }
task.addEventListener('input', updateCount);
document.querySelectorAll('[data-example]').forEach(button => button.addEventListener('click', () => {
  if (busy) return;
  task.value = button.dataset.example;
  updateCount(); task.focus();
}));
document.querySelectorAll('input[name="mode"]').forEach(input => input.addEventListener('change', () => {
  const openai = input.value === 'openai';
  $('#ai-consent').hidden = !openai;
  $('#consent').checked = false;
  $('#mode-note').textContent = openai ? 'OpenAI mode makes up to three billable API requests.'
    : input.value === 'ollama' ? 'Local AI runs on your computer. Generated code still needs review and testing.'
    : 'Demo mode does not generate code or contact an AI service.';
}));

fetch('/api/config').then(response => {
  if (!response.ok) throw new Error();
  return response.json();
}).then(config => {
  $('#ai-mode').disabled = !config.openai;
  $('#local-mode').disabled = !config.ollama;
  const model = config.ollama_model || 'qwen2.5-coder:3b';
  $('#setup-note').textContent = config.ollama ? `Local AI is ready with ${model}. No API key is needed.`
    : `For local AI, start Ollama and pull ${model}. Demo mode is ready now.`;
  if (config.openai) $('#setup-note').textContent += ' OpenAI API mode is also configured.';
}).catch(() => { $('#setup-note').textContent = 'Could not read server configuration. Restart the local server or reload this page.'; });

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function scaffoldZip(files) {
  // ZIP32 with stored entries keeps folder paths without an external library.
  const encoder = new TextEncoder();
  const chunks = [], directory = [];
  let offset = 0;
  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }
  for (const file of files) {
    const name = encoder.encode(file.path), data = encoder.encode(file.content);
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length), localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true); // UTF-8 names
    localView.setUint32(14, crc, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    chunks.push(local, data);
    const central = new Uint8Array(46 + name.length), centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, data.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    directory.push(central);
    offset += local.length + data.length;
  }
  const directorySize = directory.reduce((sum, entry) => sum + entry.length, 0);
  const end = new Uint8Array(22), endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, directorySize, true);
  endView.setUint32(16, offset, true);
  return new Blob([...chunks, ...directory, end], { type: 'application/zip' });
}
function section(title, items) {
  const box = document.createElement('section'); box.className = 'result-section';
  const heading = document.createElement('h3'); heading.textContent = title;
  const list = document.createElement('ol');
  items.forEach(text => { const li = document.createElement('li'); li.textContent = text; list.append(li); });
  box.append(heading, list); return box;
}
function render(result) {
  $('#download-zip').disabled = result.files.length === 0;
  $('#result-mode').textContent = result.mode === 'openai' ? 'OPENAI-GENERATED RESULT'
    : result.mode === 'ollama' ? 'LOCAL AI RESULT' : 'DEMO RESULT · PREDEFINED NOTES';
  $('#result-task').textContent = result.task;
  $('#result-disclaimer').textContent = result.mode !== 'demo' ? 'Review generated code and run the suggested tests. This app has not executed or verified the scaffold.' : 'This is a workflow demonstration. Notes are predefined; no AI was called and no code was generated.';
  const body = $('#result-body'); body.replaceChildren();
  body.append(section('Plan', result.plan), section('Architecture', result.architecture), section('Implementation notes', result.implementation_notes), section('Test plan', result.test_plan));
  result.files.forEach(file => {
    const box = document.createElement('section'); box.className = 'result-section';
    const heading = document.createElement('div'); heading.className = 'file-heading';
    const name = document.createElement('span'); name.textContent = file.path;
    const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Download file';
    button.addEventListener('click', () => download(file.path.replaceAll('/', '_'), file.content, 'text/plain;charset=utf-8'));
    const pre = document.createElement('pre'); const code = document.createElement('code'); code.textContent = file.content; pre.append(code);
    heading.append(name, button); box.append(heading, pre); body.append(box);
  });
  $('#results').hidden = false;
}
$('#task-form').addEventListener('submit', async event => {
  event.preventDefault(); if (busy) return;
  const mode = document.querySelector('input[name="mode"]:checked').value;
  const error = $('#error'); error.hidden = true;
  if (!task.value.trim()) { error.textContent = 'Please describe what you want to build.'; error.hidden = false; return; }
  if (mode === 'openai' && !$('#consent').checked) { error.textContent = 'Confirm the AI usage notice before running AI mode.'; error.hidden = false; return; }
  busy = true; $('#run').disabled = true; $('#run').textContent = 'Working…';
  $('#results').hidden = true; $('#download-zip').disabled = true; lastResult = null;
  $('.workflow-panel').classList.add('busy');
  document.querySelectorAll('.stage-state').forEach(el => { el.textContent = 'Queued'; });
  $('#status').textContent = mode === 'demo' ? 'Running the demo workflow…'
    : 'Running Planner, Architect and Coder. Local models can take several minutes.';
  try {
    const response = await fetch('/api/workflow', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task: task.value, mode }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The workflow could not finish.');
    lastResult = result; render(result);
    document.querySelectorAll('.stage-state').forEach(el => { el.textContent = 'Done'; });
    $('#status').textContent = 'Workflow complete. Your results are ready below.';
    $('#results').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
  } catch (problem) {
    error.textContent = problem instanceof TypeError ? 'Could not reach the server. Check that it is still running.' : problem.message;
    error.hidden = false; $('#status').textContent = 'The workflow did not complete.';
    document.querySelectorAll('.stage-state').forEach(el => { el.textContent = 'Stopped'; });
  } finally {
    busy = false; $('#run').disabled = false; $('#run').textContent = 'Run workflow ＋';
    $('.workflow-panel').classList.remove('busy');
  }
});
$('#download-json').addEventListener('click', () => { if (lastResult) download('workflow-result.json', JSON.stringify(lastResult, null, 2), 'application/json'); });
$('#download-zip').addEventListener('click', () => {
  if (lastResult?.files.length) download('generated-scaffold.zip', scaffoldZip(lastResult.files), 'application/zip');
});
$('#download-md').addEventListener('click', () => {
  if (!lastResult) return;
  const r = lastResult;
  let text = `# Software delivery workflow\n\nMode: ${r.mode}\n\n## Task\n${r.task}\n`;
  for (const [label, key] of [['Plan', 'plan'], ['Architecture', 'architecture'], ['Implementation notes', 'implementation_notes'], ['Test plan', 'test_plan']]) text += `\n## ${label}\n${r[key].map((line, i) => `${i + 1}. ${line}`).join('\n')}\n`;
  for (const file of r.files) {
    const fence = '`'.repeat(Math.max(3, ...((file.content.match(/`+/g) || []).map(run => run.length + 1))));
    text += `\n## File: ${file.path}\n\n${fence}\n${file.content}\n${fence}\n`;
  }
  download('workflow-result.md', text, 'text/markdown;charset=utf-8');
});
