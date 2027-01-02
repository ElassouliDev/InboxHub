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
  const isAiService = (id) => typeof id === 'string' && Object.hasOwn(AI_SERVICES, id);

  const api = { AI_SERVICES, isAiService };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(window, api);
})();
