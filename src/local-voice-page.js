// Writes voice messages down on this computer, in the page of local-voice.js.
// Everything it loads comes from there; it can't reach the internet.
import { env, pipeline, Tensor } from './transformers.min.js';

env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = '/models/'; // a whole address would count as another site's
env.useBrowserCache = false;
Object.assign(env.backends.onnx.wasm, { wasmPaths: new URL('./', location.href).href, numThreads: Math.max(1, Math.min(4, Math.floor(navigator.hardwareConcurrency / 2))) });

const RATE = 16000;
const SILENCE = 0.005; // the loudest second is quieter than this: Whisper would make words up
let loaded = null; // { model, pipe }

function load({ model, dtype }) {
  if (!loaded || loaded.model !== model) {
    const before = loaded;
    loaded = { model, pipe: Promise.resolve(before && before.pipe).catch(() => null).then((old) => old && old.dispose())
      .then(() => pipeline('automatic-speech-recognition', model, { dtype, device: 'wasm' })) };
    loaded.pipe.catch(() => { loaded = null; });
  }
  return loaded.pipe;
}

function isSilent(samples) {
  for (let from = 0; from < samples.length; from += RATE) {
    const part = samples.subarray(from, from + RATE);
    if (Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length) > SILENCE) return false;
  }
  return true;
}

// Without this the library takes everything for English. Listening is the slow
// part: what it heard of the first 30 seconds is kept for writing them down.
async function languageOf({ model, processor }, samples) {
  const { lang_to_id: ids, decoder_start_token_id: start } = model.generation_config;
  const listen = Object.getPrototypeOf(model)._prepare_encoder_decoder_kwargs_for_generation;
  const { encoder_outputs: heard } = await listen.call(model, { model_inputs: await processor(samples.subarray(0, 30 * RATE)), generation_config: { guidance_scale: null } });
  model._prepare_encoder_decoder_kwargs_for_generation = async ({ model_inputs: inputs }) => {
    delete model._prepare_encoder_decoder_kwargs_for_generation; // only the first time
    return { ...inputs, encoder_outputs: heard };
  };
  const { logits } = await model({ encoder_outputs: heard, decoder_input_ids: new Tensor('int64', [BigInt(start)], [1, 1]) });
  const best = Object.entries(ids).reduce((a, b) => (logits.data[b[1]] > logits.data[a[1]] ? b : a));
  return best[0].replace(/[<|>]/g, '');
}

window.writeDown = async ({ sound, model, dtype }) => {
  const bytes = await (await fetch(sound)).arrayBuffer();
  const samples = (await new OfflineAudioContext(1, RATE, RATE).decodeAudioData(bytes)).getChannelData(0);
  if (isSilent(samples)) return { text: '' };
  const pipe = await load({ model, dtype });
  const language = await languageOf(pipe, samples);
  const { text } = await pipe(samples, { language, task: 'transcribe', chunk_length_s: 30, stride_length_s: 5 });
  return { text, language };
};
window.ready = true;
