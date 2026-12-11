# AXFLUXO 開発進捗 / PROGRESS

このファイルは開発の引き継ぎ・修正履歴・検証結果を記録する。作業完了時に追記し、未確認事項を合格扱いしない。

## 2026-12-11 — ALL VERSIONS 集中修正の開始

- 基準: PR #59 を main に統合済み（merge commit `712931b2d6f1f7e955680d758addc566a3827ad4`、PR head `50290ec16b0aa2b9acca05d9b2a42540de6a4a95`）。
- 今回のマージは Freebuff 上の Codex による二重修正のための統合であり、正式完成・公開承認ではない。
- 対象: ALL VERSIONS（既存長尺・縦型ショート・バージョン別横型動画・一括予約）。高頻度投稿に必要な端末内書き出しを優先する。
- FNF SHOWCASE 固有の修正・機能追加は別途扱う。既存機能・保存データの維持、共通処理への非干渉は確認する。
- クラウド書き出しの完成は今回の端末版実用化の前提としない。既存のクラウド関連コード・仕様は維持する。
- 判定: **No-Go（正式完成・公開未承認）**。

### 既知の問題・未確認事項

- [ ] WebKit のトリミング・再生位置補正異常（1 秒を期待した試験で 5.141419697 秒）。別途報告された補正修正の反映状況を確認し、再現・修正・反復検証する。
- [ ] ALL VERSIONS の再生停止、生成予約、保存・復元、再試行、キャンセル等の回帰を調査・修正する。共通の保存処理も確認する。
- [ ] Supabase の DNS 解決失敗（ENOTFOUND）を切り分ける。正規の設定・権限・接続を確認し、認証や公開前検証を無効化しない。
- [ ] 長尺・縦型・個別横型の書き出し品質、映像欠損、音声同期、終端、フレーム数、メモリ使用、Safari の安定性を検証する。
- [ ] WebKit でスキップされたキュー関連試験の理由と代替検証を確認する。
- [ ] 参考動画とのスペクトラム・グローの定量比較（参照素材不足時は未検証と記録）。
- [ ] iPhone 実機で書き出し、コーデック互換性、写真アプリへの保存、長尺動作を確認する。
- [ ] Codex による第1修正と第2修正（全体再調査・回帰修正）を完了する。
- [ ] ChatGPT による仕様照合・独立10周監査と最終完成判定。

### 基準CIの証拠（PR #59 の HEAD、2026-12-07）

- [CI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/47933044451): ブラウザ試験 135 合格、1 失敗、2 スキップ。失敗は WebKit のトリミング。
- [Audio EOF audit](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/47933044339): WebKit lease/reload 反復試験 9 合格、1 失敗（FNF の譜面名復元）。FNF 固有の修正は別途扱い、共通処理との関連は調査する。
- [Pages](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/47933044537): Supabase 接続検証失敗、デプロイ未実施。
- マージ後の CI・公開結果はこの記録作成時点では未確認。上記を最新 main の合格証拠として扱わない。

## 2026-12-11 — ALL VERSIONS 集中修正・第1回（Buffy / Freebuff）

- 基礎: `086ca81`（PR #59 統合後）。対象は ALL VERSIONS とその共通処理。FNF SHOWCASE 固有の変更はしていない。
- 判定: **一部 PASS / 公開は No-Go**（iPhone実機とWebKit実エンコードは未合格）。

### 発見した問題と原因

1. **WebKit のトリミング・再生位置異常（1 秒のはずが 5.141419697 秒）は、修正が main に戻っていない回帰だった。**
   - 12/8–12/9 の一連の修正（`6d9fdf5`, `b5bb5e2`, `51f7719`, `e8cbf9e`, `c38fb3b`）と試験同期（`4e130f6`）は `ci/pr59-stress-check` / `feat/pr59-timeline-webkit-sync` にだけ残り、`HEAD` の `src/services/video/trim-playback.ts` は修正前の単純版だった（`git merge-base --is-ancestor` で未到達を確認）。
   - 原因は二つ。(a) WebKit が実行中シークを捨て、古い位置を `seeked` で返すと、クランプ後の位置が失われる。(b) 試験が再生中・シーク中の `currentTime` を読み、移動中の値を観測していた。
   - 対応: 上記ブランチの最終 `trim-playback.ts`、10 件の回帰試験、`timeline-queue.spec.ts` の `settlePaused` 同期を復元。
2. **Supabase 接続失敗の原因は、設定先ホストの名前解決不能（ENOTFOUND）だった。**
   - `nbyigfqkweodzlhwdryz.supabase.co` は VM から `getaddrinfo ENOTFOUND`。DNS にレコードがないため、project の停止・削除・改名のいずれか。コードの不具合ではなく、認証検証は正しく fail-closed していた（検証は無効化していない）。
   - `scripts/check-auth.mjs` に DNS 失敗・タイムアウトの明示メッセージを追加し、リポジトリ変数の設定先を示すようにした。実際の URL／key の更新は運用者の作業。
3. **単体試験の一部失敗は、検証環境の ffmpeg が `drawtext` を持たないビルドだったため。** 完全な GPL ビルドでは ALL VERSIONS のサーバー描画試験 2 件が成功し、全 57 ファイル・470 試験が成功した。コードの欠陥ではない。
4. WebKit の日本語だけの段落が高さ 0 になる事象は、検証環境の fontconfig に CJK フォントが無かったため。`fonts-noto-cjk` 追加後に解消し、アプリの欠陥ではないと確認した。

### 修正内容・変更ファイル

- `src/services/video/trim-playback.ts`: WebKit のドロップシーク補正（最大 8 回・2 秒、`seeking` 中の完了判定を待つ）を復元。
- `tests/video/timeline/trim-playback.test.ts`: 上記の回帰試験 10 件を復元。
- `server/tests/browser/timeline-queue.spec.ts`: 再生停止・シーク完了を待つ試験同期を復元。
- `scripts/check-auth.mjs`: DNS/タイムアウトの診断メッセージ。検証条件は変更しない。
- `src/features/all-versions/AllVersionsEditor.tsx`: `PROJECT_NOT_FOUND` / `PROJECT_INVALID` / `SYNC_OFFLINE` / `LOCAL_QUOTA` / `PREVIEW_FAILED` / `PROXY_NOT_READY` の利用者向けメッセージを追加（表示のみ）。

### 検証結果（実行したもの）

- `npx tsc --noEmit`: 成功。対象ファイルの `eslint`: 成功。
- `npm test`（完全な ffmpeg 7 系 GPL）: **57 ファイル / 470 試験 成功**。
- `server/tests/render/all-versions-reference.test.ts`: 2 件成功（セグメント境界をまたぐタイトル・mm:ss・音声、カバーの中央 sharp／背景 blur）。
- Chromium（Chrome for Testing 156、H.264 動作確認済み）:
  - `timeline-queue.spec.ts`: 4 件成功（PC/モバイルのトリム、シーク、停止、3 件連続予約、キャンセル／再試行）。
  - `recovery.spec.ts` + `cloud-local-recovery.spec.ts`: 16 件成功（保存・復元・予約・再読み込み・リース）。
  - `all-versions.spec.ts` / `all-versions-local-layout.spec.ts` / `trim-handles.spec.ts` / `preview.spec.ts` / `local-timed-encode.spec.ts`: 20 件成功。`local-timed-encode` は音声・映像の尺、フレームの欠落・重複、音声の非連続を検証して成功。
  - `trim-handles.spec.ts` のうち、タップで「縮小」が反応しない 2 件は FNF 固有で Chrome 156 の `tap()` 挙動。ALL VERSIONS の変更前から同じで、今回の対象外。
- WebKit 27.2（Playwright、ソフトウェア描画、CJK フォント追加後）:
  - `all-versions.spec.ts` + `all-versions-local-layout.spec.ts` + `timeline-queue.spec.ts`: **8 件成功 / 2 件スキップ**（スキップはこの WebKit に MediaRecorder の MP4/WebM 出力が無いため）。トリムの PC/モバイル 2 件を含む。
  - `recovery.spec.ts`: **16 件成功**（再読み込み・保存・復元・予約・リース・再試行）。
  - `cloud-local-recovery.spec.ts` + `preview.spec.ts`: 6 件成功。
  - `local-timed-encode.spec.ts`: 90 秒でタイムアウト（ソフトウェア WebKit のエンコードが遅いため）。**未合格**。実機 Safari の代替証拠にはしない。
- 参考: 修正前の `trim-playback.ts` と試験を WebKit 27.2 で実行したが、この環境では 5.141419697 を再現できなかった。旧 CI の WebKit 版に依存する可能性があるため、修正は回帰試験（ドロップシーク、古い `seeked`、連続 `seeking`）で担保した。

### 残存問題・未検証

- [ ] iPhone 実機 Safari の書き出し、写真アプリ保存、長時間・低メモリ・画面ロックは未検証。
- [ ] 実機 WebKit のエンコーダーでの音声同期・映像欠損は未検証（ローカル WebKit はタイムアウト）。
- [ ] Supabase は現行ホストが解決不能。有効な project の URL と publishable key をリポジトリ変数へ設定し、`check-auth` と Pages verify を再実行する必要がある。
- [ ] 20 回反復のストレス試験、参照動画とのスペクトラム／グロー定量比較は今回未実施。
- [ ] 変更は未コミット・未公開。

## 2026-12-11 — ALL VERSIONS 集中修正・第2回（全体整合性の再確認）

- 基礎: 第1回の変更を含む作業ツリー（`086ca81` + 第1回修正）。対象は ALL VERSIONS と共通処理。FNF SHOWCASE 固有の機能追加・不具合修正はしていない。
- 判定: **PASS（この環境で実行できた範囲）**。実機 iPhone と WebKit の実メディア再生・書き出しは未検証。

### 再確認した範囲

再生・トリミング、version境界とmarker、全長preview、生成予約、保存・復元、書き出し（尺・音声・フレーム）、処理時間、メモリ、390pxのレイアウト、console/pageerror、Supabase接続を、コード読解と既存の全試験で確認した。

### 発見した問題・修正内容

1. **iOS Safari では canvas の `ctx.filter` が既定で無効**（Safari 18〜27 は preference が off。MDN/CanIUse と実行時probeで確認）。従来の暫定layoutの端末内書き出しは、背景のカバーがぼけず、シャープなままで出力されていた。
   - `src/services/video/all-versions-canvas.ts` に `canvasFilterSupported()`（実際にグレースケール描画して読み戻す判定）と `drawBlurredCover()` を追加。
   - filter が使える環境は従来どおり `blur(24px)`。使えない環境は 1/16 のscratch canvasへ縮小してから拡大し、意図した柔らかい背景にする。scratchは毎フレーム作り直さず再利用する。
   - `src/services/video/local-project.ts` と `cloud-local-job.ts` の暫定layout描画を共通処理に置き換えた。参照layout・server描画・Chromeの出力は変更していない。
2. **cover の署名URLが未解決の間に空URLを画像decodeし得る経路**を塞いだ（`AllVersionsEditor.tsx`）。URL待ちの間はartworkを作らず、解決後に作る。偽の「previewを準備できませんでした」を出さない。
3. **参照layoutの端末内ジョブがcover画像を二重に保持していた**（`cloud-local-job.ts`）。artworkに含めた後は参照を手放し、予約1件あたりの保持メモリを減らした。描画結果は変えない。
4. 確認中に見つかったのは試験側の誤り（存在しない手順名 `1. 音声編集` を押していた）。製品コードの不具合ではない。修正して試験を追加した。

### 追加した回帰試験

`server/tests/browser/all-versions-resilience.spec.ts`（2件）:

- 390×844 で、coverの署名URLが1.5秒遅れても偽のpreviewエラーを出さない。長いversion名でも横スクロールが発生しない。pageerror と console error が0。
- canvas filter を無視する環境（Safari相当）で、暫定layoutの背景がscratch経由のぼかしになる。**修正前のコードでは失敗することを確認済み**。

### 検証結果（実行したもの）

- `npm run typecheck`: 成功。`npm run lint`: 成功。
- `npm test`（完全な ffmpeg 7 系 GPL、`drawtext` あり）: **57ファイル / 472試験 成功**。
- Chromium（Google Chrome 安定版、H.264/AAC decode 確認済み）: **36試験 成功**。
  - 対象: `all-versions`, `all-versions-local-layout`, `all-versions-resilience`（新規）, `timeline-queue`, `recovery`, `cloud-local-recovery`, `preview`, `local-timed-encode`, `local-canvas-resilience`。
  - `local-timed-encode` は尺・フレームの欠落/重複・音声パケットの連続性・区間境界の音を検証して成功。
  - `all-versions` は6段階編集、1440p、cover切替、marker、予約、保存snapshot、再読み込みを検証して成功。
- WebKit 27.2（iPhone 13 emulation、CJK font 追加、ソフトウェア描画）:
  - `all-versions-resilience`: **2件成功**（Safari相当のfilter無効経路を含む）。
  - `all-versions`: 1件成功。
  - `all-versions-local-layout` の font/artwork 2件成功。V4（FNF系）1件は失敗。
  - `timeline-queue` の trim 2件は、このWebKit buildが H.264/AAC を decode できないため失敗（`canPlayType` が空、`currentTime` が0のまま）。queue 2件はスキップ。
  - `recovery` / `cloud-local-recovery` / `preview`: 20件失敗・1件成功。`video.readyState` が0のまま、MP3音源が読めない等、メディアcodec非対応による環境要因。**製品不具合とは判定していないが、この環境では未検証**。

### 残存する問題・未検証

- [ ] 実機 iPhone Safari の再生・書き出し・写真アプリ保存・長時間/低メモリ・画面ロックは未検証。
- [ ] 今回再構築した WebKit は H.264/AAC 非対応のため、WebKit 上のトリミング・復元・書き出しは再検証できていない。第1回の WebKit 結果（trim 2、recovery 16、cloud/preview 6）は残るが、今回の変更を反映した再実行ではない。
- [ ] 暫定layoutの端末内書き出しは、version数分のフル解像度overlay画像を予約時に保持する。version数が多い長尺ではメモリ使用量が大きい（未計測・未改修）。
- [ ] 処理時間・ピークメモリの定量測定、20回反復のストレス試験、参照動画との画質比較は今回未実施。
- [ ] Supabase は `nbyigfqkweodzlhwdryz.supabase.co` が引き続き ENOTFOUND。有効な project の URL と publishable key をリポジトリ変数へ設定する必要がある（認証検証は fail-closed のまま）。

## 記録ルール

- Codex が不具合特定・原因調査・修正・テストを担当する。第1修正と第2修正の完了時に本ファイルへ追記する。
- 承認済み仕様・既存機能・保存データを維持する。無断課金、無断公開、テストの隠蔽・無効化は禁止する。
- 実行したコマンド、結果、CIリンク、コミット、未解決事項を簡潔に記載する。実機未検証は明示する。
- 既存履歴を削除せず、各作業の結果を日付付きで追記する。

### 追記テンプレート

- 日付 / 作業者 / 修正回:
- 対象範囲・基準コミット:
- 発見した問題・原因:
- 修正内容・変更ファイル:
- 検証結果・証拠（CI、実機、ログ）:
- 残存問題・未検証事項:
- コミット / PR:
- 判定（PASS / FAIL / 未確認、公開可否）:
