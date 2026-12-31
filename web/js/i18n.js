// 介面語言（i18n）：繁體中文（台灣，預設）與 English。只翻介面文字，逐字稿、譯文、匯出內容一律不翻。
// public/i18n.js 與 web/js/i18n.js 內容必須完全相同（test/shared-copies.test.mjs 會檢查）。
// HTML：data-i18n（textContent）、data-i18n-html（innerHTML，只用於本檔內建的字串）、
//       data-i18n-title、data-i18n-placeholder、data-i18n-aria（aria-label）。JS：t(key, { 參數 })。
export const LANGS = ["zh-Hant", "en"];
const LOCALE = { "zh-Hant": "zh-Hant-TW", en: "en-US" };

export const STRINGS = {
  "zh-Hant": {
    "app.name": "課堂逐字稿",
    "btn.cancel": "取消", "btn.save": "儲存", "btn.close": "關閉", "btn.start": "開始", "btn.export": "匯出",
    "nav.home": "首頁", "nav.all": "全部檔案", "nav.trash": "垃圾桶", "nav.backHome": "回首頁",
    "engine.starting": "轉寫引擎啟動中…", "engine.ready": "轉寫引擎就緒（本機）", "engine.loading": "轉寫引擎載入中…",
    "engine.noKey": "中文翻譯未設定 key", "engine.offline": "伺服器未連線",
    "home.search": "搜尋名稱、課程或逐字稿內容", "home.searchIcon": "🔍 搜尋名稱、課程或逐字稿內容",
    "home.rec": "即時錄音轉寫", "home.settings": "⚙ 設定", "home.setTip": "翻譯服務與 API key",
    "home.tagFilter": "依課程標籤篩選", "home.table": "課堂清單", "home.allChip": "全部",
    "home.emptyP": "還沒有任何檔案。點右上角「即時錄音轉寫」開始第一堂課。",
    "home.emptyW": "還沒有任何檔案。按「即時錄音轉寫」開始第一堂課。", "home.noMatch": "找不到符合的檔案",
    "home.restore": "還原", "home.deleteForever": "永久刪除", "home.toTrash": "移到垃圾桶",
    "home.confirmDeleteForever": "永久刪除這堂課（含音檔）？無法復原。",
    "home.hits": "逐字稿內容：{n} 筆", "home.hitsMore": "逐字稿內容：{n} 筆以上", "home.noHits": "沒有符合的句子",
    "col.name": "名稱", "col.course": "課程", "col.duration": "時長", "col.date": "日期", "col.status": "狀態",
    "status.recording": "錄音中", "status.done": "完成", "status.interrupted": "已中斷", "status.queued": "等待精修", "status.refining": "精修中",
    "new.course": "課程標籤", "new.courseOptional": "課程標籤（可不選）", "new.title": "標題",
    "new.titlePhP": "例如：第 12 周 迴歸分析", "new.titlePhW": "例如：Week 3 – Thermodynamics",
    "new.mic": "麥克風", "new.micBuiltin": "麥克風：MacBook Pro 麥克風（只使用內建麥克風）", "new.micLabel": "麥克風：{label}",
    "new.noMicPerm": "沒有麥克風許可權：請在網址列左側允許麥克風。",
    "new.showZh": "顯示中文翻譯（繁體，伺服器端 AI 翻譯）", "new.go": "開始錄音",
    "new.micListHint": "清單是空的或沒有名稱時，先開始錄一次讓瀏覽器取得權限。",
    "new.webHint": "英文即時轉寫 + 每句完成後翻成繁體中文。錄音與逐字稿都只存在這台裝置。",
    "new.defaultTitle": "{date} 課堂", "new.untitled": "未命名課堂",
    "tag.title": "變更課程標籤", "tag.remove": "移除標籤", "tag.pickOne": "請選擇或建立一個標籤", "tag.newPh": "新標籤名稱", "tag.add": "＋ 新標籤",
    "set.title": "設定", "set.provider": "中文翻譯服務", "set.localFree": "本地模型（免費）", "set.model": "模型",
    "set.oaPh": "sk-…（留空 = 不變更）", "set.anPh": "sk-ant-…（留空 = 不變更）",
    "set.autoRefine": "下課後自動精修（較準，但 100 分鐘的課約需 2–3 分鐘）",
    "set.lang": "語言", "set.langEn": "只聽英文（預設，最穩）", "set.langAuto": "自動多語言（講中文直接顯示，其他語言翻成中文）",
    "set.noiseP": "瀏覽器降噪（教室很吵時再開；預設關閉，Whisper 對原始聲音辨識較準）", "set.noiseW": "瀏覽器降噪（教室很吵時再開；預設關閉）",
    "set.liveZhP": "講話時即時顯示中文（暫定譯文，句子結束後定稿）",
    "set.liveZhW": "講話時即時顯示中文（暫定譯文，句子結束後定稿；翻譯費用約多 1～2 倍，仍很便宜）",
    "set.keyHintP": "key 只存在本機 ~/.config/lecture-transcriber/config.json（許可權 600），網頁不會再顯示。",
    "set.defaultCheap": "（預設，快又便宜）", "set.defaultTag": "（預設）", "set.notDownloaded": "（未下載）", "set.custom": "（自訂）",
    "set.importKey": "從 FastTranslate 匯入 key", "set.importOk": "已匯入（sk-…{tail}）", "set.importNone": "找不到：請先在 FastTranslate 擴充套件設定 OpenAI key", "set.keyFromEnv": "（使用環境變數 OPENAI_API_KEY）",
    "set.keySet": "（已設定）", "set.keyUnset": "（未設定）", "set.notSet": "（未設定）",
    "set.customProv": "自訂（OpenAI 相容）", "set.customUrl": "服務網址（OpenAI 相容 base URL）", "set.customModel": "模型名稱", "set.customKey": "API key（選填）", "set.customKeyPh": "選填（留空 = 不變更）",
    "set.testConn": "測試連線", "set.testOk": "連線成功，{n} 個模型", "set.testFail": "連線失敗：", "live.customOpt": "自訂：{model}",
    "exp.title": "匯出逐字稿", "exp.content": "內容", "exp.en": "只有英文", "exp.zh": "只有中文", "exp.both": "中英對照",
    "exp.format": "格式", "exp.txt": "TXT 純文字", "exp.srt": "SRT 字幕", "exp.vtt": "VTT 字幕",
    "exp.pdfP": "PDF（開啟列印頁 → 另存為 PDF）", "exp.pdfW": "PDF（開啟列印頁 → 儲存為 PDF）",
    "exp.options": "選項", "exp.ts": "包含時間戳", "exp.starred": "只匯出 ⭐ 重點句",
    "exp.willTranslate": "沒有中文的句子會先翻譯（最多約 1 分鐘），翻不了的會標示「（未翻譯）」。",
    "exp.missingZh": "有 {n} 句還沒有中文，已標示「（未翻譯）」。可先在頁面上按「補翻譯」。",
    "view.smaller": "字變小", "view.bigger": "字變大", "view.zhOn": "中文：開", "view.zhOff": "中文：關",
    "live.docTitle": "錄音中 · 課堂逐字稿", "live.backTip": "回首頁（錄音會繼續 90 秒）",
    "live.star": "標記重點", "live.starTip": "把最新一句標為重點（快捷鍵 S）", "live.provTip": "中文翻譯引擎（立即生效）",
    "live.stop": "結束", "live.jump": "回到最新", "live.ready": "準備開始", "live.readyText": "點一下按鈕開始錄音與即時轉寫",
    "live.micBuiltin": "麥克風：MacBook 內建麥克風", "live.go": "● 開始錄音", "live.goResume": "● 繼續錄音", "live.resume": "繼續錄音",
    "live.retry": "↻ 重試", "live.pressAgain": "請再按一次開始", "live.finishing": "收尾中…", "live.translating": "翻譯中…",
    "live.noKey": "中文翻譯未啟用：請到首頁「⚙ 設定」填入 API key（英文轉寫不受影響）",
    "live.localTag": "（本地）", "live.localStarting": "本地模型啟動中（首次約數秒）…",
    "live.reconnecting": "連線中斷，重新連線中…（音訊已暫存）", "live.engineLoading": "轉寫引擎載入中…（音訊會先排隊）",
    "mic.noBuiltin": "找不到 MacBook 內建麥克風（本程式只使用內建麥克風）", "mic.noBuiltinShort": "找不到 MacBook 內建麥克風",
    "mic.deniedMac": "麥克風許可權被拒絕：請點 Chrome 網址列左側的圖示 → 允許麥克風；併到 macOS「系統設定 → 隱私與安全性 → 麥克風」開啟 Google Chrome，然後重新整理本頁",
    "mic.deniedShort": "麥克風許可權被拒絕：請點 Chrome 網址列左側的圖示 → 允許麥克風",
    "mic.busyP": "麥克風被其他程式佔用（例如 Zoom/FaceTime），請關閉後再試",
    "mic.worklet": "音訊處理模組載入失敗，請重新整理頁面再試",
    "mic.interrupted": "麥克風中斷", "mic.reopening": "{why}，正在重新開啟內建麥克風…", "mic.reopened": "已重新開啟內建麥克風，錄音繼續",
    "mic.retrying": "{msg}（{name}），2 秒後重試…", "mic.silent": "這個麥克風沒有聲音（{label}）", "mic.reopen": "重新開啟內建麥克風",
    "mic.reopenWhy": "重新開啟", "mic.openingP": "正在開啟麥克風…（藍牙裝置切換時可能要幾秒）", "mic.opening": "正在開啟麥克風…",
    "mic.cannotUse": "無法使用麥克風：{msg}", "mic.cannotStart": "無法開始錄音：{msg}",
    "mic.systemDefault": "系統預設", "mic.numbered": "麥克風 {n}",
    "mic.deniedIOS": "麥克風權限被拒絕：請到「設定 → Safari → 麥克風」允許，或點網址列「大小」圖示 → 網站設定 → 麥克風，然後重新整理本頁",
    "mic.deniedW": "麥克風權限被拒絕：請點網址列左側的圖示允許麥克風，然後重新整理本頁",
    "mic.notFound": "找不到麥克風", "mic.selectedNotFound": "找不到選定的麥克風，請回首頁重新選擇",
    "mic.busyW": "麥克風被其他程式占用（例如通話、Zoom），請關閉後再試", "mic.needHttps": "需要 HTTPS 才能使用麥克風",
    "mic.noKeyW": "尚未設定 OpenAI API key", "mic.noKeyGoSettings": "尚未設定 OpenAI API key，請回首頁「⚙ 設定」",
    "mic.unsupported": "這個瀏覽器無法使用麥克風（需要 HTTPS 與較新的 Safari / Chrome）",
    "mic.systemInterrupted": "麥克風被系統中斷", "mic.needHttpsLocal": "需要 HTTPS（或 localhost）才能使用麥克風。",
    "mic.hintIOS": "麥克風：裝置預設麥克風", "mic.hintSelected": "麥克風：首頁選定的麥克風", "mic.hintDefault": "麥克風：系統預設",
    "rt.tokenFailed": "取得連線憑證失敗：{msg}", "rt.dropped": "轉寫連線中斷（{code}），重新連線中…逐字稿已保留", "rt.fatal": "轉寫無法連線：{msg}",
    "session.renameTip": "點一下改名", "session.newName": "新名稱", "session.stars": "只看重點", "session.starsTip": "只顯示標記重點的句子",
    "session.starToggle": "標記 / 取消重點", "session.noStars": "沒有標記重點的句子", "session.noLines": "沒有逐字稿內容",
    "session.refine": "精修（較準，約 2–3 分鐘）", "session.refineTip": "用較慢但較準的整段轉寫重新產生逐字稿（星號與可沿用的翻譯會保留）",
    "session.expTip": "匯出逐字稿（TXT / Markdown / 字幕 / PDF）", "session.copy": "複製路徑", "session.copyTip": "複製資料夾路徑，方便在 Claude Code 開啟",
    "session.copied": "已複製：{dir}", "session.notes": "AI 筆記", "session.notFound": "找不到這堂課", "session.noAudio": "（沒有音檔）",
    "session.refineConfirm": "用整段轉寫重新產生逐字稿？\n（約需數分鐘；星號會保留，內容有變的句子會重新翻譯）",
    "session.queued": "等待精修…", "session.refining": "精修中 {pct}%（完成後自動更新）", "session.refineFailed": "精修失敗：", "session.refined": "已精修",
    "session.translateReqFailed": "翻譯請求失敗：", "session.noKey": "中文翻譯未啟用：請到首頁「⚙ 設定」填入 API key",
    "session.translatingLeft": "翻譯中…（剩 {n} 句）",
    "notes.none": "還沒有筆記。", "notes.runInTerminal": "在終端機執行：",
    "notes.thenHtml": "然後輸入 <code>/lecture-notes</code>（預設處理最新一堂），就會在這堂課的資料夾產生 <code>notes.md</code>，重新整理本頁即可看到。",
    "notes.folder": "資料夾：{dir}",
    "web.foot": "資料只存在這台裝置的瀏覽器中。", "web.edition": "Web 版 · OpenAI",
    "web.noKeyBanner": "尚未設定 OpenAI API key。請按「⚙ 設定」貼上你自己的 key（只存在這台裝置）。",
    "web.noHttps": "這個網址不是 HTTPS，瀏覽器不允許使用麥克風。請用 https:// 開啟（或在本機用 localhost）。",
    "web.keyCurrent": "OpenAI API key（目前：", "web.keyCurrentEnd": "）",
    "web.keyHint": "key 只存在這台裝置瀏覽器的 localStorage，只會傳給 api.openai.com，不會傳到其他地方。建議在 OpenAI 後台為這個 App 建一把專用、設有用量上限的 key。",
    "web.forgetKey": "刪除 key", "web.testKey": "測試 key", "web.rename": "改名", "web.delete": "刪除", "web.deleteSession": "刪除這堂課",
    "web.hits": "逐字稿中的結果（{n}）", "web.confirmDelete": "刪除「{title}」？（逐字稿與錄音都會刪除，無法復原）",
    "web.setKeyFirst": "請先設定 OpenAI API key。", "web.saved": "已儲存。", "web.noKeyToTest": "沒有 key 可測試。", "web.testing": "測試中…",
    "web.keyOk": "key 可用（不會產生費用）。", "web.keyInvalid": "key 無效", "web.keyInvalidApi": "API key 無效",
    "web.keyNoModel": "這把 key 沒有權限使用翻譯模型", "web.confirmForget": "從這台裝置刪除 API key？",
    "web.iosWarnHtml": "📱 iPhone / iPad 注意：錄音時請<b>保持這個畫面開著</b>。鎖定螢幕、切換到其他 App 或切換 Safari 分頁都會讓錄音停止（回來後可點「繼續錄音」）。本頁會盡量讓螢幕保持常亮；建議接上電源。",
    "web.finishSave": "結束並儲存", "web.translateStopped": "翻譯停止：API key 無效或未設定（英文轉寫不受影響）",
    "web.oneFailed": "有一句翻譯失敗：{msg}（稍後可在檢視頁「補翻譯」）", "web.paused": "錄音已暫停",
    "web.pausedText": "{why}。已轉寫的內容都已保存，點「繼續錄音」接著錄。", "web.leftPage": "剛才離開了這個畫面，錄音被系統停止",
    "web.waitLast": "等最後幾句翻譯…", "web.fillTip": "把還沒有中文的句子翻譯完", "web.fillN": "補翻譯（{n}）",
    "web.part": "第 {k}/{n} 段", "web.partMissing": "找不到這一段錄音", "web.keyInvalidOrUnset": "API key 無效或未設定",
    "web.translateDone": "翻譯完成", "web.noAudio": "（沒有錄音檔）",
    "srv.refineBusy": "精修中，請稍後", "srv.retagBusy": "錄音或精修中，請稍後再變更課程", "srv.recordingNoRefine": "錄音中，無法精修",
    "srv.noAudio": "沒有音檔", "srv.sessionEnded": "這堂課已經結束", "srv.stopError": "結束時發生錯誤：{msg}",
    "srv.localMissing": "找不到本地模型 {local}，暫時改用 {model}",
  },
  en: {
    "app.name": "Lecture Transcriber",
    "btn.cancel": "Cancel", "btn.save": "Save", "btn.close": "Close", "btn.start": "Start", "btn.export": "Export",
    "nav.home": "Home", "nav.all": "All files", "nav.trash": "Trash", "nav.backHome": "Back to home",
    "engine.starting": "Starting transcription engine…", "engine.ready": "Transcription engine ready (local)", "engine.loading": "Loading transcription engine…",
    "engine.noKey": "no translation key set", "engine.offline": "Server not connected",
    "home.search": "Search titles, courses or transcripts", "home.searchIcon": "🔍 Search titles, courses or transcripts",
    "home.rec": "Live transcription", "home.settings": "⚙ Settings", "home.setTip": "Translation service and API keys",
    "home.tagFilter": "Filter by course tag", "home.table": "Lectures", "home.allChip": "All",
    "home.emptyP": "No files yet. Click “Live transcription” at the top right to record your first lecture.",
    "home.emptyW": "No files yet. Tap “Live transcription” to record your first lecture.", "home.noMatch": "No matching files",
    "home.restore": "Restore", "home.deleteForever": "Delete forever", "home.toTrash": "Move to trash",
    "home.confirmDeleteForever": "Permanently delete this lecture (including audio)? This cannot be undone.",
    "home.hits": "Transcript matches: {n}", "home.hitsMore": "Transcript matches: {n}+", "home.noHits": "No matching sentences",
    "col.name": "Name", "col.course": "Course", "col.duration": "Length", "col.date": "Date", "col.status": "Status",
    "status.recording": "Recording", "status.done": "Done", "status.interrupted": "Interrupted", "status.queued": "Queued", "status.refining": "Refining",
    "new.course": "Course tag", "new.courseOptional": "Course tag (optional)", "new.title": "Title",
    "new.titlePhP": "e.g. Week 12 Regression analysis", "new.titlePhW": "e.g. Week 3 – Thermodynamics",
    "new.mic": "Microphone", "new.micBuiltin": "Microphone: MacBook Pro microphone (built-in only)", "new.micLabel": "Microphone: {label}",
    "new.noMicPerm": "No microphone permission: allow the microphone from the left side of the address bar.",
    "new.showZh": "Show Chinese translation (Traditional, server-side AI)", "new.go": "Start recording",
    "new.micListHint": "If the list is empty or unnamed, record once so the browser gets permission.",
    "new.webHint": "Live English transcription + each sentence translated into Traditional Chinese. Audio and transcripts stay on this device only.",
    "new.defaultTitle": "{date} lecture", "new.untitled": "Untitled lecture",
    "tag.title": "Change course tag", "tag.remove": "Remove tag", "tag.pickOne": "Pick or create a tag", "tag.newPh": "New tag name", "tag.add": "＋ New tag",
    "set.title": "Settings", "set.provider": "Chinese translation service", "set.localFree": "Local model (free)", "set.model": "Model",
    "set.oaPh": "sk-… (leave blank to keep)", "set.anPh": "sk-ant-… (leave blank to keep)",
    "set.autoRefine": "Auto-refine after class (more accurate; a 100-minute lecture takes about 2–3 minutes)",
    "set.lang": "Speech language", "set.langEn": "English only (default, most stable)", "set.langAuto": "Auto multilingual (Chinese shown as is, other languages translated to Chinese)",
    "set.noiseP": "Browser noise suppression (only for noisy rooms; off by default — Whisper does better on raw audio)", "set.noiseW": "Browser noise suppression (only for noisy rooms; off by default)",
    "set.liveZhP": "Show Chinese while speaking (provisional, finalized when the sentence ends)",
    "set.liveZhW": "Show Chinese while speaking (provisional, finalized when the sentence ends; about 1–2× more translation cost, still cheap)",
    "set.keyHintP": "Keys are stored only on this machine in ~/.config/lecture-transcriber/config.json (mode 600) and never shown again in the page.",
    "set.defaultCheap": " (default, fast and cheap)", "set.defaultTag": " (default)", "set.notDownloaded": " (not downloaded)", "set.custom": " (custom)",
    "set.importKey": "Import key from FastTranslate", "set.importOk": "Imported (sk-…{tail})", "set.importNone": "Not found: set an OpenAI key in the FastTranslate extension first", "set.keyFromEnv": "(using the OPENAI_API_KEY environment variable)",
    "set.keySet": "(set)", "set.keyUnset": "(not set)", "set.notSet": "(not set)",
    "set.customProv": "Custom (OpenAI-compatible)", "set.customUrl": "Endpoint (OpenAI-compatible base URL)", "set.customModel": "Model name", "set.customKey": "API key (optional)", "set.customKeyPh": "Optional (leave blank to keep)",
    "set.testConn": "Test connection", "set.testOk": "Connected, {n} models", "set.testFail": "Connection failed: ", "live.customOpt": "Custom: {model}",
    "exp.title": "Export transcript", "exp.content": "Content", "exp.en": "English only", "exp.zh": "Chinese only", "exp.both": "English + Chinese",
    "exp.format": "Format", "exp.txt": "TXT plain text", "exp.srt": "SRT subtitles", "exp.vtt": "VTT subtitles",
    "exp.pdfP": "PDF (opens print page → Save as PDF)", "exp.pdfW": "PDF (opens print page → Save as PDF)",
    "exp.options": "Options", "exp.ts": "Include timestamps", "exp.starred": "Only ⭐ starred sentences",
    "exp.willTranslate": "Sentences without Chinese are translated first (up to about 1 minute); any that fail are marked “（未翻譯）”.",
    "exp.missingZh": "{n} sentences have no Chinese yet and are marked “（未翻譯）”. You can press “Translate missing” on the page first.",
    "view.smaller": "Smaller text", "view.bigger": "Larger text", "view.zhOn": "Chinese: on", "view.zhOff": "Chinese: off",
    "live.docTitle": "Recording · Lecture Transcriber", "live.backTip": "Back to home (recording continues for 90 seconds)",
    "live.star": "Star", "live.starTip": "Star the latest sentence (shortcut S)", "live.provTip": "Chinese translation engine (takes effect immediately)",
    "live.stop": "Stop", "live.jump": "Jump to latest", "live.ready": "Ready", "live.readyText": "Press the button to start recording and live transcription",
    "live.micBuiltin": "Microphone: MacBook built-in microphone", "live.go": "● Start recording", "live.goResume": "● Resume recording", "live.resume": "Resume recording",
    "live.retry": "↻ Retry", "live.pressAgain": "Please press start again", "live.finishing": "Finishing…", "live.translating": "Translating…",
    "live.noKey": "Chinese translation is off: add an API key in “⚙ Settings” on the home page (English transcription is unaffected)",
    "live.localTag": " (local)", "live.localStarting": "Starting local model (a few seconds the first time)…",
    "live.reconnecting": "Connection lost, reconnecting… (audio is buffered)", "live.engineLoading": "Transcription engine loading… (audio is queued)",
    "mic.noBuiltin": "MacBook built-in microphone not found (this app only uses the built-in microphone)", "mic.noBuiltinShort": "MacBook built-in microphone not found",
    "mic.deniedMac": "Microphone permission denied: click the icon at the left of Chrome's address bar → allow the microphone, and enable Google Chrome in macOS “System Settings → Privacy & Security → Microphone”, then reload this page",
    "mic.deniedShort": "Microphone permission denied: click the icon at the left of Chrome's address bar → allow the microphone",
    "mic.busyP": "The microphone is in use by another app (e.g. Zoom/FaceTime); close it and try again",
    "mic.worklet": "Failed to load the audio processing module; reload the page and try again",
    "mic.interrupted": "Microphone interrupted", "mic.reopening": "{why}, reopening the built-in microphone…", "mic.reopened": "Built-in microphone reopened, recording continues",
    "mic.retrying": "{msg} ({name}), retrying in 2 seconds…", "mic.silent": "This microphone is silent ({label})", "mic.reopen": "Reopen built-in microphone",
    "mic.reopenWhy": "Reopening", "mic.openingP": "Opening the microphone… (switching Bluetooth devices can take a few seconds)", "mic.opening": "Opening the microphone…",
    "mic.cannotUse": "Cannot use the microphone: {msg}", "mic.cannotStart": "Cannot start recording: {msg}",
    "mic.systemDefault": "System default", "mic.numbered": "Microphone {n}",
    "mic.deniedIOS": "Microphone permission denied: allow it in “Settings → Safari → Microphone”, or tap the “aA” icon in the address bar → Website Settings → Microphone, then reload this page",
    "mic.deniedW": "Microphone permission denied: click the icon at the left of the address bar to allow the microphone, then reload this page",
    "mic.notFound": "No microphone found", "mic.selectedNotFound": "The selected microphone was not found; choose again on the home page",
    "mic.busyW": "The microphone is in use by another app (e.g. a call or Zoom); close it and try again", "mic.needHttps": "HTTPS is required to use the microphone",
    "mic.noKeyW": "OpenAI API key not set", "mic.noKeyGoSettings": "OpenAI API key not set; go to “⚙ Settings” on the home page",
    "mic.unsupported": "This browser cannot use the microphone (requires HTTPS and a recent Safari / Chrome)",
    "mic.systemInterrupted": "The system interrupted the microphone", "mic.needHttpsLocal": "HTTPS (or localhost) is required to use the microphone.",
    "mic.hintIOS": "Microphone: device default", "mic.hintSelected": "Microphone: the one selected on the home page", "mic.hintDefault": "Microphone: system default",
    "rt.tokenFailed": "Failed to get connection credentials: {msg}", "rt.dropped": "Transcription connection lost ({code}), reconnecting… transcript is kept", "rt.fatal": "Transcription cannot connect: {msg}",
    "session.renameTip": "Click to rename", "session.newName": "New name", "session.stars": "Starred only", "session.starsTip": "Show only starred sentences",
    "session.starToggle": "Star / unstar", "session.noStars": "No starred sentences", "session.noLines": "No transcript",
    "session.refine": "Refine (more accurate, about 2–3 min)", "session.refineTip": "Regenerate the transcript with slower but more accurate full-audio transcription (stars and reusable translations are kept)",
    "session.expTip": "Export transcript (TXT / Markdown / subtitles / PDF)", "session.copy": "Copy path", "session.copyTip": "Copy the folder path to open it in Claude Code",
    "session.copied": "Copied: {dir}", "session.notes": "AI notes", "session.notFound": "Lecture not found", "session.noAudio": "(no audio file)",
    "session.refineConfirm": "Regenerate the transcript from the full audio?\n(Takes a few minutes; stars are kept and changed sentences are re-translated)",
    "session.queued": "Waiting to refine…", "session.refining": "Refining {pct}% (updates automatically when done)", "session.refineFailed": "Refine failed: ", "session.refined": "Refined",
    "session.translateReqFailed": "Translation request failed: ", "session.noKey": "Chinese translation is off: add an API key in “⚙ Settings” on the home page",
    "session.translatingLeft": "Translating… ({n} left)",
    "notes.none": "No notes yet.", "notes.runInTerminal": "Run in a terminal:",
    "notes.thenHtml": "Then type <code>/lecture-notes</code> (the latest lecture by default). It writes <code>notes.md</code> into this lecture's folder; reload this page to see it.",
    "notes.folder": "Folder: {dir}",
    "web.foot": "Data is stored only in this device's browser.", "web.edition": "Web edition · OpenAI",
    "web.noKeyBanner": "No OpenAI API key yet. Press “⚙ Settings” and paste your own key (stored only on this device).",
    "web.noHttps": "This page is not served over HTTPS, so the browser blocks the microphone. Open it via https:// (or localhost).",
    "web.keyCurrent": "OpenAI API key (current: ", "web.keyCurrentEnd": ")",
    "web.keyHint": "The key is stored only in this browser's localStorage and is sent only to api.openai.com. Consider creating a dedicated key with a usage limit for this app.",
    "web.forgetKey": "Delete key", "web.testKey": "Test key", "web.rename": "Rename", "web.delete": "Delete", "web.deleteSession": "Delete this lecture",
    "web.hits": "Transcript matches ({n})", "web.confirmDelete": "Delete “{title}”? (Transcript and audio are deleted; this cannot be undone)",
    "web.setKeyFirst": "Set your OpenAI API key first.", "web.saved": "Saved.", "web.noKeyToTest": "No key to test.", "web.testing": "Testing…",
    "web.keyOk": "Key works (no charge for this test).", "web.keyInvalid": "Invalid key", "web.keyInvalidApi": "invalid API key",
    "web.keyNoModel": "This key has no access to the translation model", "web.confirmForget": "Delete the API key from this device?",
    "web.iosWarnHtml": "📱 iPhone / iPad: <b>keep this screen open</b> while recording. Locking the screen, switching apps or switching Safari tabs stops the recording (come back and press “Resume recording”). This page tries to keep the screen on; plugging in power is recommended.",
    "web.finishSave": "Finish and save", "web.translateStopped": "Translation stopped: API key invalid or not set (English transcription is unaffected)",
    "web.oneFailed": "A sentence failed to translate: {msg} (use “Translate missing” on the lecture page later)", "web.paused": "Recording paused",
    "web.pausedText": "{why}. Everything transcribed so far is saved; press “Resume recording” to continue.", "web.leftPage": "You left this screen and the system stopped the recording",
    "web.waitLast": "Waiting for the last translations…", "web.fillTip": "Translate the sentences that have no Chinese yet", "web.fillN": "Translate missing ({n})",
    "web.part": "Part {k}/{n}", "web.partMissing": "This part of the recording was not found", "web.keyInvalidOrUnset": "API key invalid or not set",
    "web.translateDone": "Translation complete", "web.noAudio": "(no recording)",
    "srv.refineBusy": "Refining, please wait", "srv.retagBusy": "Recording or refining; change the course later", "srv.recordingNoRefine": "Cannot refine while recording",
    "srv.noAudio": "No audio file", "srv.sessionEnded": "This lecture has already ended", "srv.stopError": "Error while stopping: {msg}",
    "srv.localMissing": "Local model {local} not found; using {model} for now",
  },
};

const store = typeof localStorage !== "undefined" ? localStorage : null;
let lang = LANGS.includes(store?.uiLang) ? store.uiLang : "zh-Hant";

export const getLang = () => lang;
export const locale = () => LOCALE[lang];
/** 換語言並記在 localStorage（個人版另外存到設定檔 uiLang） */
export function setLang(l) {
  lang = LANGS.includes(l) ? l : "zh-Hant";
  if (store) store.uiLang = lang;
  if (typeof document !== "undefined") document.documentElement.lang = lang;
}

/** t("key", { n: 3 }) → 目前語言的字串，{n} 換成參數；找不到時退回繁中，再退回 key 本身 */
export function t(key, params) {
  let s = STRINGS[lang][key] ?? STRINGS["zh-Hant"][key] ?? key;
  if (params) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
  return s;
}

/** 套用 HTML 裡的 data-i18n* 屬性，並設定 <html lang> */
export function applyI18n(root = document) {
  document.documentElement.lang = lang;
  for (const el of root.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll("[data-i18n-html]")) el.innerHTML = t(el.dataset.i18nHtml);
  for (const el of root.querySelectorAll("[data-i18n-title]")) el.title = t(el.dataset.i18nTitle);
  for (const el of root.querySelectorAll("[data-i18n-placeholder]")) el.placeholder = t(el.dataset.i18nPlaceholder);
  for (const el of root.querySelectorAll("[data-i18n-aria]")) el.setAttribute("aria-label", t(el.dataset.i18nAria));
}

// 日期與數字依介面語言格式化（中文：2026/12/29 14:05）
const dateFmt = {};
export function fmtDate(iso) {
  const f = (dateFmt[lang] ||= new Intl.DateTimeFormat(locale(), { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
  return f.format(new Date(iso)).replace(/\s/g, " "); // 細空白、不換行空白 → 一般空白（與舊格式一致）
}
export const fmtNum = (n) => new Intl.NumberFormat(locale()).format(n);

// 伺服器回傳的錯誤訊息（繁中）→ 目前介面語言；不認得的原樣顯示
const SERVER = [
  [/^精修中，請稍後$/, "srv.refineBusy"], [/^錄音或精修中，請稍後再變更課程$/, "srv.retagBusy"], [/^錄音中，無法精修$/, "srv.recordingNoRefine"],
  [/^沒有音檔$/, "srv.noAudio"], [/^這堂課已經結束$/, "srv.sessionEnded"], [/^結束時發生錯誤：(?<msg>.*)$/s, "srv.stopError"],
  [/^找不到本地模型 (?<local>.+)，暫時改用 (?<model>.+)$/, "srv.localMissing"],
];
export function serverMsg(msg) {
  const s = String(msg ?? "");
  for (const [re, key] of SERVER) { const m = s.match(re); if (m) return t(key, m.groups); }
  return s;
}
