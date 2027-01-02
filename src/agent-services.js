// The AI services the agent can use. All but Claude speak OpenAI's language, so
// an address is all it takes; the key goes to that address and nowhere else.
// Used by the window (the list in Settings) and the main process.
//   local: runs on this computer, needs no key
//   voice: its model that writes down what is said in a recording
//   open: lists its models to anybody, so the list says nothing about the key
(function () {
  const AI_SERVICES = {
    claude: { label: 'Claude (Anthropic)' },
    openai: { label: 'OpenAI (ChatGPT)', address: 'https://api.openai.com/v1', voice: 'gpt-4o-mini-transcribe' },
    gemini: { label: 'Google Gemini', address: 'https://generativelanguage.googleapis.com/v1beta/openai' },
    cerebras: { label: 'Cerebras', address: 'https://api.cerebras.ai/v1' },
    cohere: { label: 'Cohere', address: 'https://api.cohere.ai/compatibility/v1' },
    deepinfra: { label: 'DeepInfra', address: 'https://api.deepinfra.com/v1/openai', voice: 'openai/whisper-large-v3' },
    deepseek: { label: 'DeepSeek', address: 'https://api.deepseek.com' },
    fireworks: { label: 'Fireworks AI', address: 'https://api.fireworks.ai/inference/v1' },
    groq: { label: 'Groq', address: 'https://api.groq.com/openai/v1', voice: 'whisper-large-v3' },
    huggingface: { label: 'Hugging Face', address: 'https://router.huggingface.co/v1', open: true },
    kimi: { label: 'Kimi (Moonshot AI)', address: 'https://api.moonshot.ai/v1' },
    minimax: { label: 'MiniMax', address: 'https://api.minimax.io/v1' },
    mistral: { label: 'Mistral AI', address: 'https://api.mistral.ai/v1', voice: 'voxtral-mini-latest' },
    nebius: { label: 'Nebius Token Factory', address: 'https://api.tokenfactory.nebius.com/v1' },
    nvidia: { label: 'NVIDIA NIM', address: 'https://integrate.api.nvidia.com/v1', open: true },
    ollamacloud: { label: 'Ollama Cloud', address: 'https://ollama.com/v1', open: true },
    openrouter: { label: 'OpenRouter', address: 'https://openrouter.ai/api/v1', open: true },
    qwen: { label: 'Qwen (Alibaba Cloud)', address: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1' },
    sambanova: { label: 'SambaNova', address: 'https://api.sambanova.ai/v1', open: true },
    together: { label: 'Together AI', address: 'https://api.together.ai/v1', voice: 'openai/whisper-large-v3' },
    vercel: { label: 'Vercel AI Gateway', address: 'https://ai-gateway.vercel.sh/v1' },
    xai: { label: 'xAI (Grok)', address: 'https://api.x.ai/v1' },
    zai: { label: 'Z.ai (GLM)', address: 'https://api.z.ai/api/paas/v4' },
    ollama: { label: 'Ollama', address: 'http://localhost:11434/v1', local: true },
    lmstudio: { label: 'LM Studio', address: 'http://localhost:1234/v1', local: true },
    other: { label: '', local: true }, // the person types the address
  };

  // Whisper, to write voice messages down on this computer (local-voice.js). Each
  // file is checked against its sum, so an address can't be made to give another.
  const VOICE_MODELS = {
    small: {
      repo: 'onnx-community/whisper-small', revision: '36050c46d777d46dc4b5f43f6d90574fc38f8732', dtype: 'q8',
      files: [
        { name: 'config.json', size: 2227, sha256: '457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18' },
        { name: 'generation_config.json', size: 3893, sha256: 'f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0' },
        { name: 'preprocessor_config.json', size: 339, sha256: 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d' },
        { name: 'tokenizer.json', size: 2480466, sha256: '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566' },
        { name: 'tokenizer_config.json', size: 282683, sha256: '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce' },
        { name: 'onnx/encoder_model_quantized.onnx', size: 92326160, sha256: 'a43a83f3c5361cd591cfa7c36f14b43cf7cb22f47a415cc14a8d557be800fa92' },
        { name: 'onnx/decoder_model_merged_quantized.onnx', size: 156750845, sha256: 'ec07c3cbb64172c39791e26ee870a65ac22b458c36722bfe2776b3dbf741e0c9' },
      ],
    },
    turbo: {
      repo: 'onnx-community/whisper-large-v3-turbo', revision: '20ccdf3fb3c2a33b7f66a4da0ce50b4b1c2db0c0', dtype: 'q4',
      files: [
        { name: 'config.json', size: 1332, sha256: '35cd83669f75bc2867f3b3a4461850392d5e308cd6ea951c3700539883c28df1' },
        { name: 'generation_config.json', size: 3897, sha256: '16f95291d2f47c944d3c2b19390bba7965666555c1ea2a0bdc850d1fab45612f' },
        { name: 'preprocessor_config.json', size: 340, sha256: '7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711' },
        { name: 'tokenizer.json', size: 2480617, sha256: '6d8cbd7cd0d8d5815e478dac67b85a26bbe77c1f5e0c6d76d1ce2abc0e5f21ca' },
        { name: 'tokenizer_config.json', size: 282843, sha256: '844b642c73a91359722f47b35705f7174686df33d252695d8572cf9ac03a6389' },
        { name: 'onnx/encoder_model_q4.onnx', size: 424942775, sha256: '7e64b20dd7b556cb7a2c1c65d9fbf31af985323c006f993d2a9dd10083547d78' },
        { name: 'onnx/decoder_model_merged_q4.onnx', size: 334147222, sha256: '8b933ac24074a24a1635084d06a4ed37e387ef22d980f184a5fc27418e9ceeb8' },
      ],
    },
  };
  const isAiService = (id) => typeof id === 'string' && Object.hasOwn(AI_SERVICES, id);

  const api = { AI_SERVICES, isAiService, VOICE_MODELS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(window, api);
})();
