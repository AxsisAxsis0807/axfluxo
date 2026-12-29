# PR #48 / #60 iPhone preview

The **iPhone preview** workflow builds the exact allowlisted PR head and stores
`axfluxo-pr48-iphone-preview` or `axfluxo-pr60-iphone-preview` as an artifact for seven days. It uses a read-only
checkout and has no deployment job or hosting credentials. The production
Pages workflow continues to deploy only from main.

## HTTPS hosting

Download and extract the artifact from the PR's Actions run. In a free
Cloudflare account, create a **new** Pages project using Direct Upload and
upload the extracted files at the root. Use that project's HTTPS URL shown
by Cloudflare. The root links to the All Versions editor. Deleting the
preview project stops hosting and does not touch the production Pages site.

An existing Pages project can only serve its current production artifact.
Deploying to a dedicated Pages repository requires separate repository and
Pages settings. A Quick Tunnel is suitable for a temporary test when the
host can connect to Cloudflare and stay running. In the Codex environment
the tunnel endpoint was blocked, so upload of the isolated artifact is the
available hosting path.

The preview URL is public to anyone who has it. The built-in passcode is a
local lock, not hosting access control. Do not reuse a real password.
The build omits production API and Supabase configuration and uses only the
device-local All Versions editor. Media and output stay in Safari.
The artifact contains same-origin CSP and noindex headers for Pages.
Do not place private files or API credentials in the hosting project.

## Device test

1. Open the preview in Safari and set a temporary local passcode.
2. Select a short MP3 or WAV and a cover. Add a version marker and enter two
   names. Update the composition preview and seek across the marker.
3. Start local export and keep Safari in the foreground. Open export details,
   save the MP4, and open it in Files. Check the duration, sound, title fade
   and timer reset. Repeat with the longer reference test, then reopen the
   project to verify restoration.
4. If an export fails, copy **書き出し診断**. It shows browser family, API
   availability, selected encoder and a sanitized failure category. Do not
   share the selected files or passcode in a public issue.

## Linux WebKit boundary

Linux WebKit can report MP3 padding in media duration. The subsequent
EOF-preflight fix is documented in [local-audio-eof.md](local-audio-eof.md).
The current tests keep the original imported end rather than manually
shortening it. A bounded natural-EOF discrepancy is reported, while a
missing interior section or larger discrepancy still stops the export.
Physical iPhone testing remains required.

## PR #60 実機確認（iPhone 16e・iOS 27.2.1・Safari）

Actions の **iPhone preview** から対象 PR の最新コミットに対応する
`axfluxo-pr60-iphone-preview` を取得します。解凍後の `build-info.json` の
コミット SHA を PR の HEAD と照合してください。上記の Direct Upload で
別のプレビュープロジェクトへ配置し、その HTTPS URL を Safari で開きます。
本番の Pages や Supabase の設定操作は不要です。

1. **基本** — 一時パスコードで解除し、短い素材とジャケットを選びます。
   「書き出し診断」を開き、セキュアコンテキスト、1080p60の AVC/AAC と
   VP9/Opus の照会結果、OPFS ルート、書き込み API、Web Locks を確認します。
2. **短尺** — 横型の1080p60を書き出し、キューの「保存」から Files へ保存します。
   保存したファイルを最後まで再生し、音声冒頭、終端、タイマーと同期を確認します。
   Files の共有メニューから「ビデオを保存」を選び、写真アプリでも再生します。
   AVC/AAC と VP9/Opus の保存結果は個別に記録してください。
3. **連結・形式** — 音が異なる2曲以上を曲間0秒で連結し、切り替え時の欠損と
   タイマーを確認します。縦型ショートと個別横型でも保存・再生を確認します。
4. **長尺** — 短尺が通った後に1分、3分、5分の順で検証します。
   各回のコーデック、出力サイズ、OPFS／RAM、所要時間を記録します。
5. **予約と復元** — 複数予約して1件をキャンセルし、再予約します。保存待ちの
   ファイルを残してページを再読み込みし、復元されることを確認します。
   実行中の画面ロックから戻っても、失敗した出力が完成扱いにならないことを
   確認します。最後に Files のファイルを確認したものだけ、キューで
   「保存できました」を押します。

失敗時は「書き出し診断」の「診断をコピー」を使い、プレビュー SHA、
操作と失敗段階を添えて報告してください。パスコードや素材は報告に不要です。
