# Live Lecture Transcriber (on-device)

[![CI](https://github.com/gralance/lecture-transcriber/actions/workflows/ci.yml/badge.svg)](https://github.com/gralance/lecture-transcriber/actions/workflows/ci.yml)

Live English captions for lectures, translated sentence by sentence into Traditional Chinese (Taiwan), running entirely on a MacBook.

- English words appear while the speaker is still talking. Measured median latency is about 0.2 s, on synthetic test audio with whisper.cpp running locally.
- Each confirmed sentence is translated in parallel, so translation never slows down the English captions.
- Translation engines:
  - Local HY-MT1.5-1.8B via llama.cpp (default, free, offline).
  - Optional: Hunyuan-MT-7B locally, OpenAI `gpt-6-luna`, or Claude `claude-haiku-5-5`.

I built this to keep up with fast-paced lectures in my second language.

## Requirements
- macOS on Apple Silicon, and Chrome.
- `brew install whisper-cpp ffmpeg node llama.cpp`
- Speech model `models/ggml-large-v3-turbo.bin` (about 1.6 GB):
  ```
  curl -L -o models/ggml-large-v3-turbo.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
  ```
- Local translation model `models/HY-MT1.5-1.8B-Q8_0.gguf` (about 1.9 GB).
- Optional: `models/Hunyuan-MT-7B.Q4_K_M.gguf` (about 4.6 GB, about 5 GB of RAM while running; started only when selected).

## Usage
```
npm install
npm start
```
Open http://localhost:5317 in Chrome. Choose "● 即時錄音轉寫" (live recording), pick a course and title, and start recording. Chrome asks for microphone permission the first time.

The interface is in Traditional Chinese by default. You can switch it to English in Settings.

### Translation settings (home page → "⚙ 設定" / Settings)
- **Engine, model and API key.** Choose the engine and model, and enter an API key if needed.
  - The page only ever shows the key as "set"; it is never sent back to the page.
  - Settings are stored in `~/.config/lecture-transcriber/config.json` with permission 600, outside the repo.
  - The environment variables `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` are also accepted.
- **"從 FastTranslate 匯入 key" (Import key from FastTranslate).** Copies the OpenAI key saved in the FastTranslate Chrome extension into the local config.
  - Chrome's extension storage is read only when you press the button.
  - Only the last 4 characters are shown.
- **Switching engines while recording.** A dropdown in the recording toolbar changes the engine; the change applies from the next sentence.
  - A small gray number after each Chinese line shows how long that sentence took to translate (ms), so engines are easy to compare.
- **What gets translated.**
  - Each English sentence is sent for translation as soon as it is confirmed, with the previous 2 sentences as context.
  - Network or API errors leave the sentence in a queue that retries with backoff, so no sentence is lost.
  - Untranslated sentences are filled in automatically when you open the lecture's detail page (`POST /api/sessions/:id/translate`).
- **Custom (OpenAI-compatible).** Pick "自訂（OpenAI 相容）" to use any server that speaks `/v1/chat/completions`, such as Ollama or LM Studio (see [OpenAI-compatible API](#openai-compatible-api)).
- **Without any key**, English captions still work, and the recording page tells you to configure translation in Settings.

### Recording page
- ⭐ marks a highlight (shortcut: S).
- A-/A+ change the font size, and Chinese captions can be toggled on and off.
- Scrolling up pauses auto-scroll.

### Detail page
- **Playback.** Click any sentence to play from there; the current sentence is highlighted during playback.
- **Storage.** Lectures are saved under `~/Lectures/<course>/<date time title>/` (transcript.md, bilingual.md, audio.m4a, …).
- **"🔁 精修" (Refine, more accurate, about 2–3 minutes).**
  - Off by default; when you stop recording, the status is simply "done".
  - When you run it, the server re-transcribes the whole audio.m4a with `whisper-cli` (large-v3-turbo with Silero VAD). This gives better sentence boundaries and fewer errors.
  - Highlights are kept, and sentences whose English changed are re-translated automatically.
  - The original live transcript is saved as `transcript.live.json`.
  - Refine never starts while recording, so it doesn't compete for the GPU.
  - To refine every lecture automatically, enable it in Settings (`autoRefine: true`).
- **"⬇ 匯出" (Export):** txt, md, bilingual md, srt, vtt.

### Other
- The search box on the home page searches transcript text in both English and Chinese; clicking a result jumps to that sentence.
- **AI notes:** run `cd ~/Lectures && claude`, then `/lecture-notes`. This generates notes.md, which appears on the right side of the detail page.

## How it works
- **Streaming audio.** `server.js` starts `whisper-server`, which keeps the model resident on the GPU. The browser sends 16 kHz PCM every 100 ms over a WebSocket.
- **Committing words (LocalAgreement-2).**
  - About every 0.1 s, the server re-transcribes the audio that is not yet confirmed (up to about 10 s).
  - A word is committed only when two consecutive runs agree on it.
  - Everything else is shown as gray tentative text.
- **What makes it fast.**
  - `audio_ctx` shortens the encoder to the audio length instead of padding to 30 s.
  - `-nlp` disables language probabilities.
  - No prompt is passed, because prompts tend to cause repetition hallucinations.
  - Each inference round takes about 130–160 ms on an M3 Max.
- **Code layout.** `server.js` only wires things together.

  | Module | Responsibility |
  |---|---|
  | `lib/whisper-server.js` | whisper process and inference |
  | `lib/live-session.js` | LocalAgreement streaming |
  | `lib/live-socket.js` | WebSocket `/live` |
  | `lib/routes.js` | HTTP API |
  | `lib/session-store.js` | lecture files |
  | `lib/translation-jobs.js`, `lib/translate.js` | translation |
  | `lib/refine-queue.js`, `lib/refine.js` | refine |
  | `lib/llama.js` | local translation model |

- **Logging.** Log tags are `[whisper]` `[llama]` `[live]` `[zh]` `[refine]` `[api]`. Each tag is followed by "course/lecture", and translation lines also carry `#sentence`, so grep narrows a problem down quickly.

## Architecture

![Architecture overview: mic → whisper.cpp → LocalAgreement-2 → sentence splitter → llama.cpp translation, all on the MacBook](docs/architecture.svg)

There are two editions:
- **Personal edition:** a local Node server with local models (`server.js`, `lib/`, `public/`).
- **Web edition:** `web/`, a static GitHub Pages site that uses OpenAI only, with the user's own key.

### Personal edition (local)

```mermaid
flowchart LR
  subgraph Browser["Browser http://localhost:5317"]
    UI["public/ pages<br/>home / recording / lecture"]
    Mic["Mic → AudioWorklet<br/>16 kHz PCM"]
  end
  Ext["FastTranslate extension"]
  subgraph Node["Node server server.js (binds 127.0.0.1:PORT only)"]
    Routes["HTTP API lib/routes.js"]
    WS["WebSocket /live<br/>lib/live-socket.js"]
    Live["LiveSession<br/>LocalAgreement-2"]
    Jobs["Translation queue<br/>translation-jobs / translate"]
    ExtRoute["/v1/chat/completions, /v1/models<br/>(+ deprecated /api/ext/translate)"]
    Refine["Refine refine-queue<br/>whisper-cli + ffmpeg"]
  end
  Whisper["whisper-server<br/>PORT+1"]
  Llama["llama-server lecture translation<br/>PORT+2"]
  LlamaExt["llama-server extension<br/>PORT+3"]
  Models[("models/<br/>ggml-large-v3-turbo, HY-MT1.5-1.8B / Hunyuan-MT-7B gguf")]
  Lectures[("~/Lectures/course/lecture/<br/>meta.json, transcript.json, audio.m4a, *.md")]
  Config[("~/.config/lecture-transcriber<br/>config.json (API key)")]
  Cloud["OpenAI / Anthropic API<br/>or any OpenAI-compatible server<br/>(optional)"]

  UI -- "REST" --> Routes
  Mic -- "PCM every 100 ms" --> WS --> Live
  Live -- "/inference" --> Whisper
  Live --> Jobs
  Jobs -- "provider = local" --> Llama
  Jobs -- "provider = openai / claude / custom" --> Cloud
  Ext -- "chrome-extension:// origin, curl, OpenAI clients" --> ExtRoute --> LlamaExt
  Whisper --- Models
  Llama --- Models
  LlamaExt --- Models
  Refine --- Models
  Routes --> Refine
  Live --> Lectures
  Routes --> Lectures
  Refine --> Lectures
  Routes --> Config
```

### Web edition (GitHub Pages)

```mermaid
flowchart LR
  subgraph Pages["GitHub Pages static site web/"]
    WebUI["HTML / JS"]
  end
  subgraph Browser["User's browser"]
    WebUI2["web/ running"]
    IDB[("IndexedDB<br/>lectures, transcripts, API key")]
  end
  OpenAI["OpenAI API<br/>Realtime transcription + translation"]
  Pages -- "static files" --> WebUI2
  WebUI2 <--> IDB
  WebUI2 -- "user's own key, direct connection" --> OpenAI
```

### Live transcription flow (goal: English in under 1 s)

```mermaid
sequenceDiagram
  participant Mic as "Mic (AudioWorklet)"
  participant B as "Browser live.html"
  participant S as "Node LiveSession"
  participant W as "whisper-server"
  participant T as "Translation (local / OpenAI / Claude)"
  Mic->>B: 16 kHz PCM
  loop every 100 ms
    B->>S: WebSocket binary chunk
  end
  loop about every 0.1 s
    S->>W: unconfirmed audio (up to 10 s)
    W-->>S: words + timestamps
    S->>S: LocalAgreement-2: commit prefix seen twice
    S-->>B: tentative words (gray) / committed sentence (English, goal < 1 s)
  end
  S->>T: committed sentence (in parallel, never blocks English)
  T-->>S: Traditional Chinese translation (streamed)
  S-->>B: Chinese captions
  S->>S: write to ~/Lectures (transcript.json, audio)
```

## OpenAI-compatible API
The app serves a small OpenAI-compatible API on its own port (127.0.0.1 only), backed by the local HY-MT model on its own llama-server (PORT+3, started lazily).
- `GET /v1/models` lists the local translation models whose files are in `models/`.
- `POST /v1/chat/completions` translates the **last `user` message** into Traditional Chinese (Taiwan). System prompts and other messages are ignored, because HY-MT needs its own prompt.
  - `model`: a name from `/v1/models`; unknown or empty means the default local model.
  - `source_lang` (optional, e.g. `"ja"`): a language hint. `temperature` (optional, 0–2, default 0.7).
  - `stream: true` returns SSE `chat.completion.chunk` events, one per sentence, ending with `data: [DONE]`.
  - `warm: true` only loads the model and returns `{"ready": true, "model": …}`.
  - Errors use the OpenAI shape `{"error": {"message", "type", "code"}}`.
- Requests are accepted without an Origin (curl and other local tools), from `chrome-extension://` origins and from the app's own pages; other websites get 403. An `Authorization: Bearer …` header is accepted and ignored.
- `POST /api/ext/translate` is deprecated and kept for older FastTranslate versions; it uses the same engine and gives the same result.

```
curl http://127.0.0.1:5317/v1/models
curl http://127.0.0.1:5317/v1/chat/completions -H 'content-type: application/json' \
  -d '{"model":"HY-MT1.5-1.8B-Q8_0.gguf","messages":[{"role":"user","content":"Hash tables are fast."}]}'
```

### Using Ollama or LM Studio for lecture translation
In Settings choose "自訂（OpenAI 相容）" and fill in the base URL and model, then press "測試連線" (Test connection), which lists the server's models.
- Ollama: base URL `http://localhost:11434/v1`, model e.g. `qwen3:8b` (from `ollama list`), no key.
- LM Studio: start the local server, base URL `http://localhost:1234/v1`, model as shown in LM Studio, no key.
- The key field is optional; it is stored like the other keys and only the last 4 characters are shown.

## Latency benchmark
```
npm start            # in another terminal
say -o /tmp/t.aiff "..." && ffmpeg -i /tmp/t.aiff -ar 16000 -ac 1 /tmp/t.wav
npm run bench -- /tmp/t.wav
```
The benchmark streams the audio file at real-time speed and prints, for each word, the delay from "spoken" to "first shown on screen". It also prints inference time and the difference from an offline full-file transcription.

### Environment variables
| Variable | Meaning |
|---|---|
| `PORT` | Server port, default 5317; whisper uses PORT+1 |
| `LECTURES_DIR` | Where lectures are saved |
| `WHISPER_MODEL`, `WHISPER_THREADS` | whisper model file and thread count |
| `MAX_WIN`, `STEP_MS` | Streaming window and step |
| `DEBUG_STEP=1` | Verbose per-step logging |
| `TRANSLATE_MOCK=1` | Fake translation for tests: returns "【譯】" + the source text after 300 ms |
| `LT_CONFIG_DIR` | Config directory |
| `LLAMA_ARGS` | Extra arguments for llama-server |

## Tests
```
npm test        # unit tests, including web/test; fully mocked, no models, network or API keys needed
npm run check   # syntax check of all front-end and back-end JS (also runs in CI)
```

## Language settings

In "⚙ 設定 → 語言" (Settings → Language):
- **English only** is the default and the most stable.
- **Auto multilingual:**
  - Chinese sentences are shown directly, converted to Taiwan Traditional, and not translated. They are tagged `lang:"zh"`.
  - Sentences in other languages are translated into Chinese as usual.
  - On export, each Chinese source sentence appears once in every format.

## Privacy

- **Stays on your machine:**
  - Recordings (`audio.pcm`, `audio.m4a`), transcripts and notes are stored in `~/Lectures`.
  - Settings and API keys are stored in `~/.config/lecture-transcriber/config.json`.
  - By default the personal edition uses local models (whisper.cpp and llama.cpp), so neither audio nor text leaves the computer.
  - The server binds to `127.0.0.1` only and rejects requests from other websites.
- **Sent to the cloud (only if you choose it):** with OpenAI or Claude translation, confirmed English sentences, plus one or two previous sentences as context, are sent to that service. Audio is never sent.
- **Web edition:**
  - Audio and text go directly from the browser to OpenAI with the user's own key.
  - Lectures are stored in the browser's IndexedDB and the key in localStorage; there is no other server.
  - See [web/README.md](web/README.md) for remaining risks.
- **Security headers:**
  - The personal edition sends a CSP that blocks inline scripts and framing, plus `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.
  - The exported print page opens in a CSP sandbox.
- This repo contains no recordings, models or keys (`models/` is gitignored).

## License

MIT, see [LICENSE](LICENSE).
