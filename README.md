# 课堂逐字稿（本机即时转写）

上课时边听边转：英文逐字稿即时出现（实测中位延迟约 0.2 秒，在本机 whisper.cpp 执行），每句确认后由服务器送去翻译成台湾繁体中文（与转写并行，不会拖慢英文）。翻译引擎可选：OpenAI `gpt-6-luna`（预设）、本地免费的 Hunyuan-MT-7B（llama.cpp）、或 Claude `claude-haiku-5-5`。

## 需求
- macOS（Apple Silicon）、Chrome
- `brew install whisper-cpp ffmpeg node`（本地翻译另需 `brew install llama.cpp`）
- 模型：`models/ggml-large-v3-turbo.bin`（约 1.6 GB）
  ```
- 本地翻译模型（选用）：`models/Hunyuan-MT-7B.Q4_K_M.gguf`（约 4.6 GB，执行时约占 5 GB 记忆体，只在选用时启动）
  curl -L -o models/ggml-large-v3-turbo.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
  ```

## 使用
```
npm install
npm start
```
用 Chrome 打开 http://localhost:5317 → 「● 即时录音转写」→ 选课程、标题 → 开始录音。
第一次会要求麦克风权限。

### 中文翻译设定（首页「⚙ 设定」）
- 选翻译引擎、模型名称、填 API key（只显示「已设定」，不会回传网页）。存在 `~/.config/lecture-transcriber/config.json`（权限 600，不在 repo 里）；也接受环境变数 `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`。
- 没填 OpenAI key 时，会自动沿用 FastTranslate Chrome 扩展里存的 OpenAI key（只读取 Chrome 的扩展储存档，不会显示完整 key）。
- 录音页工具列也有下拉选单可即时切换引擎（下一句起生效），每句中文后面的灰色小字是该句翻译耗时（ms），方便比较。
- 每句英文确认后立刻送翻译（附前 2 句当上下文）；离线或 API 错误会留在队列里退避重试，不会丢句子。没翻到的句子打开详情页时会自动补翻（`POST /api/sessions/:id/translate`）。
- 没有任何 key 时：英文照常，录音页会提示去「⚙ 设定」。

- 录音页：⭐ 标记重点（或按 S）、A-/A+ 字体、中文开关；往上捲动会暂停自动捲动。
- 结束后进入详情页：点任一句跳到该处播放、播放时高亮目前句子。
- 档案存在 `~/Lectures/<课程>/<日期 时间 标题>/`（transcript.md、bilingual.md、audio.m4a…）。
- 「精修」预设关闭：结束录音后状态直接是「完成」。需要时在详情页按「🔁 精修（较准，约 2–3 分钟）」，服务器用 `whisper-cli`（large-v3-turbo + Silero VAD）把整段 audio.m4a 重新转写，句子切得更准、错字更少；星号保留，英文有变的句子会自动重新翻译。原本的即时版存成 `transcript.live.json`。录音中不会开始精修（避免抢 GPU）。想每堂课自动精修：在「⚙ 设定」勾选（config `autoRefine: true`）。
- 详情页「⬇ 导出」：txt / md / 中英对照 md / srt / vtt。
- 首页搜索框同时搜逐字稿内容（中英文），点结果直接跳到该句。
- AI 笔记：`cd ~/Lectures && claude`，输入 `/lecture-notes` → 产生 notes.md，详情页右侧会显示。

## 运作方式
- `server.js` 启动 `whisper-server`（模型常驻 GPU），浏览器把 16 kHz PCM 每 100 ms 经 WebSocket 送来。
- 每 ~0.1 秒把「尚未确认」的音频（≤ 约 10 秒）重转一次；连续两次结果相同的前缀才确认（LocalAgreement-2），其余显示为灰色暂定字。
- 加速关键：`audio_ctx` 依音长缩短 encoder（不补满 30 秒）、`-nlp` 关掉语言机率、不带 prompt（会诱发重复幻觉）。每轮推理约 130–160 ms（M3 Max）。

## 延迟测试
```
npm start            # 另一个终端
say -o /tmp/t.aiff "..." && ffmpeg -i /tmp/t.aiff -ar 16000 -ac 1 /tmp/t.wav
npm run bench -- /tmp/t.wav
```
会以真实速度串流音档，输出每个字「说完 → 第一次出现在画面」的延迟、推理时间、与离线整段转写的差异。

环境变数：`PORT`（预设 5317，whisper 用 PORT+1）、`LECTURES_DIR`、`WHISPER_MODEL`、`WHISPER_THREADS`、`MAX_WIN`、`STEP_MS`、`DEBUG_STEP=1`、`TRANSLATE_MOCK=1`（假翻译，300 ms 后回「【译】+原文」，测试用）、`LT_CONFIG_DIR`（设定档资料夹）、`LLAMA_ARGS`（额外传给 llama-server 的参数）。

## 测试
```
npm test     # 翻译模组单元测试（全部 mock，不会呼叫付费 API）
```
