# 课堂逐字稿（本机即时转写）

上课时边听边转：英文逐字稿即时出现（实测中位延迟约 0.2 秒），每句确认后再用 Chrome 内建翻译转成繁体中文。全部在本机执行，不用任何付费 API。

## 需求
- macOS（Apple Silicon）、Chrome 138 以上（内建 Translator API）
- `brew install whisper-cpp ffmpeg node`
- 模型：`models/ggml-large-v3-turbo.bin`（约 1.6 GB）
  ```
  curl -L -o models/ggml-large-v3-turbo.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
  ```

## 使用
```
npm install
npm start
```
用 Chrome 打开 http://localhost:5317 → 「● 即时录音转写」→ 选课程、标题 → 开始录音。
第一次会要求麦克风权限；勾选中文翻译时，第一次会下载翻译语言包（要在点「开始录音」时下载，之后离线可用）。

- 录音页：⭐ 标记重点（或按 S）、A-/A+ 字体、中文开关；往上捲动会暂停自动捲动。
- 结束后进入详情页：点任一句跳到该处播放、播放时高亮目前句子。
- 档案存在 `~/Lectures/<课程>/<日期 时间 标题>/`（transcript.md、bilingual.md、audio.m4a…）。
- 下课后自动「精修」：服务器用 `whisper-cli`（large-v3-turbo + Silero VAD）把整段 audio.m4a 重新转写一次，句子切得更准、错字更少（100 分钟约 2–3 分钟，M3 Max）。首页状态显示「精修中 N%」，详情页完成后自动更新；星号保留，英文有变的句子会在详情页用 Chrome 内建翻译重新补中文。原本的即时版存成 `transcript.live.json`。录音中不会开始精修（避免抢 GPU）。详情页可按「🔁 重新精修」。首次精修会自动下载 VAD 模型（约 1 MB）。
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

环境变数：`PORT`（预设 5317，whisper 用 PORT+1）、`LECTURES_DIR`、`WHISPER_MODEL`、`WHISPER_THREADS`、`MAX_WIN`、`STEP_MS`、`DEBUG_STEP=1`、`NO_REFINE=1`（关闭自动精修）。
