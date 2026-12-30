# 課堂逐字稿 — Web 版（公開版）

純靜態網頁（HTML/JS/CSS，無建置步驟、無伺服器），可放在 GitHub Pages。
支援 **筆電桌機（Chrome / Safari / Edge）、iPhone、iPad**。

| 版本 | 位置 | 轉寫 | 翻譯 | 用途 |
|---|---|---|---|---|
| **Web 公開版**（本資料夾） | `web/` | OpenAI Realtime（`gpt-live-transcribe`） | OpenAI `gpt-6-luna` | 任何人、任何裝置，自備 OpenAI key |
| 個人版 | 上層 `server.js` + `public/` | 本機 Whisper | 本機 / OpenAI / Claude | 只在自己的 MacBook 上跑 |

## 使用方式

1. 開啟網址（必須是 **HTTPS**，或本機 `http://localhost`）。
2. 按「⚙ 設定」貼上自己的 OpenAI API key（建議在 OpenAI 後台建一把專用、設有月用量上限的 key）。設定頁只顯示最後 4 碼。
3. 按「即時錄音轉寫」→ 填名稱 / 課程 →「開始」→ 再按「● 開始錄音」（瀏覽器規定要使用者點擊才能開麥克風）。
   - 桌機可選麥克風（預設 = 系統預設）；iPhone / iPad 一律用裝置預設麥克風。
4. 英文約 1 秒內逐字出現（灰字為尚未定稿的部分）；每句完成後送翻譯，繁體中文整句一次顯示（可能晚 1–2 秒）。
5. 「⏹ 結束」後進入檢視頁：點任一句即可跳到該處播放、⭐ 標記重點、改名、補翻譯、匯出。
6. 首頁可搜尋名稱、課程與逐字稿內容（中英文），也可改名、刪除、匯出。

### 匯出
預設「只有英文」，可選「只有中文」或「中英對照」；格式 TXT / Markdown / SRT / VTT / PDF（開啟列印頁 → 儲存為 PDF）。選項：包含時間戳、只匯出 ⭐ 重點句。上次的選擇會記住。

### iPhone / iPad 注意事項
- 錄音時**保持畫面開著**。鎖定螢幕、切到其他 App、來電或切換 Safari 分頁，iOS 都會停止麥克風。頁面會用 Screen Wake Lock 讓螢幕常亮（iOS 16.4+），建議接電源。
- 被中斷後回到頁面會顯示「錄音已暫停」，已轉寫內容都在；點「繼續錄音」會接續同一堂課（錄音檔變成多段，播放時自動接續）。
- 轉寫連線若中斷（網路切換等），會自動重新連線，期間的音訊先暫存，逐字稿不會消失。
- 加到主畫面（分享 → 加入主畫面）後 Safari 比較不會清掉網站資料。

## 費用估算（100 分鐘課程，2026 年 12 月 OpenAI 定價）

| 項目 | 計算 | 約 |
|---|---|---|
| 即時轉寫 `gpt-live-transcribe` | $0.017 / 分鐘 × 100 | **US$1.70** |
| 翻譯 `gpt-6-luna`（$0.10 / 1M 輸入、$0.50 / 1M 輸出） | 約 900 句 × (~120 輸入 + ~40 輸出 tokens) | **US$0.03** |
| 講話時即時中文（暫定譯文，預設開啟） | 句子未結束時每 ≥1 秒、多 ≥3 個詞翻一次，約多 1～2 倍翻譯請求 | **約 +US$0.03～0.06** |
| 合計 | | **約 US$1.80** |

（「測試 key」只查詢模型資訊，不產生費用。不想要暫定譯文可在「⚙ 設定」關掉「講話時即時顯示中文」。）

## 隱私

- 錄音、逐字稿、翻譯都只存在**這台裝置的瀏覽器**（IndexedDB），不會上傳到任何其他伺服器；清除網站資料會一併刪除。
- API key 只存在這台裝置的 localStorage，只會傳給 `api.openai.com`：
  1. `POST /v1/realtime/client_secrets` 用你的 key 換一個 10 分鐘內有效的短期憑證；
  2. 用短期憑證開 `wss://api.openai.com/v1/realtime?intent=transcription` 傳送音訊（key 本身不放進 WebSocket）；
  3. `POST /v1/chat/completions` 翻譯每一句。
- 音訊與文字會依 OpenAI API 的資料政策處理。本程式不記錄 key（不寫 log、不顯示全文）。
- 「⚙ 設定 → 忘記 key」會把 key 從這台裝置刪除。
- 安全措施：頁面有嚴格的 Content-Security-Policy（只執行本站的 script，不載入任何第三方程式；網路連線只允許 `api.openai.com`），所有逐字稿、標題、課程等資料都經過 HTML 跳脫才顯示。
- **剩餘風險**：key 以明文存在瀏覽器 localStorage（瀏覽器沒有更安全又不需每次輸入的地方）。能在這台電腦上讀取瀏覽器資料的人或惡意擴充套件、或部署這個網站的 GitHub 帳號被入侵（可改掉 script），都可能拿到 key。請使用專用、設有月用量上限的 key，不用時按「忘記 key」，並在 OpenAI 後台隨時可撤銷。

## 本機試用

```sh
cd web && python3 -m http.server 8000     # 電腦上開 http://localhost:8000
```

iPad / iPhone 需要 HTTPS 才能用麥克風，區網 `http://192.168.x.x` 不行。可選：
- 部署到 GitHub Pages（自動 HTTPS），或
- 用 HTTPS 通道：`cloudflared tunnel --url http://localhost:8000`（或 `ngrok http 8000`）後在 iPad 開它給的 https 網址，或
- 用 `mkcert` 產生區網憑證並讓 iPad 信任該根憑證（較麻煩）。

## 測試

```sh
node --test web/test/*.test.mjs   # 句子組裝、VAD、匯出（純邏輯，不呼叫 API）
```

## 檔案

- `index.html` 列表 / 搜尋 / 設定，`live.html` 錄音，`session.html` 檢視與播放
- `js/realtime.js` Realtime 連線、重連、依 commit 順序組合結果；`js/vad.js` 瀏覽器端語音偵測（`gpt-live-transcribe` 不支援 server VAD，由瀏覽器決定何時 commit）
- `js/sentences.js` 切句與時間估算，`js/openai.js` API 呼叫，`js/translate-queue.js` 翻譯佇列
- `js/db.js` IndexedDB，`js/export.js` + `js/export-dialog.js` 匯出，`capture-worklet.js` 麥克風 → 24 kHz PCM16

## 語言設定

「⚙ 設定 → 語言」：**只聽英文**（預設，最穩）或 **自動多語言**。自動模式下，講中文的句子直接顯示（轉成臺灣繁體、不再翻譯，標記 `lang:"zh"`），其他語言照常翻成中文；匯出時中文原句在各語言選項都只輸出一次。
