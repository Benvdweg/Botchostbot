// The AI bots' model: a free, open model that runs on the host's own computer. Nothing is sent to an online service.
// Two ways to run it:
//  - 'browser': inside this browser with WebLLM (uses the graphics card through WebGPU). The model downloads once,
//    then the browser keeps it. Needs Chrome or Edge on a computer.
//  - 'local': a model app on this computer with an OpenAI-style API, such as Ollama (http://localhost:11434/v1)
//    or LM Studio (http://localhost:1234/v1). Can run bigger models.

/** Models offered for the in-browser mode (WebLLM ids). The first is the default. */
export const BROWSER_MODELS = [
  { id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC', label: 'Qwen 2.5 3B · 2.5 GB' },
  { id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', label: 'Qwen 2.5 1.5B · 1.6 GB · for weaker computers' },
  { id: 'Llama-3.2-3B-Instruct-q4f16_1-MLC', label: 'Llama 3.2 3B · 2.3 GB' },
  { id: 'Qwen2.5-7B-Instruct-q4f16_1-MLC', label: 'Qwen 2.5 7B · 5.1 GB · needs a strong graphics card' },
];
export const LOCAL_DEFAULTS = { url: 'http://localhost:11434/v1', model: 'qwen2.5:14b' };

const WEBLLM_URL = 'https://esm.run/@mlc-ai/web-llm@0.2'; // pinned to 0.2.x: a new major version could change the API

export class Brain {
  /**
   * config: { mode: 'browser', model } or { mode: 'local', url, model }
   * onStatus(status): called when loading progresses; status = { state: 'loading'|'ready'|'error', progress?, text? }
   */
  constructor(config, onStatus = () => {}) {
    this.config = config;
    this.onStatus = onStatus;
    this.status = { state: 'loading', progress: 0, text: 'Starting' };
    this.engine = null;
    this.queue = Promise.resolve(); // one request at a time: the model can only think about one thing at once
  }

  get ready() { return this.status.state === 'ready'; }

  setStatus(status) {
    this.status = status;
    this.onStatus(status);
  }

  /** Download / start the model, or check that the local app answers. Never throws: failures end up in status. */
  async load() {
    try {
      if (this.config.mode === 'browser') {
        if (!globalThis.navigator?.gpu) throw new Error('This browser cannot run models (no WebGPU). Use Chrome or Edge on a computer, or a local model app.');
        const webllm = await import(WEBLLM_URL);
        this.engine = await webllm.CreateMLCEngine(this.config.model, {
          initProgressCallback: (r) => this.setStatus({ state: 'loading', progress: r.progress ?? 0, text: r.text ?? '' }),
        });
      } else {
        const res = await fetch(`${this.config.url.replace(/\/$/, '')}/models`);
        if (!res.ok) throw new Error(`The model app answered ${res.status}.`);
        const models = ((await res.json()).data ?? []).map((m) => m.id).filter(Boolean).sort();
        if (!models.includes(this.config.model)) {
          const text = models.length ? `"${this.config.model}" isn't installed in the app. Pick one of its models.` : `The app has no models yet. Install one, e.g. ollama pull ${LOCAL_DEFAULTS.model}`;
          return this.setStatus({ state: 'error', text, models });
        }
        return this.setStatus({ state: 'ready', models });
      }
      this.setStatus({ state: 'ready' });
    } catch (e) {
      const text = this.config.mode === 'local' && e instanceof TypeError
        ? `No model app answers at ${this.config.url}. Is it running?`
        : e.message;
      this.setStatus({ state: 'error', text });
    }
  }

  /** One chat request. Returns the model's reply text. still(): skip it ('' ) if it stopped mattering while it waited in line. */
  chat(messages, { maxTokens = 220, still = () => true } = {}) {
    const run = async () => {
      if (!still()) return '';
      if (this.config.mode === 'browser') {
        const r = await this.engine.chat.completions.create({ messages, temperature: 0.8, max_tokens: maxTokens, response_format: { type: 'json_object' } });
        return r.choices[0]?.message?.content ?? '';
      }
      const res = await fetch(`${this.config.url.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.config.model, messages, temperature: 0.8, max_tokens: maxTokens, stream: false }),
      });
      if (!res.ok) throw new Error(`Model app error ${res.status}`);
      const data = await res.json();
      return data.choices?.[0]?.message?.content ?? '';
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  unload() {
    this.engine?.unload?.();
    this.engine = null;
  }
}
