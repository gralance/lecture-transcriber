# 課堂逐字稿（本機即時轉寫）

[![CI](https://github.com/gralance/lecture-transcriber/actions/workflows/ci.yml/badge.svg)](https://github.com/gralance/lecture-transcriber/actions/workflows/ci.yml)

上課時邊聽邊轉：英文逐字稿即時出現（實測中位延遲約 0.2 秒，在本機 whisper.cpp 執行），每句確認後由伺服器送去翻譯成臺灣繁體中文（與轉寫並行，不會拖慢英文）。翻譯引擎可選：OpenAI `gpt-6-luna`（預設）、本地免費的 Hunyuan-MT-7B（llama.cpp）、或 Claude `claude-haiku-5-5`。

## 需求
- macOS（Apple Silicon）、Chrome
- `brew install whisper-cpp ffmpeg node`（本地翻譯另需 `brew install llama.cpp`）
- 模型：`models/ggml-large-v3-turbo.bin`（約 1.6 GB）
  ```
- 本地翻譯模型（選用）：`models/Hunyuan-MT-7B.Q4_K_M.gguf`（約 4.6 GB，執行時約佔 5 GB 記憶體，只在選用時啟動）
  curl -L -o models/ggml-large-v3-turbo.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
  ```

## 使用
```
npm install
npm start
```
用 Chrome 開啟 http://localhost:5317 → 「● 即時錄音轉寫」→ 選課程、標題 → 開始錄音。
第一次會要求麥克風許可權。

### 中文翻譯設定（首頁「⚙ 設定」）
- 選翻譯引擎、模型名稱、填 API key（只顯示「已設定」，不會回傳網頁）。存在 `~/.config/lecture-transcriber/config.json`（許可權 600，不在 repo 裡）；也接受環境變數 `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`。
- 設定頁可以按「從 FastTranslate 匯入 key」，把 FastTranslate Chrome 擴充套件裡存的 OpenAI key 匯入本機設定檔（只有按下按鈕時才會讀取 Chrome 的擴充套件儲存檔；只顯示末四碼）。
- 錄音頁工具列也有下拉選單可即時切換引擎（下一句起生效），每句中文後面的灰色小字是該句翻譯耗時（ms），方便比較。
- 每句英文確認後立刻送翻譯（附前 2 句當上下文）；離線或 API 錯誤會留在佇列裡退避重試，不會丟句子。沒翻到的句子開啟詳情頁時會自動補翻（`POST /api/sessions/:id/translate`）。
- 沒有任何 key 時：英文照常，錄音頁會提示去「⚙ 設定」。

- 錄音頁：⭐ 標記重點（或按 S）、A-/A+ 字型、中文開關；往上捲動會暫停自動捲動。
- 結束後進入詳情頁：點任一句跳到該處播放、播放時高亮目前句子。
- 檔案存在 `~/Lectures/<課程>/<日期 時間 標題>/`（transcript.md、bilingual.md、audio.m4a…）。
- 「精修」預設關閉：結束錄音後狀態直接是「完成」。需要時在詳情頁按「🔁 精修（較準，約 2–3 分鐘）」，伺服器用 `whisper-cli`（large-v3-turbo + Silero VAD）把整段 audio.m4a 重新轉寫，句子切得更準、錯字更少；星號保留，英文有變的句子會自動重新翻譯。原本的即時版存成 `transcript.live.json`。錄音中不會開始精修（避免搶 GPU）。想每堂課自動精修：在「⚙ 設定」勾選（config `autoRefine: true`）。
- 詳情頁「⬇ 匯出」：txt / md / 中英對照 md / srt / vtt。
- 首頁搜尋框同時搜逐字稿內容（中英文），點結果直接跳到該句。
- AI 筆記：`cd ~/Lectures && claude`，輸入 `/lecture-notes` → 產生 notes.md，詳情頁右側會顯示。

## 運作方式
- `server.js` 啟動 `whisper-server`（模型常駐 GPU），瀏覽器把 16 kHz PCM 每 100 ms 經 WebSocket 送來。
- 每 ~0.1 秒把「尚未確認」的音訊（≤ 約 10 秒）重轉一次；連續兩次結果相同的字首才確認（LocalAgreement-2），其餘顯示為灰色暫定字。
- 程式碼位置：`server.js` 只負責組裝；`lib/whisper-server.js`（whisper 程序與推理）、`lib/live-session.js`（LocalAgreement 邊聽邊轉）、`lib/live-socket.js`（WebSocket /live）、`lib/routes.js`（HTTP API）、`lib/session-store.js`（課堂檔案）、`lib/translation-jobs.js`＋`lib/translate.js`（翻譯）、`lib/refine-queue.js`＋`lib/refine.js`（精修）、`lib/llama.js`（本地翻譯模型）。
- log 標籤：`[whisper]` `[llama]` `[live]` `[zh]` `[refine]` `[api]`，後面接「課程/課堂」（翻譯再接 `#句號`），出問題時用 grep 就能縮小範圍。
- 加速關鍵：`audio_ctx` 依音長縮短 encoder（不補滿 30 秒）、`-nlp` 關掉語言機率、不帶 prompt（會誘發重複幻覺）。每輪推理約 130–160 ms（M3 Max）。

## 架構

![架構總覽：麥克風 → whisper.cpp → LocalAgreement-2 → 斷句 → llama.cpp 翻譯，全部在 MacBook 本機](docs/architecture.svg)

兩個版本：**個人版**（本機 Node 伺服器＋本地模型，`server.js`、`lib/`、`public/`）與**網頁版**（`web/`，GitHub Pages 靜態網站，只用 OpenAI，自備 key）。

### 個人版（本機）

```mermaid
flowchart LR
  subgraph Browser["瀏覽器 http://localhost:5317"]
    UI["public/ 網頁<br/>首頁 / 錄音 / 課堂"]
    Mic["麥克風 → AudioWorklet<br/>16 kHz PCM"]
  end
  Ext["FastTranslate 擴充功能"]
  subgraph Node["Node 伺服器 server.js（只綁 127.0.0.1:PORT）"]
    Routes["HTTP API lib/routes.js"]
    WS["WebSocket /live<br/>lib/live-socket.js"]
    Live["LiveSession<br/>LocalAgreement-2"]
    Jobs["翻譯佇列<br/>translation-jobs / translate"]
    ExtRoute["POST /api/ext/translate"]
    Refine["精修 refine-queue<br/>whisper-cli + ffmpeg"]
  end
  Whisper["whisper-server<br/>PORT+1"]
  Llama["llama-server 課堂翻譯<br/>PORT+2"]
  LlamaExt["llama-server 擴充功能<br/>PORT+3"]
  Models[("models/<br/>ggml-large-v3-turbo、HY-MT1.5-1.8B / Hunyuan-MT-7B gguf")]
  Lectures[("~/Lectures/課程/課堂/<br/>meta.json、transcript.json、audio.m4a、*.md")]
  Config[("~/.config/lecture-transcriber<br/>config.json（API key）")]
  Cloud["OpenAI / Anthropic API<br/>（選用）"]

  UI -- "REST" --> Routes
  Mic -- "PCM 每 100 ms" --> WS --> Live
  Live -- "/inference" --> Whisper
  Live --> Jobs
  Jobs -- "provider = local" --> Llama
  Jobs -- "provider = openai / claude" --> Cloud
  Ext -- "chrome-extension:// 來源" --> ExtRoute --> LlamaExt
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

### 網頁版（GitHub Pages）

```mermaid
flowchart LR
  subgraph Pages["GitHub Pages 靜態網站 web/"]
    WebUI["HTML / JS"]
  end
  subgraph Browser["使用者的瀏覽器"]
    WebUI2["web/ 執行中"]
    IDB[("IndexedDB<br/>課堂、逐字稿、API key")]
  end
  OpenAI["OpenAI API<br/>Realtime 轉寫＋翻譯"]
  Pages -- "下載靜態檔" --> WebUI2
  WebUI2 <--> IDB
  WebUI2 -- "使用者自己的 key，直接連線" --> OpenAI
```

### 即時轉寫流程（目標：英文 < 1 秒）

```mermaid
sequenceDiagram
  participant Mic as "麥克風（AudioWorklet）"
  participant B as "瀏覽器 live.html"
  participant S as "Node LiveSession"
  participant W as "whisper-server"
  participant T as "翻譯（local / OpenAI / Claude）"
  Mic->>B: 16 kHz PCM
  loop 每 100 ms
    B->>S: WebSocket binary chunk
  end
  loop 約每 0.1 秒
    S->>W: 尚未確認的音訊（10 秒內）
    W-->>S: 詞＋時間戳
    S->>S: LocalAgreement-2：連續兩次相同的字首才確認
    S-->>B: 暫定字（灰）／確認句（英文，目標 < 1 秒）
  end
  S->>T: 確認的句子（與轉寫並行，不擋英文）
  T-->>S: 臺灣繁中譯文（串流）
  S-->>B: 中文字幕
  S->>S: 寫入 ~/Lectures（transcript.json、audio）
```

## 延遲測試
```
npm start            # 另一個終端
say -o /tmp/t.aiff "..." && ffmpeg -i /tmp/t.aiff -ar 16000 -ac 1 /tmp/t.wav
npm run bench -- /tmp/t.wav
```
會以真實速度串流音檔，輸出每個字「說完 → 第一次出現在畫面」的延遲、推理時間、與離線整段轉寫的差異。

環境變數：`PORT`（預設 5317，whisper 用 PORT+1）、`LECTURES_DIR`、`WHISPER_MODEL`、`WHISPER_THREADS`、`MAX_WIN`、`STEP_MS`、`DEBUG_STEP=1`、`TRANSLATE_MOCK=1`（假翻譯，300 ms 後回「【譯】+原文」，測試用）、`LT_CONFIG_DIR`（設定檔資料夾）、`LLAMA_ARGS`（額外傳給 llama-server 的引數）。

## 測試
```
npm test        # 單元測試（含 web/test；全部 mock，不需要模型、網路或 API key）
npm run check   # 所有前後端 JS 的語法檢查（CI 也會跑）
```

## 語言設定

「⚙ 設定 → 語言」：**只聽英文**（預設，最穩）或 **自動多語言**。自動模式下，講中文的句子直接顯示（轉成臺灣繁體、不再翻譯，標記 `lang:"zh"`），其他語言照常翻成中文；匯出時中文原句在各語言選項都只輸出一次。

## 隱私

- **留在本機**：錄音（`audio.pcm` / `audio.m4a`）、逐字稿、筆記都存在 `~/Lectures`；設定與 API key 存在 `~/.config/lecture-transcriber/config.json`。個人版預設使用本地模型（whisper.cpp、llama.cpp），轉寫和翻譯都不離開電腦；伺服器只綁 `127.0.0.1`，並拒絕其他網站來源的請求。
- **送到雲端（只有選用時）**：選 OpenAI / Claude 翻譯時，確認的英文句子（附前一兩句當上下文）會送到該服務；音訊不會送出。
- **網頁版**：音訊與文字由瀏覽器直接送到 OpenAI（使用者自己的 key）；課堂存在瀏覽器的 IndexedDB、key 存在 localStorage，沒有其他伺服器。詳見 [web/README.md](web/README.md#隱私) 的剩餘風險說明。
- **安全標頭**：個人版對頁面送出 CSP（禁止 inline script、外框嵌入）、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`；匯出的列印頁在 CSP sandbox 裡開啟。
- 這個 repo 不含任何錄音、模型或 key（`models/` 已 gitignore）。

## 授權

MIT，見 [LICENSE](LICENSE)。
