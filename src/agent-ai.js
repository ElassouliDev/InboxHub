// Talks to the AI service a person connected with their own key: Claude, one of
// those in agent-services.js, or any address that speaks OpenAI's language. Only text goes in and only text comes out: the agent has no tools,
// so a client's message can't make it do anything but write an answer.
const Anthropic = require('@anthropic-ai/sdk');

const { AI_SERVICES } = require('./agent-services');

// Node gives each address of a server a quarter of a second to answer, too short
// for one far away: Z.ai could often not be reached.
require('node:net').setDefaultAutoSelectFamilyAttemptTimeout(3000);

const CLAUDE_MODEL = 'claude-opus-5-6'; // chosen until the person picks another
const TIMEOUT_MS = 90 * 1000;
const MAX_BYTES = 4 * 1024 * 1024;
// The agent writes this instead of an answer when a person should take over.
const HAND_OVER = '[[HAND_OVER]]';

// Newer Claude models: how hard to think is a setting, and when their
// safeguards stop an answer another model can be tried in the same request.
const WITH_FALLBACK = /^claude-(?:fable-5-[12]|opus-5(?:-[56])?|sonnet-5-[56])$/;
const WITH_EFFORT = /^claude-(?:fable-5|opus-5|sonnet-5|haiku-5)/;

// code: what the window shows (AGENT_FAILED in agent.js).
class AiError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const codeOf = (status) => (status === 401 || status === 403 ? 'key' : status === 402 ? 'credit' : status === 404 ? 'model' : status === 429 ? 'busy' : 'service');

// An address for an OpenAI-like service, or ''. The key and the clients'
// messages go there, so it has to be https, except on this computer.
function cleanAddress(v) {
  let url;
  try {
    url = new URL(String(v || '').trim());
  } catch {
    return '';
  }
  const here = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && here))) return '';
  return `${url.origin}${url.pathname}`.replace(/\/(?:chat\/completions)?\/*$/, '');
}

function createAi({ fetch: doFetch = globalThis.fetch } = {}) {
  // ---------- Claude ----------
  // Only the person's own key and Anthropic's own address, whatever this computer's environment says.
  const claude = ({ key }) => new Anthropic({ apiKey: key, authToken: null, baseURL: 'https://api.anthropic.com', timeout: TIMEOUT_MS, maxRetries: 2, fetch: doFetch });

  function claudeError(err) {
    if (err instanceof AiError) return err;
    if (err instanceof Anthropic.APIConnectionError) return new AiError('offline');
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return new AiError('key');
    if (err instanceof Anthropic.NotFoundError) return new AiError('model');
    if (err instanceof Anthropic.RateLimitError) return new AiError('busy');
    if (err instanceof Anthropic.APIError) return new AiError(codeOf(err.status));
    return new AiError('service');
  }

  async function claudeModels(connection) {
    const ids = [];
    for await (const model of claude(connection).models.list({ limit: 100 })) {
      ids.push(model.id);
      if (ids.length >= 200) break;
    }
    return ids;
  }

  async function claudeWrite(connection, { model, system, now, turns }) {
    const request = {
      model,
      max_tokens: 16000,
      // What stays the same from one message to the next comes first, and is cached.
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }, { type: 'text', text: now }],
      messages: turns.map((t) => ({ role: t.role === 'me' ? 'assistant' : 'user', content: t.text })),
      ...(WITH_EFFORT.test(model) ? { output_config: { effort: 'medium' } } : {}),
    };
    const { messages, beta } = claude(connection);
    const response = WITH_FALLBACK.test(model)
      ? await beta.messages.create({ ...request, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
      : await messages.create(request);
    if (response.stop_reason === 'refusal') return HAND_OVER;
    if (response.stop_reason !== 'end_turn') throw new AiError('cut'); // half an answer is never sent
    return response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  }

  // ---------- OpenAI and services like it ----------
  async function ask({ address, key }, path, body) {
    const form = body instanceof FormData;
    let response;
    let text = '';
    try {
      response = await doFetch(`${address}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { accept: 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body && !form ? { 'content-type': 'application/json' } : {}) },
        body: form ? body : body && JSON.stringify(body),
        redirect: 'error', // the key goes to this address only
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      text = await response.text();
    } catch {
      throw new AiError('offline');
    }
    if (!response.ok) {
      // Gemini and xAI answer 400 to a wrong or expired key, and say so in words.
      const badKey = response.status === 400 && /api[ _-]?key/i.test(text.slice(0, 5000));
      throw Object.assign(new AiError(badKey ? 'key' : codeOf(response.status)), { status: response.status });
    }
    try {
      if (text.length > MAX_BYTES) throw new Error('too long');
      return JSON.parse(text);
    } catch {
      throw new AiError('service');
    }
  }
  const openAiLike = (c) => ({ ...c, address: AI_SERVICES[c.service].address || c.address });
  const NOT_FOR_CHAT = /embed|whisper|tts|dall-e|image|audio|realtime|moderation|transcri|sora|rerank|ocr|imagen|veo-|lyria|guard/i;

  async function otherModels(connection) {
    const to = openAiLike(connection);
    let answer;
    try {
      answer = await ask(to, '/models');
    } catch (err) {
      throw err.status === 400 ? new AiError('key') : err; // there is nothing else in this question to refuse
    }
    const data = Array.isArray(answer) ? answer : answer && answer.data; // Together sends the bare list
    if (!Array.isArray(data)) throw new AiError('service');
    const ids = data.map((m) => m && m.id).filter((id) => typeof id === 'string' && id && !NOT_FOR_CHAT.test(id))
      .map((id) => id.replace(/^models\//, '')).sort().slice(0, 2000);
    // Anybody gets this list, so the key is tried with the shortest question there is.
    // A model that isn't there says nothing either: then the next one is asked.
    for (const model of AI_SERVICES[connection.service].open ? ids.slice(0, 5) : []) {
      try {
        await ask(to, '/chat/completions', { model, messages: [{ role: 'user', content: 'Hi' }], max_tokens: 1 });
        break;
      } catch (err) {
        if (err.code === 'key' || err.code === 'offline') throw err;
        if (err.code !== 'model') break; // busy, no credit: the key itself was accepted
      }
    }
    return ids;
  }

  async function otherWrite(connection, { model, system, now, turns }) {
    const answer = await ask(openAiLike(connection), '/chat/completions', {
      model,
      messages: [{ role: 'system', content: `${system}\n\n${now}` }, ...turns.map((t) => ({ role: t.role === 'me' ? 'assistant' : 'user', content: t.text }))],
    });
    const choice = answer && Array.isArray(answer.choices) && answer.choices[0];
    if (!choice || !choice.message) throw new AiError('service');
    if (choice.message.refusal || choice.finish_reason === 'content_filter') return HAND_OVER;
    if (choice.finish_reason === 'length') throw new AiError('cut');
    // Some local models write their thinking into the answer.
    return String(choice.message.content || '').replace(/^\s*<think>[^]*?<\/think>/, '');
  }

  // What is said in a recording, at a service that has a model for it.
  async function hear(connection, { sound, kind }) {
    const type = /^audio\/[\w.+-]+/.exec(kind || '')?.[0] || 'audio/ogg';
    const ending = { 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'm4a', 'audio/wav': 'wav', 'audio/webm': 'webm' }[type] || 'ogg'; // they go by the name
    const body = new FormData();
    body.append('file', new Blob([sound], { type }), `voice.${ending}`);
    body.append('model', AI_SERVICES[connection.service].voice);
    const answer = await ask(openAiLike(connection), '/audio/transcriptions', body);
    if (!answer || typeof answer.text !== 'string') throw new AiError('service');
    return answer.text;
  }

  // connection: { service: one of AI_SERVICES, address (only for 'other'), key }
  const run = async (connection, onClaude, onOther) => {
    if (connection.service !== 'claude') return onOther();
    try {
      return await onClaude();
    } catch (err) {
      throw claudeError(err);
    }
  };
  return {
    // Also how a key is checked.
    models: (connection) => run(connection, () => claudeModels(connection), () => otherModels(connection)),
    write: (connection, request) => run(connection, () => claudeWrite(connection, request), () => otherWrite(connection, request)),
    hear,
  };
}

module.exports = { createAi, cleanAddress, AiError, HAND_OVER, CLAUDE_MODEL };
