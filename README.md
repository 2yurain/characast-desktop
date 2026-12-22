# CharaCast Desktop

把 [CharaCast](https://characast.co) 連到你本機的 OBS Studio / VTube Studio / 麥克風 / TTS 的橋接程式。雲端 bot 沒辦法直接碰你電腦上的軟體,由這支桌面程式代勞。

## 下載安裝

可從主播後台的「下載與配對」查看 Windows 版本，或到 [Releases](https://github.com/2yurain/characast-desktop/releases/latest) 查看發行紀錄。

> 0.1.85 為未簽章的測試版。若 Windows 無法確認發行者，請先停止安裝。需要受信任版本的使用者可先使用網頁後台。

## Windows 發布

本機開發使用 `npm run build:win`，不會上傳。正式版先調整版本號並推送程式碼，設定 `CC_WINDOWS_PUBLISHER` 為憑證的發行者名稱，再選擇一種簽章來源。

- Windows 憑證存放區使用 `CC_WINDOWS_CERTIFICATE_SUBJECT`。
- 檔案憑證使用 electron-builder 的 `WIN_CSC_LINK` 與 `WIN_CSC_KEY_PASSWORD`，由建置環境提供。
- Microsoft Artifact Signing 使用 `CC_SIGN_ENDPOINT`、`CC_SIGN_ACCOUNT`、`CC_SIGN_PROFILE` 及已授權的 Azure 身分。

執行 `npm run build:win:signed` 可在本機驗證正式版。使用 `npm run publish:win` 會重新建置並驗證主程式、安裝檔、時間戳、更新資訊及發行者後，才透過已登入的 GitHub CLI 建立版本。缺少簽章時不發布。請勿將憑證和密碼寫入儲存庫。

## 第一次設定

1. 從第一次啟用完成頁按「設定桌面版與 OBS」，或直接進入[主播後台的桌面版設定](https://characast.co/app.html#desktop)。聊天室可以單獨使用。
2. 開啟桌面程式後，在網頁按「產生配對碼」。六位英數碼 15 分鐘內有效，只能用一次，請勿放到直播畫面。
3. 複製到桌面程式按「配對」。已配對的電腦重開程式即可連線，換電腦再重新配對。

### OBS

1. 打開 OBS「工具 → WebSocket 伺服器設定」，勾選「啟用 WebSocket 伺服器」並按「套用」。按「顯示連線資訊」複製密碼。
2. 在桌面版「設定」貼上密碼，按「儲存並連線」。同一台電腦通常沿用 localhost 和 4455。
3. 連線後會載入網頁布局。可勾選唱歌、遊戲、聊天，也能選自訂布局、改場景名稱或換背景。確認列出的新增和更新範圍，在停止直播及錄影後按「同步網頁布局」。
4. 到 OBS 選取場景查看。遊戲擷取或視窗擷取要由主播自行指定，放在「CharaCast 編排」下方與「CharaCast 背景」上方。若網頁剛儲存新的布局，按「重新讀取」更新清單。

## 唱歌整合 · 0.1.75

「唱歌」分頁整合點唱清單、正在唱、共鳴及既有歌唱陪練。

1. 完成配對並連接 OBS；共鳴、點唱與歌名畫面需 Pro 以上方案。
2. 若要同步播放器，在「正在唱」勾選偵測（Windows PotPlayer／VLC）。只讀視窗標題，不傳伴奏或聲音；預設關閉，建議檔名為 `歌名 - 原唱.mp3`。
3. 使用網頁布局時，在編輯器加入「正在唱」。單獨使用時，可從後台「畫面」複製「正在唱」的網址，新增 OBS 瀏覽器來源（1920 × 1080）。
4. 後台手動指定優先於播放器，再來是點唱清單。按「回到自動」取消手動覆蓋；關掉偵測會清除播放器歌名，最後一台桌面斷線也會回到點唱清單。

暫停播放不會清除歌名；視窗標題無法確認是否正在發聲。多個播放器同時開啟時按程序名稱與 ID 選第一個，建議只開一個或在後台手動指定。中文標題使用 UTF-8 讀取。

共鳴僅傳音高／能量／明亮度數值；歌唱陪練仍是使用者按下送出才上傳錄音的獨立功能。

## License

UNLICENSED — 內部產品,不對外散布原始碼。
