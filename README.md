# CharaCast Desktop

把 [CharaCast](https://characast.co) 連到你本機的 OBS Studio / VTube Studio / 麥克風 / TTS 的橋接程式。雲端 bot 沒辦法直接碰你電腦上的軟體,由這支桌面程式代勞。

## 下載安裝

到 [Releases](https://github.com/2yurain/characast-desktop/releases/latest) 下載最新版安裝檔，裝好後會自動更新。

> 0.1.85 為未簽章的測試版。若 Windows 無法確認發行者，請先停止安裝。需要受信任版本的使用者可先使用網頁後台。

## Windows 發布

本機開發使用 `npm run build:win`，不會上傳。正式版先調整版本號並推送程式碼，設定 `CC_WINDOWS_PUBLISHER` 為憑證的發行者名稱，再選擇一種簽章來源。

- Windows 憑證存放區使用 `CC_WINDOWS_CERTIFICATE_SUBJECT`。
- 檔案憑證使用 electron-builder 的 `WIN_CSC_LINK` 與 `WIN_CSC_KEY_PASSWORD`，由建置環境提供。
- Microsoft Artifact Signing 使用 `CC_SIGN_ENDPOINT`、`CC_SIGN_ACCOUNT`、`CC_SIGN_PROFILE` 及已授權的 Azure 身分。

執行 `npm run build:win:signed` 可在本機驗證正式版。使用 `npm run publish:win` 會重新建置並驗證主程式、安裝檔、時間戳、更新資訊及發行者後，才透過已登入的 GitHub CLI 建立版本。缺少簽章時不發布。請勿將憑證和密碼寫入儲存庫。

## 第一次設定

1. 上 [characast.co/app.html](https://characast.co/app.html) 登入
2. 找「Desktop Client」面板 → 點「產生配對碼」(6 位大字)
3. 回桌面程式輸入配對碼

### OBS

OBS → 工具 → WebSocket Server Settings → 勾 Enable WebSocket Server，把密碼填進桌面程式。預設 port 4455。

## 唱歌整合 · 0.1.75

「唱歌」分頁整合點唱清單、正在唱、共鳴及既有歌唱陪練。

1. 完成配對並連接 OBS；共鳴、點唱與歌名畫面需 Pro 以上方案。
2. 若要同步播放器，在「正在唱」勾選偵測（Windows PotPlayer／VLC）。只讀視窗標題，不傳伴奏或聲音；預設關閉，建議檔名為 `歌名 - 原唱.mp3`。
3. 雲端後台 → OBS 畫面 →「正在唱」複製網址，新增 OBS 瀏覽器來源（1920 × 1080）。新建立的「唱歌」場景會自帶歌名，既有同名場景不自動更動。
4. 後台手動指定優先於播放器，再來是點唱清單。按「回到自動」取消手動覆蓋；關掉偵測會清除播放器歌名，最後一台桌面斷線也會回到點唱清單。

暫停播放不會清除歌名；視窗標題無法確認是否正在發聲。多個播放器同時開啟時按程序名稱與 ID 選第一個，建議只開一個或在後台手動指定。中文標題使用 UTF-8 讀取。

共鳴僅傳音高／能量／明亮度數值；歌唱陪練仍是使用者按下送出才上傳錄音的獨立功能。

## License

UNLICENSED — 內部產品,不對外散布原始碼。
