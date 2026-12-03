// Unit-test interface behaviour with a small fake DOM; no browser or network.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/agentic_sdlc/static/app.js', 'utf8');

class Element {
  constructor() { this.children = []; this.listeners = {}; this.value = ''; this.hidden = false; this.checked = false; this.dataset = {}; this.classList = {add(){}, remove(){}}; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  focus() {}
  scrollIntoView() {}
  remove() {}
  click() { return this.listeners.click?.({preventDefault(){}}); }
}

function setup(result, ok = true, config = {openai:false, ollama:false}) {
  const nodes = new Map();
  const get = selector => {
    if (!nodes.has(selector)) nodes.set(selector, new Element());
    return nodes.get(selector);
  };
  get('input[name="mode"]:checked').value = 'demo';
  const stageStates = [new Element(), new Element(), new Element()];
  const blobs = [];
  const document = {
    querySelector:get,
    querySelectorAll: selector => selector === '.stage-state' ? stageStates : [],
    createElement: () => new Element(),
    body: new Element(),
  };
  const context = vm.createContext({document, Blob, TextEncoder, TypeError, setTimeout(){}, matchMedia:()=>({matches:true}),
    URL: {createObjectURL(blob){blobs.push(blob); return 'blob:test';}, revokeObjectURL(){}},
    fetch: async (url, options) => url === '/api/config' ? {ok:true,json:async()=>config}
      : {ok,json:async()=>result},
  });
  vm.runInContext(source, context);
  return {get, blobs, document};
}

const result = {
  task:'Build an enquiry API', mode:'demo', engine:'langgraph',
  plan:['Define requirements'], architecture:['Use a small API'],
  implementation_notes:['Review the implementation'], files:[], test_plan:['Validate inputs'],
};

test('demo runs and JSON/Markdown exports contain the result', async () => {
  const ui = setup(result);
  ui.get('#task').value = result.task;
  await ui.get('#task-form').listeners.submit({preventDefault(){}});
  assert.equal(ui.get('#results').hidden, false);
  assert.equal(ui.get('#result-mode').textContent, 'DEMO RESULT · PREDEFINED NOTES');
  assert.equal(ui.get('#download-zip').disabled, true);
  assert.equal(ui.get('#result-body').children.length, 4);
  ui.get('#download-json').click();
  assert.deepEqual(JSON.parse(await ui.blobs[0].text()), result);
  ui.get('#download-md').click();
  assert.match(await ui.blobs[1].text(), /Define requirements/);
});

test('scaffold ZIP preserves nested UTF-8 paths and file content', async () => {
  const files = [
    {path:'src/app.py', content:'print("hello")\n'},
    {path:'docs/தமிழ்.md', content:'# Hello 🌍\n'},
  ];
  const ui = setup({...result, mode:'openai', files});
  ui.get('#task').value = result.task;
  ui.get('input[name="mode"]:checked').value = 'openai';
  ui.get('#consent').checked = true;
  await ui.get('#task-form').listeners.submit({preventDefault(){}});
  assert.equal(ui.get('#download-zip').disabled, false);
  ui.get('#download-zip').click();
  const bytes = new Uint8Array(await ui.blobs[0].arrayBuffer());
  const view = new DataView(bytes.buffer);
  const decode = new TextDecoder();
  let offset = 0;
  for (const file of files) {
    assert.equal(view.getUint32(offset, true), 0x04034b50);
    assert.equal(view.getUint16(offset + 6, true), 0x0800);
    const nameLength = view.getUint16(offset + 26, true);
    const size = view.getUint32(offset + 18, true);
    assert.equal(decode.decode(bytes.subarray(offset + 30, offset + 30 + nameLength)), file.path);
    assert.equal(decode.decode(bytes.subarray(offset + 30 + nameLength, offset + 30 + nameLength + size)), file.content);
    offset += 30 + nameLength + size;
  }
  const centralOffset = offset;
  for (const file of files) {
    assert.equal(view.getUint32(offset, true), 0x02014b50);
    const nameLength = view.getUint16(offset + 28, true);
    assert.equal(decode.decode(bytes.subarray(offset + 46, offset + 46 + nameLength)), file.path);
    offset += 46 + nameLength;
  }
  assert.equal(view.getUint32(offset, true), 0x06054b50);
  assert.equal(view.getUint16(offset + 10, true), files.length);
  assert.equal(view.getUint32(offset + 16, true), centralOffset);
});

test('local AI results are labelled generated without OpenAI consent', async () => {
  const ui = setup({...result, mode:'ollama', files:[{path:'README.md',content:'Run locally'}]});
  ui.get('#task').value = result.task;
  ui.get('input[name="mode"]:checked').value = 'ollama';
  await ui.get('#task-form').listeners.submit({preventDefault(){}});
  assert.equal(ui.get('#result-mode').textContent, 'LOCAL AI RESULT');
  assert.equal(ui.get('#results').hidden, false);
  assert.equal(ui.get('#download-zip').disabled, false);
});

test('downloaded local model enables the Local AI choice', async () => {
  const ui = setup(result, true, {openai:false, ollama:true, ollama_model:'qwen2.5-coder:3b'});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ui.get('#local-mode').disabled, false);
  assert.equal(ui.get('#ai-mode').disabled, true);
  assert.match(ui.get('#setup-note').textContent, /Local AI is ready/);
});

test('untrusted model text stays text and generated files can be downloaded', async () => {
  const unsafe = '<img src=x onerror=alert(1)>';
  const ui = setup({...result, mode:'openai', plan:[unsafe], files:[{path:'src/app.py',content:'print("hello")'}]});
  ui.get('#task').value = result.task;
  ui.get('input[name="mode"]:checked').value = 'openai';
  ui.get('#consent').checked = true;
  await ui.get('#task-form').listeners.submit({preventDefault(){}});
  assert.equal(ui.get('#result-body').children[0].children[1].children[0].textContent, unsafe);
  const file = ui.get('#result-body').children[4];
  assert.equal(file.children[1].children[0].textContent, 'print("hello")');
  file.children[0].children[1].click();
  assert.equal(await ui.blobs[0].text(), 'print("hello")');
});

test('AI usage confirmation and server errors are actionable', async () => {
  const ui = setup({error:'The AI service is unavailable.'}, false);
  ui.get('#task').value = result.task;
  ui.get('input[name="mode"]:checked').value = 'openai';
  await ui.get('#task-form').listeners.submit({preventDefault(){}});
  assert.match(ui.get('#error').textContent, /Confirm/);
  ui.get('#consent').checked = true;
  await ui.get('#task-form').listeners.submit({preventDefault(){}});
  assert.equal(ui.get('#error').textContent, 'The AI service is unavailable.');
  assert.equal(ui.get('#run').disabled, false);
});
