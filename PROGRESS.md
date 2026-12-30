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

## 2026-12-12 — ALL VERSIONS 集中修正・第3回（独立10周監査の指摘対応）

- 基準: `2fff013`（第2回までの変更）。対象は ALL VERSIONS と共通のトリミング処理。FNF SHOWCASE 固有の修正・追加はしていない。
- 判定: **AV-01〜AV-08 は修正・再検証済み。AV-09 は原因を特定したが未修正（WebKit の実書き出しで再現）。追加検証の一部は未実施。**

### 修正内容と原因

1. **AV-01: 初回補正で再試行タイマーが起動しない。** `write()` は `currentTime` を代入するだけで、`retryLater()` は `seeked` 後にしか動いていなかった。`seeked` が欠落すると補正が一度も再試行されない。`write()` の末尾で必ず再試行を開始する。
2. **AV-02: `seeking` が続くと2秒制限が効かない。** 再試行内の「目標位置に居る／`seeking` 中」分岐が期限を確認せず自分自身を再予約していた。分岐の前に期限・回数上限を判定し、超えたら停止する（無限ループなし）。
3. **AV-03: エンジンが返した古い位置をユーザー操作と誤認する。** 修正前は直近に棄却した位置1件しか保持せず、補正の書き直しでそれが消えていた。置き換えた位置と棄却した位置を最大8件保持し、補正の回答待ちの間（`pointerdown`/`touchstart`/`keydown` を除く）は古い位置の報告として扱う。
4. **AV-04: Safari用スクラッチCanvasの画像残留。** 同じ寸法のスクラッチを再利用するため、透明PNGの領域に前回の画像が残った。描画前に `clearRect` する。修正を外すと新試験が失敗することを確認済み。
5. **AV-05: 画像読み込み・Canvas生成の中断がない。** プレビュー用coverの読み込みと `referenceArtwork`、フォント読み込みに `AbortController` を渡し、cover変更・画面移動・再実行で中断する。中断はエラー表示にしない。`imageForEncode` は中断時に `src` を外し、遅れて完了しても解決しない。
6. **AV-06: 空URL対策が実質同一条件だった。** 調査の結果、旧条件 `!artworkUrl || (hasCover && !coverUrl)` は `artworkUrl` が `coverUrl` そのものなので完全に同値で、追加条件は無効だった。実際の原因は「cover参照はあるが署名URLが未解決」の状態を区別していないこと。`coverPending` を明示し、その間はdecodeしない。APIが空URLを返した場合は無言で待たず `PREVIEW_FAILED` を出す。
7. **AV-07: 予約数に比例する画像メモリ。** 同じプロジェクトの予約ごとにcover・文字overlay・artworkを再decodeしていた。内容キーで1つを共有し、別プロジェクトを構築した時に旧キーを破棄する。画質・描画結果は変えない。バージョン数分のoverlayは描画に必要なので残る（未計測）。
8. **AV-08: ぼかし回帰試験の不足。** 模様入りcover、透明PNG、連続切替（模様→透明→単色）を追加し、実際のぼけ（隣接画素の差が原画の0/255ほど振れない）と残留なし（透明の後も緑が0）を検証する。
9. **AV-09: V4（縦型・個別横型）の失敗試験。原因は特定したが未修正。** WebKit 27.2 では同じ1秒素材の書き出しが「映像 1.000000秒、音声 0.987000秒」となり、`validateLocalOutput` の1ms許容を超えて失敗する。Chromium では成功する。AACの最終ユニット/プライミングに起因する音声13ms不足で、最終パケットの長さ延長・無音補填を試したが改善しなかったため、未検証の変更を残さず元に戻した。

### 追加・更新した試験

- `tests/video/timeline/trim-playback.test.ts`: AV-01/02/03 の3件を追加（14件）。**旧コードでは3件とも失敗することを確認**。
- `server/tests/browser/all-versions-resilience.spec.ts`: AV-08（模様・透明・連続切替）と AV-05（中断した読み込みが後から解決しない）を追加（4件）。
- 既存の「新しいユーザー操作で補正を破棄する」試験に `pointerdown` を追加し、実際の入力操作を模す形にした（挙動の緩和ではない）。

### 検証結果（実行したもの）

- `npm run typecheck`: 成功。`npm run lint`: 成功。
- `npm test`（ffmpeg 7 GPL、`drawtext` あり）: **476試験 成功**（57ファイル）。
- Chromium（実Chrome、H.264/AAC）: **10/10 成功**（all-versions, cloud-local-recovery, timeline-queue のtrim 2件を含む, resilience 4件）。
- WebKit 27.2（iPhone 13 emulation）: **5/5 成功**（resilience 4件、all-versions 1件）。filter無効経路、390px、中断、模様ぼかしを含む。
- Chromium の V4「deferred V4 preparation …」: 成功（2.0分）。
- WebKit の同試験: 失敗（AV-09、音声0.987秒）。
- Supabase: 再確認しても `DNS lookup failed (ENOTFOUND)`、`getent hosts` も NXDOMAIN。

### 残存問題・未検証

- [ ] **AV-09 は未修正。** WebKit のAAC書き出しで音声が13ms短い。画質・尺を保った修正には、MediabunnyのMP4タイムラインとWebKit AACのプライミングの追跡が必要。
- [ ] WebKit の再生・トリミング・予約・保存・復元・実メディア書き出しは、この環境の WebKit が H.264/AAC を decode できないため再検証できていない（メディア依存の試験は環境要因で失敗）。
- [ ] トリミングのPC・モバイル各20回反復は未実施（既存のdesktop/mobile各1回の実ブラウザ試験のみ）。
- [ ] 長尺・複数バージョン・連続予約の処理時間とピークメモリ測定は未実施。AV-07 の共有化は回帰試験で動作を確認したが、メモリ削減量は未計測。
- [ ] 実機 iPhone Safari の書き出し・保存は未検証。
- [ ] Supabase は正しい project URL と publishable key を repository variables（`NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`）に設定する必要がある。現在の既定値は DNS が存在しない。認証検証は fail-closed のまま。

## 2026-12-13 — ChatGPTによる追加修正（第4回候補・限定範囲）

- 基準: `b210afc822e579297ddc2e1a3826966bfcda8a30`。Freebuff側の未Push変更は取得できないため、元ブランチを変更せず `fix/av-followup-20261213` に分離した。
- AV-03追加回帰: 明示的な入力後でも、同じ位置が過去のechoesに含まれると補正が優先された。入力意図がない場合に限りecho判定を適用する。範囲外のクランプは変更していない。修正 `d10530d`、回帰試験 `d5647de`。
- AV-07追加改善: 旧キャッシュは同じproject IDの異なる編集内容を保持し続け、別scopeへ切替後にも古い非同期処理から再登録され得た。ownerと正規化済みproject全体をキーとする単一の準備Promiseに変更。古いPromiseは呼出元だけが保持し、失敗時は現在のエントリと同一の場合のみ削除する。referenceでは準備済みCanvasと別に元coverを共有キャッシュへ保持しない。修正 `dd1f6aa`, `c5fb1f8`, `bfd914a`、回帰試験 `8a16cc4`。バージョン数に比例するoverlayと、既存予約が必要とする画像の保持は残る。
- 独立検証: GitHubのblob SHAと一致する転記済みソースをNode 22.16.0で実行。修正前後のtrim 3件（旧版の誤補正の再現、修正版の明示入力優先、入力なしの旧位置補正維持）すべて期待通り。キャッシュ4件（同一キー共有、旧完了、旧失敗、現在の失敗と再試行）成功。両対象の単体TypeScript strict型検査成功。プロジェクト全体のVitest・型検査・Lint・ビルド・ブラウザ試験は未実行。追加VitestはCIで実行する。
- 未解決: AV-09 AAC終端13ms不足、Supabase ENOTFOUND、WebKit実メディア試験、20回反復、ピークメモリ実測、画質比較、iPhone実機、Freebuff未Push分との照合、独立10周再監査。今回の変更のみで公開・完成・教材登録を承認しない。
- FNF固有コード・既存保存形式・出力品質設定は変更していない。共通trimの非干渉は全回帰試験で確認が必要。
- 判定: **限定試験PASS / 全体No-Go**。Draft PR経由で検証する。mainへのマージ・公開は行わない。

## 2026-12-13 — AAC終端の切り分け・入力PCM検査の追加

- 基準: `4b1aa4231ac5d6623401746e5e5938ab35d6963c`（Draft PR #60）。
- AV-09の現行コードには既にAACの1024サンプル単位の再時刻付け、実エンコーダーのpriming校正、8192サンプルのdrain、MP4格納前の終端切り詰めがある。13ms不足を未再現のままpaddingや許容誤差で隠さない。
- 追加修正: PCM入力ブロックの開始を直前の終了サンプルと照合し、欠落・重複・指定範囲超過・不正値をエンコード前に拒否する。全ブロック終了時にも指定サンプル数と一致するか確認する。異常時にもsample.close()をfinallyで実行する。
- 追加診断: native AAC/OpusとMP4へ渡すパケットの個数・最初の時刻・最後の終了時刻・最大終了時刻、AAC校正値・入力PCM終端を失敗ログに出す。パケット本体や全時刻配列を保持しない。JSON文字列でブラウザテストログに記録する。変更 `f1635c2`, `08328ab`, `9c405cb`。
- 回帰試験: `cdbc432` に4件のVitest、`2f2fe5a` に1秒のnative AAC/AVC書き出しブラウザ試験（実MP4の両track尺、デコードした終端の音声をffprobe/ffmpegで検査）を追加。対応API・コーデックがなければ明示的にskipする。
- 独立部分検証: Node 22.16.0で新helperの6観点（正常連続、1sample欠落、重複、範囲超過、不正値、パケット集約）を実行し6/6成功、単体のTypeScript strict型検査成功。検証したソースのGit blob SHA `e0e102b7177b72ab894ba39fbb94c7070efaa42c` はGitHub取得値と一致した。新規Vitest・ブラウザテスト・全体ビルドは未実行。PRのActions実行記録は基準head時点で取得できなかった。
- 判定: 入力PCM検査の限定試験PASS。**AV-09は未解決**。WebKitで実際の失敗ログを取得し、PCM入力・native出力・mux前パケット・完成MP4のどこで13msが失われるか確定する必要がある。1ms許容、ビットレート、画質、フェード、既存の保存形式を変更していない。前回の未解決事項・独立10周再監査も継続。教材の正式登録、mainマージ、公開は未承認。

## 2026-12-13 — PR #60 引き継ぎと実書き出し再検証

基準は Draft PR #60 の `ab99b32ee30294507e97421066281ae2aa4e3107`。`PROGRESS.md`、PR差分、`712931b...ab99b32` の変更と端末内の長尺・縦型・個別横型および保存復元の経路を照合。修正コミットは `40d06b0`。

### 画像準備の競合を修正

古い参照レイアウトの予約がフォント待ちの間に新しい予約が準備を終えると、古い方が後からキャッシュに登録され、新しい方の再予約でカバーとテキスト画像が再生成されていた。フォント待ちをスナップショットの共有Promise内に移した。回帰試験では同一project IDの新旧を交差させ、変更前のテキスト生成2回を再現し、変更後に1回を確認。描画手順、保存スキーマ、ビットレート、音声フェード、時刻許容値は従来どおり。FNF固有のコードには差分なし。

### AV-09（AAC終端13ms不足）

- Chromium 154は `AudioEncoder.isConfigSupported` で AAC が非対応。native AAC試験は明示的にスキップした。Playwright WebKit 27.2のダウンロードは HTTP 403 `Domain forbidden`。実行環境への追加許可も公開済み環境設定により拒否された。
- 許可済みDebianミラーの WebKitGTK 2.54.3 / GStreamer 1.26.2 を一時ディレクトリに展開し、仮想画面の MiniBrowser から同じテストの1秒トリム済みWAVを native H.264/AAC で書き出した。MiniBrowserの子プロセスとリソースの参照先を一時ディレクトリに変更して起動。Playwright WebKitやiPhoneでの実行とは別の環境。
- 基準と修正後の320×180で、映像・音声とも `1.000000s`、映像60フレーム、AAC 50パケット。FFmpegでデコードした映像・音声のSHA-256は基準と修正後で一致。修正後のPCMは48,576サンプル、0.988–0.997秒のRMSは0.01934。テストの末尾波形検査をこの区間に移し、従来の0.95–0.97秒にあった観測の空白を解消した。
- 実際の `buildLocalJobs → encodeLocal` で1秒の全長ミックス、V4縦型、V4個別横型を順に生成。1920×1080、1080×1920、1920×1080で、それぞれ実出力はH.264/AAC、映像60フレーム、両トラックとも `1.000000s`。同じ窓の音声RMSは順に0.48631、0.00390、0.00390（出力別の既存フェードを含む）。各処理は2.15秒、3.16秒、3.50秒（ブラウザー内 `encodeLocal` 開始からローカルでのMP4受取まで）。
- FFmpegで生成した実AACをMediabunny 1.65.1の非fragmented MP4へ直接渡す切り分けでは、authoringの終端1.000秒（priming 1024／2112サンプル）をどちらも1.000秒として読めた。authoring終端を0.987秒に作った対照も、Mediabunnyとffprobeの両方で0.987秒。WebKitの失敗再現ではない。
- **過去のWebKit 27.2の13ms不足は今回の環境で再現せず、根本原因と修正は未確定。** 症状を隠す補填や許容値変更は入れていない。該当環境の `audioWrittenEnd`、`nativeAudio`、`authoredAudio`、完成MP4の終端を同一出力で比較する必要がある。

### 回帰と計測結果

- Node 24.19.0、FFmpeg 7.1.5。 `npm test` 59ファイル486件成功（localhostとFFmpegの起動制限を外して再実行）。トリム、キャッシュ、PCM検査、クラウド復元の対象4ファイルは27件成功。型検査、Lint、ローカルの静的ビルドも成功。
- Chromiumの対象ブラウザー試験は36成功、1失敗。ALL VERSIONSの複数音源・境界・画素・復元、予約の独立性（全長・縦・個別横）、3件連続実行、キャンセル・再試行、復元のIDBリースを確認した。修正後のクラウド復元とsource-clock MP4を再実行して2件成功、native AACは1件スキップ。デスクトップ／モバイル表示のトリムを `timeline-queue -g 'trim clamps' --repeat-each=20` で各20回、計40回成功。
- FNFのプレビュー・入力・テンプレート保存とクラウド復元は成功。並行負荷があった回帰試験でFNFの復元直後に2本目 `B.mp4` のメディアトラック検査が1件失敗。同試験単独の反復は基準3/3、修正後3/3成功。初回失敗はログとトレースに残し、負荷時の安定性は未確定。
- 性能はChromiumのプロセスツリーを200msごとにRSS採取。ブラウザープロセス群のRSS合計は共有ページの重複を含む。時間はテスト全体（フィクスチャ・検査を含む）。並行負荷のあるCloud環境での値。

| 計測対象 | 経過時間 | ChromiumのピークRSS | テスト全体のピークRSS |
| --- | ---: | ---: | ---: |
| V4フォント復旧、1080p実出力、PCM復旧 | 133.00秒 | 851.1 MiB | 1333.2 MiB |
| 910×512、4音源MP4を2本連続、Canvas障害注入 | 32.06秒 | 840.5 MiB | 1235.0 MiB |
| 320×180、約453秒、4本のMP3と3つの明示的無音区間 | 72.86秒 | 705.3 MiB | 1116.8 MiB |

検証ログ、失敗トレース、WebKit生成物、ffprobe・復号結果は作業環境の `/workspace/shared/axfluxo-pr60-evidence/` に保存。2.54.3以外のWebKit、実機iPhoneでの保存・長尺・低メモリ、参照動画との画質の定量比較、負荷時のFNF安定性、Supabase実接続は未確認。既定SupabaseホストのDNS確認はこの環境で `EAI_AGAIN`。検証設定は維持。**限定範囲PASS、全体No-Go。** Draft PR #60のブランチのみを更新する。
## 2026-12-12 — ALL VERSIONS 集中修正・第4回（中断作業の再開、AV-09、反復・長尺検証）

- 作業者: Codex。基準コミット: `b210afc`。この節は第3回の続きであり、過去の記録を消していない。
- 対象: ALL VERSIONS の端末内書き出し、予約時の画像保持、既存の共通エンコーダー検証。FNF SHOWCASE 固有の機能・演出は変更していない。
- 検証時点の判定: **AV-09 の WebKit Opus 経路は修正し、実ファイルで再検証済み。PC/モバイルのトリミング各20回と30秒・3version・連続予約を実施済み。Supabase 復旧と実機 iPhone Safari は未完了／未検証。**

### 原因調査と修正

1. **AV-09 の原因判定を訂正。** 第3回では WebKit の1秒出力が映像1.000秒・音声0.987秒になる原因を「AACの最終ユニット」と記した。今回の実行で、該当 WebKit は実際には `VP9/Opus` を選択していると確認した。Opus エンコーダーの通知する時刻・長さは排出時に重複または不正確になり、1秒分のPCMを投入してもMP4の音声終端が0.987秒になっていた。したがって第3回のAACというコーデック判定は誤りで、正しくは**WebKitのOpusパケット時刻とプリスキップ**の問題である。
2. `src/services/video/local-timed-opus.ts` に RFC 6716 のTOCからOpusパケット内の実フレーム数・サンプル数を求める処理を追加した。空・不完全・120ms超の不正パケットは拒否する。`local-timed-encode.ts` では先頭パケットの時刻から実サンプル数で連続した時刻と長さを設定し、AACと同様にOpusも末尾のエンコーダー排出を行う。指定区間より後のパケットはMP4に入れない。**完成検査の1ms許容、音声ビットレート、映像ビットレート、60fps、出力尺は緩めていない。**
3. 原因調査の途中で、WebKitが返す `packet.duration` をそのまま使った試作は、MP4が1秒を申告しても実際には音声を約20msしか復号できなかった。新規の実ファイル回帰試験がこれを検出したため、その試作は残さず、Opusの符号化データにあるTOCを読む方式に変更した。最終方式では先頭・末尾の音を復号して確認した。
4. **AV-07 の保持上限を追加。** `cloud-local-job.ts` の予約間共有画像を `ContentCache` に移し、最大96件のLRU保持、失敗したdecodeの破棄、現在の予約が使わないcover・文字overlayの整理を行う。文字画像のキーに全描画設定・名前・version区間を含め、設定変更後に古い画像を再利用しない。非同期の別プロジェクト構築で共有artworkのスロットが入れ替わっても、開始した構築が自分のartworkを待つよう参照を固定した。既存の予約ジョブが保持する描画画像は破棄しない。
5. WebKit WPE ではBlob URLの動画を生成できてもPlaywrightの `download` イベントが出ないことがある。`local-timed-encode.spec.ts` は生成済みBlob URLから**同じバイト列**を読み、従来どおり `ffprobe`・`ffmpeg` で検査する方式にした。製品の保存処理や試験の期待値は変えていない。

### 追加した検証と結果

- `tests/video/local-timed-opus.test.ts`: TOCの2.5ms、20ms、複数フレームと不正パケットを検証。`tests/video/content-cache.test.ts`: 同一decodeの共有、LRU、失敗後の再読み込み、不要キーの整理を検証。
- `server/tests/browser/all-versions-opus-tail.spec.ts`: WebKitの1秒実MP4について、映像・音声が各1.000秒、映像60フレーム、ffmpeg復号後の音声先頭・末尾20msに実際の音があることを確認。Chromiumでも成功。
- 既存の `local-timed-encode.spec.ts`: WebKitとChromiumで成功。2音源、3version、トリム、version境界、明示的な無音区間、60fpsの一意なフレーム時刻、音声パケットの連続性、両端の音を実MP4で検査した。
- `npm test`（完全なffmpegをPATHへ設定）: **59ファイル・483試験成功**。`npm run lint`、`npm run typecheck`、`git diff --check`: 成功。
- Chromium対象回帰（ALL VERSIONS、画像耐性、クラウド予約復元、時刻付き書き出し、新規1秒試験）: **8/8成功**。WebKit 27.2・iPhone 13エミュレーションの同系統対象試験: **7/7成功**。WebKitの既存V4共通処理試験も**1/1成功**し、1080p60 MP4を2回最後まで復号した。
- トリミング試験 `timeline-queue.spec.ts` をChromiumで `--repeat-each=20` 実行: **PC幅20/20、モバイル幅20/20、計40/40成功**（8.2分）。モバイル幅はブラウザのviewport設定であり、実機Safariではない。初回の並列実行では2つのPlaywrightプロセスが同じ出力フォルダを使いトレースが欠けたため、その結果を採用せず、専用フォルダで40回すべてやり直した。

### 長尺・複数version・連続予約の計測

- `scripts/benchmark-all-versions.mjs` を追加。実際のALL VERSIONS暫定layout、1920×1080、30秒のWAV、10秒・20秒の境界による3version、60fpsで計測した。Chrome `159.0.8154.58` のVM実行であり、端末・ブラウザごとの性能値ではない。
- **2件連続予約:** 1件目274,656ms、2件目264,557ms、合計539,216ms（約8分59秒）。両方の出力は2,021,294バイト。描画中にサンプリングしたページのJSヒープ最大は38,991,137バイト。ブラウザ各プロセスのRSSを合計した最大は3,533.88MiB。後者は共有メモリを重複計上し得る**プロセスRSS合計**で、端末全体の実メモリ使用量や厳密な物理メモリピークではない。結果は `artifacts/all-versions-benchmark.json`。
- **独立した1件の実ファイル検査:** 250,177ms、2,021,294バイト。JSヒープ最大41,581,457バイト、プロセスRSS合計最大3,501.85MiB。`ffprobe` で映像30.000秒・音声30.000秒・映像1800フレームを確認し、`ffmpeg -xerror` で映像・音声の全編を復号した。末尾20msの音声RMSは0.5455で、音の欠落は検出されなかった。結果は `artifacts/all-versions-benchmark-1.json`。2件連続予約の各ファイルについてはアプリ内のパケット検査を通したが、外部の全編復号はこの独立した1件で行った。

### 調査中に見つかった対象外の失敗と残存事項

- Chromiumの広い28件実行は **27成功・1失敗**。失敗はFNFの短い復元ジョブで、初回の `MediaRecorder` が音声のみのMP4を返すことがある問題だった。単独反復でも4/5成功、診断反復では最初の2件が成功した後に「映像なし・音声あり」が連続した。録画開始順の変更、1回だけの再実行、CanvasのDOM保持を試したが安定しなかったため**すべて元へ戻した**。完成ファイル検査は失敗を検出し、音声のみのファイルを保存可能としない。FNF SHOWCASE固有の修正は今回の対象外で、最終差分にその経路の製品変更はない。この試験を成功として数えていない。
- Supabaseの既定 project `nbyigfqkweodzlhwdryz.supabase.co` は再確認してもDNS解決不可（`getent hosts` 終了2）。有効な `NEXT_PUBLIC_SUPABASE_URL` と `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` は現環境にない。正しいURLと公開キーが提供されるまで、認証とSupabaseの実接続・復旧は**未完了**。認証検証を回避する変更はしていない。
- このWebKit WPEはH.264/AAC素材のdecodeに対応しないため、既存のH.264/AAC素材を用いたWebKit再生・トリミング・予約・保存・復元の一連試験は環境制約で未検証。今回成功したWebKitのWAV→VP9/Opus実書き出しと区別する。実機iPhone Safariの写真アプリ保存、画面ロック、長時間処理、低メモリ状態も未検証。
- 参照動画との主観的な画質比較、AV-07の共有キャッシュ単独の削減メモリ量、30秒を超える実素材・多数versionでのピーク物理メモリは未計測。上記の処理時間とメモリ値をこれらの代わりとはしない。
- 検証時点では第4回分は未コミット。mainへの反映結果は後続の記録に追記する。

## 2026-12-13 — 第4回修正の main 反映

- 第4回の修正・試験・ベンチマーク記録を `56e6cad`（`Fix WebKit Opus output and bound ALL VERSIONS image cache`）にコミットした。第1〜3回の修正コミット `2fff013` と `b210afc` も含め、main を `086ca81` から `56e6cad` へ fast-forward で反映した。反映後に main を再取得し、リモートのコミットが `56e6cad` であることを確認した。強制 push、PR の作成、本番公開はしていない。
- 反映前の確認: `npm ci`、`npm run typecheck`、`npm run lint`、関連単体試験7件、`git diff --check` は成功。`npm run build` は初回に Next.js 16.4.2 のセキュリティ警告で停止し、再実行で成功した。Next.js の依存関係更新は今回の修正に含めておらず、別途対応が必要。
- このVMでは復元後に FFmpeg と Chrome の実行ファイルが失われたため、反映直前の映像ブラウザ試験は再実行していない。第4回節に記した483件の単体試験、WebKit 7件、Chromium 8件、反復40件、30秒出力の結果は前回環境での記録。GitHub CI の反映後結果は未確認。
- Supabaseの正しい接続設定が無いため実接続・復旧は未完了。実機iPhone Safari、WebKitのH.264/AAC入力、FNFの断続的な短い復元ジョブも引き続き未解決または未検証。main反映はこれらの完了を意味しない。

## 2026-12-13 — Draft PR #60 への main 統合と AV-10〜AV-14

- main `f40314ca72369b27a2dd6b83af72fd21869c6d87`、Draft PR #60 `7818395`。統合コミット `4ab7a92` を修正前の比較基準とした。実装・回帰試験は `95cd488`、MediaRecorderのリードイン修正は `f63a131`。
- 13ms不足の原因は main の記録どおり **WebKit の VP9/Opus 経路**。過去の AAC という推定は訂正する。main の TOC から求めた Opus パケット長・プリスキップ・終端排出と、Draft PR の PCM 連続性検査・AAC 回帰試験・音声診断を両立した。画像は main の最大96件のコンテンツキャッシュと、Draft PR のスナップショット単位の共有・古い非同期処理の隔離を組み合わせた。既存の試験とベンチマーク資産を保持。
- 参考 PR は #38 `4767f42`、#39 `fb3b12c`、#40 `ecbdde1`、#41 `bf4564c`。各差分を現行の WebCodecs、MediaRecorder、保存復元の入口と照合し、参考PRのブランチは取り込んでいない。

### 修正・修正前後の証拠

| 項目 | 修正 | 比較結果 |
| --- | --- | --- |
| AV-10 | MediaRecorder の停止イベントを30秒上限、AbortSignal、エラーで待つ。異常終了時は通知を待たず録画トラック・素材を解放する。 | Chromium で native `stop` を抑制。基準はキャンセル信号到達後も残存、最終は TimeoutError で終了して両トラックを解放。通知もキャンセルも無い30秒上限は偽時計の単体試験で確認。 |
| AV-11 | 開始・一時停止・再開・停止で期待する事前状態と通知後の状態を確認する。 | native開始通知を100ms遅延。基準は開始通知より先に一時停止／再開し失敗、最終は録画中→一時停止→録画中→一時停止→停止を順に確認。 |
| AV-12 | 完成MP4の WebCodecs 映像パケットを60fpsの予定時刻と突合。再順序化されたフレームも許容し、ビット集合で欠損・重複を検出。MediaRecorder の可変フレームレートは少量の再順序化を許容し、重複時刻と1.25秒超の映像停止を検出。 | FFmpegで作った両トラックの終端が正しいMP4で、途中の欠損・重複を注入。基準は受理し、最終はWebCodecsで両方拒否。可変フレームレートは単一フレーム分の間隔を受理し、重複と長い映像停止を拒否。既存の尺・音声許容値は維持。 |
| AV-13 | 暫定レイアウトの黒地・ぼかし・カバー（クラウドはタイトル背景帯も）を出力寸法で一度描画。ローカルジョブは初回描画までCanvas確保を遅延。 | 3フレームで元画像6回描画→0回、背景の画素差0。クラウド復元フィクスチャの参照1080p・暫定1440p・FNF 2件の描画SHA-256も基準と一致。 |
| AV-14 | メタデータ、再生可能なフレーム、シーク完了を状態と複数イベント・100msの確認で待つ。30秒で打ち切り、キャンセルとタイマー解放を処理する。 | Chromiumで `loadeddata` を抑制すると基準は失敗、最終はMediaRecorderの出力に成功。遅い `durationchange`、通知なし、タイムアウト、キャンセルも単体試験で確認。 |

### 実ブラウザー回帰・性能

- WebCodecs: Chromium の1秒 VP9/Opusと既存の複数音源・境界・タイムスタンプ試験は成功。Debian WebKitGTK 2.54.3 / GStreamer 1.26.2 の代替環境で、テスト側のAAC対応判定のみを無効化して実 VP9/Opus を選択。ffprobe で映像60フレーム、両トラック1.000000秒。FFmpeg で音声48,336サンプルを復号し、先頭・末尾20msのRMSは0.61020、0.50408。
- MediaRecorder: Chromium の通知欠落・開始遅延の同一試験は基準0/3、最終3/3。既存 Chromium 回帰13/13と、ALL VERSIONS 複数形式の予約復元、FNF 永続キューの書き出し・保存確認を再実行して成功。FNF固有コードと保存形式に変更なし。
- ALL VERSIONS の WebCodecs を強制無効化した比較では、開始通知待ちで録画の静止リードインが増え、1.5秒素材は基準1/3成功から中間版0/3になった。録画前に再生許可を済ませてトリム開始点に戻し、録画と再生を同じ処理で開始して開始通知を確認するよう修正。修正案の再測定は1.5秒3/3、0.5秒1/3。確定版を他の検証と並行して再測定すると、両尺とも1/3成功。失敗した4件は既存の尺検査が拒否し、トラックを解放した。0.5秒は音声0.438–0.440秒、1.5秒は映像1.608–1.636秒。尺検査を緩めておらず、短尺フォールバックの安定性は未合格。
- Chromium 154、30秒・1080p・60fps・3バージョン、予約1件。基準138.89秒／ブラウザープロセスRSS合計868.62 MiB、最終37.99秒／770.99 MiB（JSヒープ最大45,076,892→40,262,526バイト）。基準の別測定は79.37秒／873.90 MiB。並行負荷は揃っておらず、差分全体を実装効果とは判定しない。RSSは共有ページを含むサンプル合計。最終測定は初回背景生成を含む。
- 両方の30秒出力をffprobe と FFmpeg `-xerror` で検査。映像1800フレーム、映像・音声30.000秒、音声末尾RMS 0.54548。全編復号後の映像・音声SHA-256は基準と最終で一致。
- 検証ログ、失敗トレース、性能JSON、WebKitの実MP4、ffprobe・音声・画素ハッシュは作業環境の `/workspace/shared/axfluxo-av10-14-evidence/` に保管。
- 確定版の `npm test` は63ファイル512件成功。型検査、Lint、静的ビルド、`git diff --check` と Chromium の最終対象試験6件も成功。最初の全試験では予約時に暫定キャンバスを生成する変更で既存の画像準備テストが1件失敗した。生成を初回描画に遅延し、既存テストは変更せず再実行して成功した。
- 実機iPhone、Playwright WebKit 27.2、端末での低メモリ長尺、Supabase実接続、WebKitの全MediaRecorderフォールバックは未検証。短尺MediaRecorderの断続的な尺不一致もあり、全体の公開判定はNo-Go。

## 2026-12-13 — Codex利用不可時のChatGPT修正・Actions検証（Q-01/Q-02）

- 基準: `37d883e2b3897939339d01f196e32235a47ac1bd`（Draft PR #60）。Codex利用不可時はChatGPTが修正し、既存Actionsで検証する。mainへのマージ・公開は行わない。
- Q-01: 中断処理中のresume要求を実行単位に保持し、cleanup完了後に同じジョブを再予約する。後続のpause・明示キャンセルを優先し、同時実行を発生させない。
- Q-02: 進捗更新を現在の実行単位・有効な状態・未終了・未中断に限定し、完了/失敗/再試行後の古い通知を無視する。
- 独立検証: Node 22.16.0 --experimental-transform-types、基準blob `1d6f77f8687121e63dfe54d7d077fede7eae0d12` と修正blob `3506ea2139e114493161bd6b3da0fec90ed9f2ad` で同一の模擬runner試験を実行し8/10→10/10。追加3件（再pause、明示取消、旧失敗通知）も3/3成功。実ブラウザー・IndexedDBの実障害試験ではない。
- Vitest回帰5件を追加。CIと全体の型検査は未確認。前回CIのlocal-encode.spec.ts 2件の再生許可ボタン待機失敗、短尺MediaRecorderの断続的な尺不一致、Supabase DNS、実機iPhone、最終独立監査は未解決/未確認。
- 判定: 限定試験PASS、全体No-Go。保存形式・映像音声品質・FNF固有コードは変更していない。

## 2026-12-13 — ChatGPT / Actions：録画開始通知の追加対策

- 基準: `5ac25be39eb97bc6dfc8c82ee167c9168c7ae08a`。Q-01/Q-02 のコミットに対する GitHub CI #49070487924 は型検査・Lint・単体テスト・ビルドまで成功、動画ブラウザー試験は確認時点で実行中。
- 旧CI #49063432406 の失敗トレース（artifact 16655253657）を取得・調査。両件とも再生許可ボタンの前の preparing で停止。ソースMP4のHTTP取得成功とH.264/AAC各1秒は確認済み。CI Chrome 159の厳密な停止箇所は未確定。
- 録画開始直後に新規Canvasフレームが供給されるまでstart通知が遅れる状況への対策を追加。旧録画経路（非timestamped）の最初のstartだけで、通知完了まで50msごとに静止フレームを再供給する。従来の30秒期限・録画状態確認を維持。終了・中断・失敗時はタイマーを確実に解放する。WebCodecsとtimestamped MediaRecorder開始経路の変更なし。
- 独立検証: Git blob `d03027ba65805ca69858c197b758e4c45e0399e8` と `e30f54c8ae3de36a63e004c1f2d4e75583743b1f` をNode 22.16.0で比較。8観点すべて期待どおり。Chromium 144の実MediaRecorderにstart通知保留を注入した小規模試験では、修正前TimeoutError、修正後9937バイト出力・開始/一時停止/再開/停止の順序一致・全track解放。実際のCI Chrome 159の自然発生症状を再現した証拠ではなく、この試験の出力品質は未検証。
- Vitest回帰3件、実ブラウザー障害注入1件を追加。既存のgap 0/1秒の試験は再生許可ボタンと実出力・音声検査を維持し、製品の30秒期限より先に試験が終了しないよう試験時間を調整。失敗時にメディア状態・録画通知をJSON保存する。
- 実際のChrome 159での改善は次のActionsで確認する。短尺timestamped MediaRecorderの尺不一致、Supabase DNS、iPhone実機、全体10周監査は未完了。全体No-Go。公開・mainマージなし。

## 2026-12-13 — Q-03 キャンセル済み予約の復元保護

- 基準: `5b1d01f038dd4a369f791670547b9f977bc68c35`。キャンセル済みの予約は素材を再構築せず、保存済みrecipeを保持する。旧interruptedフラグを解除し再予約を防ぐ。完成品を読む経路と有効予約の破損検出は従来のまま。
- 独立模擬試験: 元のloadExportEntries関数と修正案の5ケースを比較し、基準2/5、修正案5/5。実IndexedDBを使う独立試験はブラウザーの環境制限で実行不可。fake-indexeddb使用の回帰3件を追加（未実行）。保存形式・素材削除処理は変更していない。
- 基準コミットのActions #49070983532: FNF入力比較Chromium40/40、WebKit40/40、WebKit永続キュー3/3を実行ログで確認。通常CIのブラウザー回帰と音声終端の専用監査は確認時点で進行中。Supabase検査は失敗継続。
- この候補は独立したコミットとして準備し、基準のCI結果とブランチ先端を照合してからPRへ反映する。候補の全体試験・実機検査・マージ・公開は未実施。

## 2026-12-13 — 録画停止箇所の診断更新（追加対策は試験候補）

- 基準 `5b1d01f038dd4a369f791670547b9f977bc68c35` の音声専用監査 #49070983532 は74成功・2失敗。単体43件成功、FNF比較83件成功（別ジョブ）。0秒/1秒gapのChromium両試験は依然として再生許可ボタンの待機に失敗。
- 失敗artifact 16658243678の両トレースから、loadedmetadata・loadeddata・canplay・seeking・seeked・canplayが発火し、recorder.startとmedia.playは未呼出しであることを確認。終端ではキューがfailed。録画開始フレーム供給は今回の自然発生失敗の解決ではない。
- 両試験の素材取得はRange: bytes=0-にHTTP 200（13726 bytes）。元のMP4はffprobeでH.264/AAC両方1.000000秒、同じ抽出素材のBlob URLをChromium 144.0.7559.96で0.2/0.1/0.7/0.6秒へシークし4/4一致。CIのChrome 159・HTTP配信経路とは異なり原因の確定ではない。
- 元の200応答の試験2件と全出力検査を維持し、206 Range応答の比較1件を追加。イベント時currentTime、duration、seekable、seeking、失敗時のキュー詳細を採取。実ブラウザーでの結果は未確認。製品コード・画質・時間許容値は変更していない。
- Q-03候補 `91db1dc616189821bdd3ccbc32986878f8e25898` の上に診断コミットを準備。基準CIのブラウザー試験は確認時点で継続中。公開不可。

## 2026-12-13 — HTTP Range比較の結果と回帰試験の分離

- 基準 `d189808c4b9e1d30e0dc888e0703df55612e2855` の通常CI #49072899349: 単体64ファイル523/523（recovery-store 18/18）、型検査・Lint・静的/サーバービルド成功。ブラウザー153成功・2失敗・7skip。E2Eは先行失敗により未実行。専用監査 #49072899352 は単体46/46、ブラウザー76成功・2失敗。FNF比較両ブラウザーのジョブ成功。Supabase検査は失敗。
- 追加したHTTP 206・曲間0秒のChromium試験は2.5秒で実出力、音声、尺の既存assertionをすべて通過。元のHTTP 200・曲間0秒/1秒はともに失敗。WebKitの比較試験はPASSだが実エンコードか非対応分岐かはこのログのみでは不明。
- artifact 16659526418内の失敗トレースを直接確認。両ケースで最初の0.2秒シーク後のseekedはcurrentTime=0、seekable=[[0,0]]、duration=1。recorder.start/media.playは未到達。キューはfailed、エラー「素材を読み込めません。接続と形式を確認してください。」。正常な素材のRange非対応応答で指定時刻へ到達できない状態と整合する。録画開始待機の不具合として扱わない。
- 試験を正しいRange応答の正常系（曲間0秒・1秒）とHTTP 200の互換性・安全系（同じ2条件）に分離。正常系は従来の再生許可、実出力、ffprobe/ffmpeg、音声RMS、無音区間検査を維持。さらに両シーク位置0.2/0.1秒を確認。HTTP 200でもシーク成功なら同じ正常系の全検査を要求する。失敗を許容するのは指定位置未到達、seekable範囲外、録画・再生未開始、明示エラー、保存リンクなし、video解放が揃う場合のみ。失敗トレースを残す。
- 製品コード・画質・音質・保存仕様・時刻許容値の変更なし。端末ファイルはBlob URLだがクラウド素材はアクセスURLを使用するため、実クラウドのRange応答は別途確認が必要。現環境Chromium144でHTTP比較の再実行を試みたが、テストドメインへの遷移がERR_BLOCKED_BY_ADMINISTRATORで拒否された。回避せずActionsで検証する。
- Q-03はfake-indexeddbを含むCI単体試験で合格。実機IndexedDB/実クラウド、短尺MediaRecorder、全ブラウザー・E2E、独立10周監査は未完了。今回の試験分離は製品の遠隔素材対応を保証しない。mainマージ・公開なし。

## 2026-12-13 — AV-15 Opus終端回帰試験の証拠強化（候補）

- 基準: `ff0e4d6d6dd9d0e9fd33ce6d3762ed5d36b6d38a`。通常CI #49074849604 は型検査・Lint・単体試験・ビルド成功、確認時点でブラウザー試験進行中。
- 既存 all-versions-opus-tail.spec.ts はコーデックを確認せず、最後20msのRMSのみで終端の音を確認していた。1秒の申告尺とサンプル数があっても、末尾13msの無音がこのRMS検査を通る可能性がある。
- 独立対照試験: 48kHz・660Hz・振幅20000のステレオPCMを作り、FFmpeg/libopus 320kbpsでMP4に格納し復号。正常・末尾13msをゼロ化した音声ともffprobe上1.000000秒、復号48648サンプル。旧20ms RMSは正常0.609916・無音対照0.362634で両方合格。0.988〜0.997秒RMSは正常0.613581・対照0.003206で、閾値0.05なら正常合格/対照拒否。製品のWebCodecsエンコードとは別の合成データ試験であり、製品で13ms欠損が再発した証拠ではない。初回mono320kbpsのFFmpeg実験は非対応で失敗し、製品の出力条件に合わせたステレオで再実行。
- 既存の通常コーデック選択・尺・フレーム数・先頭/末尾20msの検査を保持し、実出力のcodec_nameと0.988〜0.997秒RMSを追加。AAC非対応をテスト内だけで模擬するVP9/Opus fallback試験を別に追加し、実ファイルのvp9/opusを必須にする。ネイティブVP9/Opusまたは必要なAPIがなければ理由付きskip。選択されたコーデックとRMSを証拠添付。ブラウザーでの新規試験は未実行。
- 製品コード、品質設定、時刻許容値、保存仕様は変更しない。候補コミットとして用意し、既存CIと重複しないよう反映を判断する。全体No-Go、mainマージ・公開なし。

## 2026-12-13 — PR #60 残存項目の再検証

- 修正前の PR #60 HEAD は `ff0e4d6d6dd9d0e9fd33ce6d3762ed5d36b6d38a`、main は `f40314ca72369b27a2dd6b83af72fd21869c6d87`。基準版は Git 履歴に保持。main から24コミット先行、29ファイル差分。通常 CI はブラウザー156成功・1失敗・7スキップ、E2E未実行。[基準 CI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49074849604)
- P0-01: 基準の失敗トレースから DOM の差分スナップショットを復元。削除直前から再追加後まで中央は21.050000秒、scrollLeftは1684。削除は反映されて入力欄が10,30に変わる。再追加は Playwright がボタンへクリックを送ったと記録し、クリック後も追加ボタンと10,30が残る。境界のエラー表示も出ていない。軽量素材の音声プレビューは自動で開いていた。再現時に pointerdown/up・click・dblclick・seeking/seeked、ヒット先と中央時刻を記録し、両ブラウザーで各20回を実行するよう監査ジョブを更新。[基準トレース](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49074849604/artifacts/16660517414)
- AV-15: 候補 `ca71a1e` を `597a852` として採用。ローカル Chromium 154 で既定と強制VP9/Opusの2試験が成功。専用監査が両ブラウザーで実行し、実コーデック・復号サンプル数・RMS を添付する。Linux WebKit バイナリー取得は配信元への HTTP 403 により現環境で未実行。[新しい音声監査](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49097464500)
- Next.js: npm の監査で 16.4.2 は中程度のアドバイザリ7件に該当。対応する ESLint 設定とともに修正版16.4.5へ更新（`47ca002`）。更新後の `npm audit --omit=dev` は全深刻度0件。[Next.js アドバイザリ](https://github.com/advisories/GHSA-mfr8-8qww-v76h) [新しい通常CI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49097464507)
- P0-03 / AV-16: GitHub 変数一覧 API はコネクターに HTTP 403。既存 Supabase 管理画面と実アカウントは未確認。管理者が既存プロジェクトを特定し、稼働状態と DNS を確認して、GitHub Settings → Secrets and variables → Actions → Variables の `NEXT_PUBLIC_SUPABASE_URL` と `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` に現行値を設定する。Supabase 側で Email provider・Confirm Email、公開 URL と認証リダイレクト、適用済みマイグレーション、RLS・権限を確認する。クラウド素材の検証には既存 Video API と、既存データに影響しない両権限の監査用アカウントが必要。公開用の auth チェックはそのまま。端末内 ALL VERSIONS はローカルパスコードとブラウザー保存を使用し、クラウド UI のみ別の開発者認可を使用する。[Pages 検査](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49097464490)
- AV-17: 参照 MP4 原本は作業環境とリポジトリ内で見つからず、同一素材での比較は未実施。V4 の既知の近似は周波数特徴量の量子化、Canvas の補間とアンチエイリアス、低解像度ガウスぼかし、対応していない文字のフォント代替（現行は Arimo Latin を同梱）、フェード補間、端数尺、参照 AAC と入力 PCM の差。詳細は [V4 設計記録](docs/video/music-showcase-v4-port.md)。

- P0-01 続報: 失敗時の入力直前と直後の画像・DOM を比較。再追加クリック中、波形が87%から完了に変化してキャンセルボタンが消え、押そうとしたボタンが約65px上へ移動した。Chromium の390×664で追加した回帰試験は基準の配置で68pxの移動を検出して失敗。波形の非同期ステータス・キャンセル・再解析を編集操作の下へ移す修正を `b5e6fcf` に記録。境界時刻の処理と許容値は維持。基準の Chromium 境界試験は20/20成功。修正後の反復は確認中。
- P0-02: Chromium 154 で WebCodecs を無効にし、320×180の合成WAVを用いて timestamped MediaRecorder の出力を採取した。0.5・1・1.5・3・10・30秒と、0.5・1.5秒のスレッド負荷各3回。12本すべて VP9/Opus の両トラックがあり FFmpeg で全体復号できたが、尺が既存の許容値を外れて製品関数が完成ファイルを返した件数は0/12。無負荷指定の0.5秒は映像0.822100・音声0.710042秒、1.5秒は映像2.004500・音声1.921187秒。同時に他の検証プロセスが稼働しており、実機や負荷を制御した環境での値は未確認。時刻の補正案は未確定。
- P0-02 開始待ちの追加修正: native start 通知を最初の録画中フレームまで保留する障害注入では、修正前は新しいフレームが出ず TimeoutError。再生が進んだ時刻のフレームを start 応答待ち中にも供給して循環待ちを解消した。修正後 Chromium 154 では旧4件と新規試験が5/5成功。既存の尺・パケット・トラック検査を維持し、録画からの不正な完成品を返さない。修正後の同じ12条件でも12/12で尺を拒否。0.5秒の映像0.706700・音声0.597854秒、1.5秒の映像1.795533・音声1.709042秒。各測定の並行負荷は同一でないため時間精度の改善量は比較不能。P0-02は未解決。[境界修正時のCI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49098038036) [境界修正時の監査](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49098038045)
- 性能: Chromium 154 で暫定長尺、60秒、12バージョン、同じ音源から2連続予約、1920×1080。合計192.6秒（126.0秒・66.6秒）、ブラウザー全プロセスの合計ピークRSS 784.7 MiB、ページのサンプル最大JSヒープ39.7 MiB。両ファイルの音声・映像60秒、各3600フレーム、Opusの終端RMS 0.5455。FFmpegで全体復号。並行検証負荷があるため前後の性能差・キャッシュ効果の根拠には使わない。フル解像度の各タイトル画像を保持する実装はクラウド暫定経路で確認。端末の暫定経路はタイトルを直接描画する。キューの完成品予算は512 MiB（IndexedDB の容量見積もりは別）。長尺の他条件・メモリ解放・実機は未確定。
- 過去ブランチ: `ci/pr59-stress-check` の WebKit シーク補正はコミットIDの到達性にかかわらず現行の `trim-playback.ts` に再試行上限・旧位置通知対策・ユーザー入力優先として存在する。Canvas復旧監査 `06a7a5d` は到達済み。AV メモリ監査の3ブランチは旧サーバーワーカーの負荷測定と証拠が中心。旧構成の一括取り込みはしていない。

- P0-03 に関連する E2E: 認証フィクスチャを既定Supabaseホスト固定から認証 API パスの照合に変更し、既存プロジェクトURLを更新してもモックが同じ認証フローを検査できるようにした。ログイン・登録の製品処理、公開前の実Supabase検査、既存データは維持。通常パスでは既存 CI 公開設定で静的ビルドし、ブラウザーの4件の認証モックが成功。全 E2E と Pages サブパスは確認中。
- ローカル単体の初回試行は494成功、29失敗（うち14件はローカルループバックの `listen EPERM`）。Next.js更新後の中間HEADでは GitHub Actions の型検査、Lint、全単体、静的・サーバービルドが成功。ローカル静的・サーバービルドは子プロセスを実行できる環境で再試行して成功。[録画修正後の通常CI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49098240483) [録画修正後の専用監査](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49098240493)

### 追加実測と保存前の Opus 検査

- P0-01: 修正後のローカル Chromium は解析完了時のレイアウト20/20、境界の追加・移動・削除・再開20/20。WebKitはActionsへ委ねる。[Chrome・WebKitの通常CI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49098538174) [音声・境界反復監査](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49098538187)
- P0-02: 0.5秒素材の復号PCMは0.40秒、1.5秒素材は1.42秒。開始100msを周波数で識別した対照では先頭が欠け、最終停止前のpauseを省く比較でも同じPCM長だったため省略案は不採用。別の回帰試験で、Opus実パケット0.8秒をコンテナ上だけ1秒にしたMP4が従来の保存前検査を通ることを確認。録画フォールバックでは既存のTOC解析で圧縮パケットの総サンプル数を照合し、既存の許容値を満たせない完成品を拒否する（`c9469d7`）。変更後、正常ファイルと不正ファイルを含む関連単体33/33。自然発生する録画時間のズレや非Opusの復号精度は未解決。
- P0-02 追加対照: 現行の同時開始では素材の playing が録画 start 通知より77〜92ms先行し、通知時には素材が約59〜69ms進んでいた。録画 start を待ってから再生する対照では復号PCMが伸びたが、静止リードインやトラックの尺不一致が残り全件拒否したため採用しない。0.5秒の負荷あり録画は一度、映像0.549100秒・音声0.493125秒の申告尺と生のOpusパケット0.48秒で検証を通ったが、OpusHeadのpre-skipが0.08秒で実復号は0.40秒だった。保存前のサンプル照合からpre-skipを差し引き、この実録画ファイルと合成対照で拒否を確認。正常な1秒のOpusは引き続き成功。既存の許容値を変更していない。
- 長尺3分、12バージョン、1080p60×2連続は合計536.0秒、ブラウザーのRSS合計ピーク805.0 MiB。2本とも映像・音声180秒、10,800フレーム、Opus終端RMS 0.5455。参照レイアウト長尺6秒・V4縦型3秒・V4個別横型3秒を連続予約し、56.7秒、RSS合計ピーク756.9 MiB。全出力60fps・48kHzステレオ・VP9/Opus、FFmpeg全体復号。合成素材を使用し、実参照との比較は未実施。
- 30秒のジョブを15%でキャンセルすると約41.5msで実行枠が解放され、RSS合計は761.4から495.1 MiBへ低下（2秒後）。96kHzステレオ5分・115,200,102バイトのWAVは入力から約423msで読み込み、プレビューと解析はユーザー操作待ち。いずれもLinux Chromiumでの1回の測定。
- 模擬クラウドで12バージョンを同条件で再構築。キャッシュ共有でカバー要求1→0回、タイトル画像要求12→0回、出力RGBAのハッシュは12フレームすべて一致。独立した再構築時の処理時間が同等だったため、速度改善量は未確定。クラウド暫定レイアウトの全サイズoverlay保持には変更を加えていない。

- 専用監査では追加した実ファイル単体試験が、FFmpegの導入より先に実行されて `spawnSync ffmpeg ENOENT` になった。FFmpegとffprobeの準備を単体試験より前に移し、ブラウザー準備済みのときだけ各監査を実行する。OpusのJSONと境界の失敗トレースは別の結果領域に保存する。[失敗実行](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49099913285/job/151035438220)

### iPhone 実機確認手順

1. 対象 SHA を確認できる HTTPS の検証環境を Safari で開く。Developer Studio の端末ロックを解除し、ALL VERSIONS を開く。検証用素材を使用し、普段の Safari データは保持する。機種、iOS、空き容量、出力条件と結果を記録する。
2. 音源を取り込み、プレビューの読み込み前と読み込み後に Version 境界を3本追加する。中央付近に指で移動し、近接した境界の削除と同じ位置への再追加、切り取りパネルの閉じ開き、時刻とバージョン名の保持を確認する。
3. 長尺・縦型・個別横型を連続予約する。0秒ギャップ、タイトルとタイマー、カバーとぼかし、104本スペクトラム、フェード、曲間と音声終端を確認する。短尺は0.5・1・1.5・3・10・30秒、長尺は1・3・5分。保存した MP4 を Photos で最後まで再生し、別途 ffprobe/FFmpeg で解像度、60fps、48kHzステレオ、両トラックの尺、フレームと復号音声を保存する。
4. 予約直後、処理中、キャンセル直後に個別にリロードする。キャンセル済みの予約、再開要求、並び順、一度だけの実行、完成品の復元と再保存、失敗後の再試行を確認する。画面ロックとバックグラウンドへ移動した後も同じ観点を確認する。共有のキャンセル後に完成ファイルが残ることと、保存を確認してから明示的に整理できることを確認する。
5. 検証環境を2タブで開き、片方で予約処理中に他方から復元を試す。古いタブを前面に戻し、保存済みデータの上書きや二重実行がないことを確認する。空き容量不足、IndexedDB書き込み拒否、破損素材は隔離した試験データと障害注入を使い、既存の完成品が残ることを確認する。
6. クラウド復旧後、監査用アカウントで署名 URL の206、Content-Range と CORS、期限切れと再試行、別アカウントへの切り替え、クラウド素材からの書き出しと復元を確認する。証拠には HTTP 状態とヘッダー項目だけを記録し、署名 URL と認証情報は記録しない。

実機、実クラウド、実参照との比較は未実施。判定は **NO-GO**。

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

## 2026-12-13 — 残存修正 1/3：Version境界の再追加（Buffy / Freebuff）

- 対象範囲: 第1部のみ。PR #60（`fix/av-followup-20261213`、基準 HEAD `6c83efc`、base main `f40314c`）。既存のDraft PRを再利用し、mainへのマージは行わない。
- 報告された失敗: `server/tests/browser/track-boundaries.spec.ts` の削除後再追加で、期待 `10,21.05,30`、実際 `10,30`。WebKitで発生。
- 原因: 追加・削除は同じボタンで、中央プレイヘッドから120ms以内の既存境界を削除、それ以外は追加する。失敗時は**波形解析の完了**で「波形解析をキャンセル」ボタンが消え、その上にあった解析メッセージと合わせて追加ボタンが約65px上へ移動していた。WebKitはmousedownとmouseupの対象が変わるとclickを発火しないため、Playwrightはクリックを送ったがReactのonClickは呼ばれず、入力欄もエラー表示も変わらなかった。Chromiumの390×664でも同じ移動を再現できた。
- 修正: 既にPR #60内の `b5e6fcf`（Keep timeline controls fixed when waveform analysis completes）で、解析メッセージ・キャンセル・再解析・詳細状態をタイムラインの下へ移し、編集操作の位置を固定済み。今回の調査で追加のコード修正は不要と確認した。`LocalTimeline` のプレイヘッド（`centerTime`・`cursorSeek`）、`Timeline` のスクロール・タッチドラッグ・`onMarkerEdit`、`LocalVideoTool` の `onMarkerAdd`/`onMarkerDelete`/保存更新に、追加・削除の状態を失う競合は見つからなかった。
- 検証（実行したもの）:
  - ローカル Chromium 156.0.8078.4: `track-boundaries --grep "three direct boundaries" --project=chromium --repeat-each=20 --retries=0` は **20/20 成功**（各7〜11秒、合計4.2分）。
  - 既存の回帰試験「finishing waveform analysis keeps the Version boundary action in place」（390×664）を維持。
  - CI [49100188252](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49100188252) の step 10「Repeat the direct boundary workflow on Chromium and WebKit」は基準 HEAD `6c83efc` で成功（両ブラウザー各20回）。同runのstep 12（広範なブラウザー試験）は失敗しているが、ログは認証が必要で取得できず、失敗した試験名は未確定。
  - 本記録コミット `90cea6a`（コード差分なし）でも音声監査 [49113966445](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49113966445) を再実行し、step 10（Chromium/WebKit 20回反復）と step 12（広範なブラウザー試験）が成功。前回の step 12 失敗は今回再現しなかった。
- 未確認・残存:
  - このVMではWebKitを実行できない（GTK/GStreamer/EGLのシステムライブラリが無く、root権限も無い）。WebKitの20回はCIの結果のみを根拠とする。
  - 実機iPhone Safariでの20回反復、波形解析と同時操作の実機確認は未実施。
  - CI step 12の失敗内容、全体E2E、Supabase、MediaRecorderは今回の範囲外／未確認。公開・mainマージは第3部完了まで行わない。
- 判定: 第1部は **PASS（ローカルChromium 20/20、CI Chromium/WebKit 各20/20）**。実機WebKitは未確認。全体はNo-Goのまま。

## 2026-12-13 — 残存修正 2/3：音声終端・品質・性能・予約復元（Buffy / Freebuff）

- 対象範囲: 第2部のみ。PR #60（`fix/av-followup-20261213`、base main `f40314c`）を継続使用。開始時 HEAD は `1685ff2`、PR は open・Draft・mergeable true。mainへのマージ・公開は行わない。
- 開始時 CI: `1685ff2` の CI [49116413538](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49116413538) 成功、音声監査 [49116413385](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49116413385) 成功。Pages [49116413422](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49116413422) は step 5「Verify Supabase before publishing」で失敗（第3部の範囲）。

### 1. AV-15 音声終端（VP9/Opus）

- 候補 `ca71a1e8f242e56ae754124dc98c3f66132683de` は既に `597a852` として HEAD に取り込み済み。`git diff ca71a1e HEAD -- server/tests/browser/all-versions-opus-tail.spec.ts` は差分なし。追加の取り込みは不要だった。
- 証拠を list レポーターのログにも残すため、添付と同じ値（codec、streams、復号サンプル数、3つのRMS）を `console.log` で1行出力する処理を試験へ追加した。検査内容・許容値・skip条件は変更していない。
- ローカル Chromium 156.0.8078.4（Chrome for Testing、H.264/AAC 同梱なし）で2件とも成功。**既定選択も強制VP9/Opusも実出力は vp9/opus**。映像 1.000000秒・60フレーム、音声 1.000000秒、復号 48,000 サンプル（48kHz）、0.988〜0.997秒の RMS は 0.61204（閾値 0.05）、先頭 RMS 0.60919、末尾20ms RMS 0.60905。13msの音声不足は再現しなかった。
- 既存の AAC 終端・時間精度検査は維持。CI（ブランド版 Chrome と WebKit）でも同じ2件が実行され、監査 [49116413385](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49116413385) の step 7 が成功している。WebKit 側の実値をローカルで取得できない理由は第1部と同じ（システムライブラリ不足、root権限なし）。

### 2. 映像・音声品質

- ローカル Chromium でバッチB（形式・レイアウト）27/27 成功、4.9分。対象: `all-versions-local-layout`（表紙・中央タイトル帯・バージョンタイマー、1080×1920 縦型と 1920×1080 個別横型、V4 の104本スペクトラム `bars` 長 104、フェードアウト2秒、実1080p60 MP4の全PCM復号）、`all-versions-resilience`（表紙の遅延読み込み、390px画面、背景ぼかし・表紙切替後の残留なし・読み込み中断）、`provisional-artwork`（表紙の平坦化と背景画素）、`local-timed-encode`（元時計どおりのMP4、切り取り音声、一意なフレーム時刻）、`local-encode`（曲間0秒と1秒、HTTP 206/200の比較、尺不一致の拒否）、`local-audio-eof`（112.128秒のMP3と短MP4、サンプル連続性）、`local-canvas-resilience`（4曲連結と1.5秒ギャップ3か所、21%/85%の描画復旧）、`timeline-queue`（再生・スクロール・トリミング、3件自動実行、キャンセル時のメディア解放）、`fnf-showcase`、`all-versions`。
- 全出力で 60fps・48kHzステレオ・VP9/Opus を ffprobe/FFmpeg で確認し、映像・音声の尺とフレーム数（1800/3600/10800/18000）を照合した。フレームの欠落・重複は `local-timed-encode` の一意な時刻検査と、単体の「muxed frame grid」検査で扱う。
- プレビューと完成品の一致は、プレビュー用に構築したレイアウト（表紙・タイトル・タイマー・スペクトラム）と書き出しジョブが同じ `buildLocalJobs` の出力を使うことを既存試験で確認した範囲。画素単位の全フレーム比較は未実施。
- 参照動画との比較は、参照MP4原本が無いため引き続き未実施（第1部の記録どおり）。

### 3. 性能・メモリ

- `scripts/benchmark-all-versions.mjs` に `AX_BENCHMARK_SECONDS`（1〜300秒）と `AX_BENCHMARK_VERSIONS`（1〜24）を追加。既定値は従来どおり30秒・3バージョン。尺・フレーム数の既存検査は同じ値から計算する。
- 1920×1080・60fps・48kHzステレオ、合成WAV、表紙は64px。すべて出力の尺・フレーム数・音声終端RMSを ffprobe/FFmpeg で検証済み。

| 条件 | 合計時間 | 1件あたり | ピークJSヒープ | ブラウザープロセスRSS合計 |
| --- | --- | --- | --- | --- |
| 60秒・3バージョン・2連続予約 | 80.6秒 | 40.4秒 / 40.2秒 | 52.1 MiB | 3070.1 MiB |
| 60秒・12バージョン・1件 | 41.0秒 | 41.0秒 | 50.5 MiB | 3122.7 MiB |
| 180秒・3バージョン・1件 | 121.7秒 | 121.7秒 | 73.4 MiB | 3205.4 MiB |
| 300秒・3バージョン・1件 | 207.5秒 | 207.5秒 | 88.1 MiB | 3186.6 MiB |

- 12バージョンでも1件の処理時間は3バージョンとほぼ同じ（41.0秒）。表紙・タイトル画像のキャッシュがバージョン数に比例して増えないことと整合する。ただしキャッシュヒット回数はこの測定では採取していない。
- 60秒・180秒・300秒の出力はすべて映像・音声とも指定尺、3600/10800/18000フレーム、音声終端RMS 0.5455、FFmpeg全体復号成功。
- ピークRSS合計が約3.1〜3.2 GiBと大きいのは、ソフトウェア描画のヘッドレスChromeでGPU・描画・複数レンダラーを含む全プロセスの合計を取っているため。第1部で記録した784.7 MiB（30秒・別測定条件）とは条件が違うので単純比較しない。**修正前後の比較は、製品コードを変更していないため実施していない。**
- キャンセル後の解放は `timeline-queue`「running cancellation releases media before next job」で確認済み。100件のプレビュー中断時のフォント読み込み共有と後片付け、表紙画像スワップの解放は `all-versions-local-layout` の既存2件で成功。

### 4. 予約・保存復元

- バッチC（復元・キュー・録画・端末取り込み・トリミング）33/33 成功、5.0分。対象: `recovery`（IndexedDB オープン停止時の安全な再試行、MP3とiOS選択、ネイティブデコーダーの解放、音声のみ再生、FNF編集、永続キューの再開と保存確認前の保持、新セッションがアーカイブを読まないこと、リース更新中のリロード、モバイル並び替え、保存コミット前は成功を報告しないこと、1予約で全曲・短尺・各バージョンを保持、Arimo停止時）、`cloud-local-recovery`（リロード後の再構築と再アクセス）、`recorder-resilience`（MediaRecorderの遷移順と後片付け）、`developer-entry`、`trim-handles`。Q-01〜Q-03 の既存修正はそのまま維持し、コード変更なし。

### 単体・型検査

- `npm run typecheck` 成功。単体は63/64ファイル成功、`tests/video/local-output.test.ts` の2件だけ失敗。原因は新しいFFmpeg（N-129944）が作るAACで、パケット終端が 1.002667秒（映像 1.000000秒）になり既存の1ms許容を外れるため。同じ HEAD のCI（UbuntuのFFmpeg）ではこのファイルを含む単体が成功している。**許容値や検査は変更していない。**
- ローカルChromiumの結果は、Chrome for Testing が H.264/AAC を持たないため、既定コーデック経路も実際には VP9/Opus になる。AAC固有の確認はCIの結果を根拠とする。

### 未確認・残存

- WebKit の実機・ローカル実行、実機iPhone Safari、IndexedDBの実障害・容量不足・複数タブ同時操作、実クラウドのRange/CORS/署名URL、参照動画との画素比較、全フレームのプレビュー一致比較は未実施（モックと障害注入の範囲）。
- すべてソフトウェア描画のヘッドレス環境の測定。実機の処理時間・メモリ・発熱は未確認。
- Push 後の CI: `4d9be07` の CI [49176956705](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49176956705) 成功、音声監査 [49176956695](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49176956695) 成功（対象ジョブとFNF比較のChromium・WebKit両方）。Pages [49176956700](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49176956700) は第3部の `Verify Supabase before publishing` で失敗。
- 判定: 第2部は **PASS（ローカルChromiumのブラウザー試験62件成功、うち音声終端2件、品質27件、復元33件。CIの音声監査とCIは成功）**。実機とWebKitの実値は未確認のため全体はNo-Goのまま、mainへのマージは行わない。

## 残存修正の再開 — CI結果と失敗証拠の保持

- PR #60 の最新基準 `17234b1` は通常CI成功。型検査・Lint・静的／サーバービルド、単体524/524、両ブラウザー計162成功・8スキップ、通常パスと `/axfluxo/` のE2E各124/124。[通常CI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49180555829)
- 同HEADの専用監査は成功。単体50/50、AV-15 4/4、境界操作はChromiumとWebKit各20/20、広範囲は87成功・5スキップ、4音源4/4、WebKit Canvas復旧とリース更新後の復元は各10/10。FNFのChromium・WebKit比較ジョブも成功。[専用監査](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49180555825)
- 旧HEAD `6c83efc` の専用監査で一度失敗したのは、Chromiumの `all: touch edits endpoints, snaps, preserves order and retains trim during editing` の最初の縮小タップ（53.3 px/秒を期待、実際80.0 px/秒）。最新の専用監査と通常CIでは成功。後続ステップが同じPlaywright出力先を初期化し、旧runのトレースが消えたため原因は未確定。専用監査の各ステップに個別出力先を割り当て、失敗時に全ステップの証拠を回収する。製品の縮小処理や試験の合格条件は触れていない。[旧run失敗ログ](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49100188252/job/151036368263)
- 他のローカル試験終了後にも短尺MediaRecorderを再測定。0.5秒素材の音声0.440063秒、1.5秒素材の音声1.409146秒。計12件で完成ファイルを拒否し、うち3件では尺検査に続くOpusサンプル照合で欠損を検出。精度の安定化は未解決。
- Pagesは引き続きSupabaseの `ENOTFOUND`。実クラウドのRange、実参照動画の比較、iPhone実機はいずれも未検証。**全体NO-GO、Draft維持。** [Pages検査](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/49180555928)


## 2026-12-18 — P0 playback acknowledgement timeout

- 基準: `b69c9c84d97f3e08a3634db6582bd24b4031183d`、local-encode.ts blob `4921b41b8262e8412062a6ae4c28315f809a8e24`。native play() が未解決の場合に停止し続ける経路を静的確認。
- 初回とユーザー操作後の play() 応答に30秒期限を追加。ユーザーが操作するまでの待機は従来どおり。重複タップを抑制し、成功・失敗・中断時にタイマーとリスナーを解放。既存recordLocal finallyによる素材・録画解放を維持。
- 回帰4件を追加。CI・実機未確認。品質許容値、WebCodecs、保存形式は変更なし。mainマージ・公開なし。


## 2026-12-23 — PR #60 isolated iPhone preview

- 基準 `725ba859ac764fc5c6f686c0b10ae2037873006b` の通常CI #50299348586 と音声監査 #50299348515 は成功。Pages失敗、旧プレビューはskip。
- 同一リポジトリのPR #60と固定ブランチを既存許可条件へ追加。PR #48の条件も維持。成果物名とHTML表示をPR番号に対応。読み取り権限、認証設定なしのビルド、7日保持、公開なしを維持。
- 新規CI・成果物・HTTPSホスティング・実機は未確認。製品コード変更なし、mainマージなし。


## 2026-12-23 — Native recorder precision reproduction

- 基準 `4bc2fd614d42b2e17b7a49db87adf709d63df6da`。過去の12/12拒否を再現する専用ブラウザー監査を追加。0.5/1/1.5/3/10/30秒、48kHz stereo WAV、先頭100ms別周波数、WebCodecs無効、録画・再生イベント、復号PCM長・先頭末尾RMSを検査。失敗を成功扱いしない。単独ワーカーで実行し診断を保存。
- 製品の同期処理・許容値は未変更。監査実行結果待ち。根本修正未完了、mainマージ・公開なし。


## 2026-12-25: playback race and publication safety
- Baseline 57f293827e84b14c5ffd43d1a8519432e23cfbdd. Playback timeout/abort pauses only the current attempt; late completion cannot pause a newer attempt. Gesture wait checks cancellation after listener registration.
- Added regression assertions for late completion and superseding playback. Tests pending CI.
- Pages requires explicit Supabase variables; existing live authentication check unchanged. DNS/configuration recovery remains unverified.
- CI now gates high/critical production dependency advisories. Next.js upgrade pending registry-generated lockfile; no fabricated integrity values.
- Native recorder precision, OPFS, physical iPhone, final audit and publication remain open. No validator or FNF-specific changes.

## ALL VERSIONS 第1回 — OPFS 出力と予約復元（2026-12-26）

- 対象は Draft PR #60 の `fix/av-followup-20261213`。作業開始時の GitHub PR HEAD と取得したブランチは `8968fe8820e239e7aefc21f9e5545dceb4e14b7a`。実装・検証コードの HEAD は `10169ca6baa8fc01b34d896772963f2e9a3ed458`（この記録は後続コミット）。
- 実装ファイルは `src/services/video/{opfs-output,local-timed-encode,local-encode,local-encode-diagnostics,local-export-runtime,export-queue,recovery-store}.ts` と `src/features/video-common/ExportDock.tsx`。検証ファイルは `tests/video/opfs-output.test.ts`、`server/tests/browser/local-opfs-output.spec.ts`、`scripts/benchmark-all-versions.mjs`。依存関係とロックファイルは元の構成を使用。

### 原因と実装

- 旧経路では生成済み MP4 の Blob 断片を全尺分保持していた。完了時に結合した Blob を、検査後に IndexedDB の 4 MiB チャンクとして再読込・保存していた。復元もチャンク全体を読み込んで Blob を復元する。タイムスタンプ経路と MediaRecorder 経路の RAM 出力は従来どおり1件256 MiB。共有キューは12件、完成出力合計512 MiB、次の1件分の予約256 MiB。OPFS では現在のキュー残枠を1件の最大値として適用し、ブラウザーの実際のクォータ失敗も扱う。300秒はベンチマーク入力上限と一部テストの実行時間、クラウド側のURL／leaseに現れる。端末内タイムスタンプ経路の尺上限としては使っていない。休憩は処理尺600秒ごとに240秒。
- Mediabunny **1.65.1** の配布型定義と `target.ts`・`output.ts`・`media-source.ts`・`isobmff-muxer.ts` を確認。通常の MP4 を `fastStart: false` のまま mux し、メディアデータをチャンクごとにフラッシュする。`StreamTargetChunk.position` を `FileSystemWritableFileStream.write` の位置指定に使い、mdat サイズの追記修正にも対応する。
- `StreamTarget` の非チャンクモードは `writer.desiredSize` と `writer.ready` を各書き込み前に確認する。書き込み完了まで次の書き込みを待たせ、キュー投入から完了までのデータ量を16 MiBで制限・計測する。これは OPFS の書き込み先に渡されたデータの上限。ネイティブエンコーダー、muxer の作業データ、Canvas、入力素材は別途メモリを使う。`Output.finalize()` に続いて close 成功と OPFS File のサイズを確認し、同じ File を既存の映像・音声検証へ渡す。
- `Output.cancel()` はターゲットを close するため、アプリ側で先にネイティブライターを abort し、進行中の処理が終わってからアプリ専用領域の一時ファイルを削除する。ファイル作成・書き込み・クォータ・close・finalize の失敗は出力失敗として通知する。対応 API がない場合や WebKit が OPFS ルートへのアクセスを拒む場合は RAM 経路を使う。ファイル作成や書き込みを開始した後の障害とクォータ超過はエラーとして扱う。既存の visibilitychange 中断、再読み込み時の予約再試行、IndexedDB lease を使う。
- ファイルごとの UUID とページ寿命の共有 Web Lock で、生成・検証・保存待ち・再保存中の参照を保護する。検査後は既存 lease で完成行に OPFS の名前とサイズだけを保存する。従来の Blob・Blobメタデータ・チャンク形式の行も読み込む。保存確認後にキューから外したファイルは、別タブも含めファイルを参照するページが終了した後、次回の制作画面開始時に回収できる。掃除はアプリ専用ディレクトリ内の UUID 形式の MP4 に限り、排他 Web Lock と IndexedDB の最新参照を照合する。

### 検証

- 修正前の全 Vitest は528件合格・既存のクラウド派生生成 VFR ケース1件が20秒でタイムアウト。初回 OPFS 実装の全 Vitest は538件合格。既存テストの削除、スキップ、許容値緩和は行っていない。
- Chromium 実ブラウザーで OPFSの保存・復元・複数タブ・孤立削除、ALL VERSIONS のレイアウト／V4、FNF SHOWCASE の既存動作を検証した（計7件合格）。
- 初回の [iPhone preview ワークフロー](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/51881819422) で WebKit の既存 ALL VERSIONS 書き出し試験が1件失敗した。トレースに OPFS の作成失敗と掃除時の `UnknownError` があり、同ワークフローの修正前実行は成功していた。OPFS ルートにアクセスできない場合の RAM 互換経路を追加した。
- 初回の [Native recorder precision audit](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/51881819402) の6件は MediaRecorder の尺とサンプル検証で失敗。修正前の同ワークフローも失敗しており、今回の対象はタイムスタンプ付き WebCodecs 出力。[Pages](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/51881819405) は本番 Supabase 設定の検査で停止。
- 互換修正後の関連 Vitest は53件合格。型検査と lint も通過。Chromium の OPFS 復元・競合ケースを再実行し合格。[互換修正後の iPhone preview](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/51906627316) は WebKit／Chromium で8件合格し、以前失敗した ALL VERSIONS の書き出しと保存も確認した。WebKit での長尺 OPFS 経路と iPhone 実機は未確認。

### Chromium 実測

Chromium 156.0.8078.79（Linux）、既存ベンチマークの合成素材・3バージョン・1予約、1920×1080、60fps、48kHzステレオ、VP9/Opus。RAM は同じコード上の従来ストレージ経路、OPFS は書き込み経路のみ切替。尺、フレーム数と音声終端は既存のパケット検証に加えて ffprobe と FFmpeg で検査。生成時間はエンコード・mux・検査の完了まで。壁時計時間は同時実行の検証負荷に左右される。JS ヒープは100 ms間隔、RSS は CDP で取得できた複数プロセスの合計を250 ms間隔で観測した値。ストレージ使用は Chromium の origin 推定値。比較は出力生成時点の値で、RAM 経路の IndexedDB への永続化は含めていない。

| 尺 | 経路 | 生成秒 | 出力バイト | 最大未処理バイト | JSヒープ最大バイト | RSS合計最大MiB | ストレージ使用バイト | 映像／音声秒・フレーム |
| --: | --- | --: | --: | --: | --: | --: | --: | --- |
| 60 | RAM | 56.08 | 4,285,143 | 未計測 | 48,130,861 | 805.5 | 0 | 60／60・3,600 |
| 60 | OPFS | 121.48 | 4,285,143 | 96,562 | 41,195,469 | 801.3 | 4,285,563 | 60／60・3,600 |
| 180 | RAM | 497.31 | 12,271,999 | 未計測 | 65,756,732 | 840.0 | 0 | 180／180・10,800 |
| 180 | OPFS | 149.21 | 12,271,999 | 96,562 | 66,397,013 | 840.3 | 12,272,419 | 180／180・10,800 |
| 300 | RAM | 173.95 | 20,258,819 | 未計測 | 91,827,912 | 843.8 | 0 | 300／300・18,000 |
| 300 | OPFS | 217.82 | 20,258,819 | 138850 | 84,655,875 | 843.4 | 20,259,239 | 300／300・18,000 |

- 完走した各出力の FFmpeg 全編復号は成功し、末尾の音声 RMS は0.54548。
- 12秒素材を15%でキャンセル。RAM は23.2 ms、OPFS は66.9 msで実行枠を解放した。OPFS の最大未処理は51,037バイト。2秒後の RSS 合計は RAM 519.6 MiB／OPFS 521.8 MiB、JSヒープは29,997,555／29,127,227バイト。両経路とも一時ファイル0件。ストレージ推定は0／194バイト。

### 残課題と第2回への引き継ぎ

- iPhone Safari 実機の 1・3・5 分、長尺 AVC/AAC、端末のメモリ・空き容量とクォータ挙動、Files／写真アプリへの保存と再生、画面ロックからの復元は未確認。Cloud では Playwright WebKit 27.2 の配布先が HTTP 403 で取得できなかった。OPFS の FileSystemWritableFileStream と Web Locks の対応を端末の OS ごとに確認する。
- 256 MiB 超の実素材と512 MiBに近い連続予約、保存確認後のファイル回収を実機で確認する。合成素材は出力ビットレートが低く、今回の長尺試験から高エントロピー素材のメモリや容量を推定できない。長時間・高解像度のメモリには、出力以外に Canvas やネイティブコーデックも含まれる。
- 統合前に V4 の描画、縦型・個別横型の予約、FNF SHOWCASES を再確認する。Draft のまま第2回へ引き継ぐ。

## ALL VERSIONS 第2回 — 精密エンコードと音声欠損（2026-12-28）

- Draft PR #60 の開始 HEAD は `f920298882d8a0dc52e5f10fd264d896d154997b`。実装・検証コードの終了 HEAD は `71321325815df0560a21373664337f4536cc0d67`（この記録は後続コミット）。Mediabunny は 1.65.1、追加依存なし。
- 変更範囲は `src/services/video/{all-versions-short,cloud-local-job,local-project,local-encode,local-output,local-timed-encode}.ts`、`src/features/{video-common/LocalExport,all-versions/AllVersionsEditor,developer/LocalVideoTool}.tsx`、`server/tests/browser/{all-versions-opus-tail,local-timed-encode,native-recorder-precision}.spec.ts`。

### 再現と原因

Chromium で強制 MediaRecorder の監査を修正前と診断追加後に実行し、両方で0.5・1・1.5・3・10・30秒の6件が失敗した。下表は診断追加後の別実行で、既存の検証が拒否した生録画を FFprobe と FFmpeg で調べた値。PCM はチャンネルあたりのサンプル数。Opus pre-skip は全件3,840サンプル。

| 指定秒 | 映像秒 | 音声秒 | 復号 PCM サンプル | start 呼出→イベント ms | play 完了→start イベント ms |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0.5 | 0.589233 | 0.510021 | 19,200 | 105.1 | 103.4 |
| 1 | 1.156733 | 1.031250 | 42,240 | 88.1 | 77.2 |
| 1.5 | 1.584100 | 1.517167 | 68,160 | 77.3 | 74.6 |
| 3 | 3.617033 | 3.530292 | 140,160 | 170.3 | 162.7 |
| 10 | 10.612600 | 10.490187 | 474,240 | 77.6 | 75.5 |
| 30 | 33.299400 | 33.214062 | 1,433,280 | 53.6 | 47.5 |

- 再生 promise が録画開始イベントより先に完了し、コンテナの尺と実際のPCMサンプル数にも差があった。複数曲の既存経路は `playForEncode` の後で recorder の resume を待つ構造で、録画が再開する前に素材時計が進み得る。単曲の再現だけで各曲の欠損量は特定できない。休憩をまたぐ連続収録と native AVC/AAC の遅延は今回のローカル録画監査では未計測。映像・音声の全パケットと再生・録画の時刻は監査アーティファクトに添付する。JSON出力の再実行では同順の映像パケット数は28／60／91／183／615／1834、最終PTSは0.495700／0.994067／1.482500／2.971100／9.972733／29.969833秒で、規定の60fpsグリッドを保証できない。

### 修正

- 修正前はフル動画と旧形式ショートが `timestamped: true` のみで、WebCodecs API が欠けると MediaRecorder に入った。修正後は `requireTimedMp4: true` をそれらの作成・復元とクラウド素材の端末内ジョブに設定。V4 の縦型・個別横型は既存の必須設定を使用。実行時に必要 API と対象寸法・60fps・ビットレートで AVC/AAC、次いで VP9/Opus の対応を照会し、両組が使えなければ完成ファイルを公開せずにエラーを伝える。Web Audio のジェスチャー処理と `awaitPlayback` の所有権・中断対策は FNF の経路で引き続き使用。
- Mediabunny Input と既存 `timedAudio` から48kHzステレオのPCMを逐次供給し、AudioSampleSource、EncodedAudioPacketSource、VideoSampleSource、Output で多重化する。曲間は各回48kHzの整数サンプル数に変換し、素材の丸めと分離した。Opus は最初のネイティブ PTS を基準にしていた箇所を OpusHead の pre-skip に変更。ヘッダーなしの場合は Mediabunny の dOps と同じ312サンプルを使用する。以降のパケット長は TOC を使用。生成時の Opus サンプル数検査を精密経路にも適用し、AAC のステレオ・インパルス較正、1msの尺検査、全フレームグリッド検査を維持した。欠損を補う処理は追加していない。証明済み素材EOFの既存有界補正は別処理として維持。
- 第1回の StreamTarget、OPFS 所有権、保存・予約復元、RAM 256MiB上限を使用。FNF のレシピと legacy recorder の生成経路を維持。
- 1.65.1 の型定義と実装で CustomVideoEncoder／CustomAudioEncoder／registerEncoder および EncodedVideoPacketSource の契約を確認。登録 API は欠けたコーデックの実装を提供するものではない。MediaRecorder映像専用の再多重化は欠落フレームを修復できず、60fpsを実証できていないため見送った。WASM と外部エンコーダーは 1080p60・iPhone の負荷と互換性を実証できておらず採用していない。

### 検証と引き継ぎ

- 型検査と lint は通過。全 Vitest 541件、関連 Vitest 66件が合格。別々の出力先で Chromium の最終回帰11件が合格。初回の並行ブラウザー実行で共有トレースディレクトリに ENOENT が出たため出力先を分離して再実行した。
- Chromium の VP9/Opus は0.5・1・1.5・3・10・30秒で、冒頭の左右880／1100Hzと、終端の左右660／440Hzを復号PCMから検出した。各尺は30／60／90／180／600／1800フレーム。pre-skip は312サンプル。ローカル FFmpeg が返した PCM は各指定尺より648サンプル多く、コンテナ上の提示尺は指定尺と一致した。2曲・4曲を曲間0秒と1秒で生成し、32／44.1／48kHzのトリミング素材、各境界前後の周波数、フェード、全映像PTS、音声パケット連続性を確認した。
- Chromium で音声区間処理、描画、MP4確定への進入時に中断し、OPFS ファイル数が中断前の値に戻ることを確認。書き込み・finalize失敗、保存、再読み込み、複数タブは第1回のテストを再実行した。
- Chromium の音声EOF監査の単体ケースで112.128秒 MP3 の出力を確認。4本の長尺 MP3 と指定曲間、4本連結の連続書き出しと Canvas 障害復帰も確認した。
- 監査の [CI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52202465999)、[音声EOF](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52202466017)、[Native recorder](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52202465998)、[iPhone preview](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52202466018)。
- GitHub Actions の iPhone preview は WebKit／Chromium で10件合格。音声EOF監査はコード・Vitest・両ブラウザーのコーデック／末尾マーカー工程が通過し、反復工程は記録時点で実行中。Native recorder は6件失敗・6件は既存のネイティブ機能非対応条件でスキップ。全CIのブラウザー工程は記録時点で実行中。Pages は今回の実行でも本番 Supabase 設定の検査で停止。ローカル Chromium は AAC 非対応で、WebKit の実機と WebKit 上の OPFS 長尺は未確認。
- 精密 API／コーデックのない環境で ALL VERSIONS の従来互換書き出しは安全停止する。Native recorder の6件は未解決で、互換範囲をさらに広げる場合は、同精度を満たす代替とユーザー承認が必要。端末の Safari バージョンだけでは可否を保証できない。
- 第3回へ iPhone Safari 実機の1080p60 AVC/AAC・Files／写真保存、WebKit 長尺 OPFS、256MiB超と512MiB近傍の予約、保存後の回収、Supabase Pages 設定、独立10周監査を引き継ぐ。

## ALL VERSIONS 第3回 — 最終統合と公開判定（2026-12-29）

### 対象と開始時の状態

- Draft PR #60 の開始 HEAD は `1f71c951ea4ce1c5c9d52051e5a18200dbfafbc8`。実装・試験コードの終了 HEAD は `b88299d5bf176f426b075f9765570a1b57e912f9`。追加の競合回帰は `248a4f21eef16f6cfb67869640fe34d3ec2793d2`（この記録は後続コミット）。変更は17ファイル。主要な差分は保存回収 `9055053`、診断 `fdd78a7`、検証 `e37d43a`・`ade13fc` と後続の小変更。全変更ファイルと修正前後のコードは `git diff 1f71c95 HEAD` で追跡できる。
- 第2回記載の [CI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52202465999) は後続コミットでキャンセル。[EOF監査](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52202466017) の対象工程もキャンセルされたが FNF 両ブラウザーは成功。[Native録画](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52202465998) は失敗、[プレビュー](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52202466018) は成功。
- 実際の開始 HEAD の [全CI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52203062904) はブラウザー工程176件合格、既知 Native recorder 6件失敗、14件スキップ。[Native 専用監査](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52203062937) も失敗。[EOF・FNF監査](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52203062934) と [iPhone preview](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52203062901) は成功。EOF のコーデック・末尾工程では14件が通過し、WebKit の既定経路で6尺の H.264/AAC を確認。[音声証跡](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52203062934/artifacts/18014180192)。
- [Pages](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52425252262) は本番の `NEXT_PUBLIC_SUPABASE_URL` 未設定で停止。公開鍵の検査以降と `scripts/check-auth.mjs` は未到達。DNS障害やキー不整合の証拠はない。公開再開にはリポジトリ管理者が有効な既存プロジェクトの URL と公開鍵を GitHub Actions Variables に設定し、認証確認付きワークフローを再実行する必要がある。設定、RLS、クラウド接続には手を加えていない。
- ロック済み Next.js と eslint-config-next は16.4.5、Mediabunny は1.65.1。`npm ci` は成功。現行 `npm audit --omit=dev --audit-level=high` は high／critical 0件。moderate は semver の範囲解析 ReDoS（[GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)）1件。依存関係・ロックファイル・CI監査の設定に変更なし。

### 保存後の回収と診断

- 変更前は保存を確認してキューから消しても、取得済み File の Web Lock がページ終了まで保持され、その場では実ストレージの使用量が減らなかった。変更後は IndexedDB の削除が確定した世代に限り、確認済みの File の保持を解放対象にする。ダウンロード URL が残る間はロックを保ち、URL の revoke 後に初めて解放する。掃除は従来どおりアプリ専用 OPFS 領域のファイルごとの排他 Web Lock を取得し、最新の IndexedDB 参照を確認する。別タブが保持中ならその回は削除せず、次の掃除に委ねる。ブラウザーが保存完了を通知しないため、Files で確認したユーザーの明示操作が起点。
- iPhone preview の診断に1080p60横・縦の実設定でのコーデック照会、VideoDecoder／VideoFrame、OPFS ルート、書き込み API、Web Locks、IndexedDB、RAM使用理由、検証済みの出力サイズ・フレーム数・PCMサンプル数、失敗段階、保存待ち数・復元エラーの有無を追加。診断に素材・URL・ファイル名・認証情報を含めない。コーデック照会と生成成功は別に扱う。
- 既存の OPFS 上限、RAM 256 MiB、キュー12件／合計512 MiB／次の予約256 MiB、音声・映像品質、FNF の録画経路を維持。

### Opus 末尾

Chromium の0.5、1、1.5、3、10、30秒では Opus の dOps は312、先頭 PTS は −312、末尾 PTS は各指定サンプル数 −312。最後のパケットの提示 duration は312サンプル。MP4 edit list の media time は312サンプルで、提示期間は各指定尺。末尾パケットの圧縮音声全体を復号する FFmpeg の出力は提示尺より648サンプル多い。Chromium の HTMLMediaElement はシークして再生した6尺すべてで、メタデータと ended 時点が指定尺に一致した。これらの証跡に基づき末尾パディングの切り詰めは行わない。iPhone のデコーダーと写真アプリでの提示は別途確認が必要。

### 実測、試験、プレビュー

- Chromium の実 OPFS で 255 MiB（267,386,880バイト）と257 MiB（269,484,032バイト）を逐次書き込み、合計512 MiB を IndexedDB 参照から復元した。最大未処理1,048,576バイト、書き込み・各ブロックの境界検査・復元・回収を含む約9.41秒（単回）。位置8の再書き込みを検証。バイト列の生成は1 MiB単位で、これは実動画試験とは別。実際の空き容量を使い切る試験は行わず、書き込み・クォータ例外と中断は既存テストで検証。さらに finalize 中のネイティブ close を保留したままキャンセルし、close 前に回収せず、close 後にファイルを削除して配布を拒否するケースを追加。OPFS 単体13件合格。
- Chromium の統合ブラウザー試験9件はすべて合格。横型・縦型・個別横型を順に VP9/Opus と OPFS で生成。各1秒・60フレーム・48kHzステレオ、1920×1080／1080×1920／1920×1080、FFmpeg 全編復号を確認。既存 V4 の104本のバー、装飾・描画順、PCM解析中断復旧、FNFの保存・予約復元も確認。
- [中間 iPhone preview のブラウザー監査](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52425252225/job/162171155163) で Chromium／WebKit 合計36件通過。WebKit では3形式が H.264/AAC・48kHzステレオ・60フレームの MP4 として保存・全編復号できた。この試験の WebKit では RAM 経路を使用。終了実装の WebKit 診断ログでは0.5／1／1.5／3／10／30秒すべてで AAC の先頭PTS −2624と FFmpeg の skip 2624サンプルを観測し、メディア要素の再生終端は指定尺と一致した。これは使用した Linux WebKit の較正結果で、iPhone エンコーダーの固定値として扱わない。
- Chromium の Opus 監査7件合格。TOC は最初と最後が各960サンプルで、末尾の提示範囲は312サンプル。差の648サンプルは圧縮パケットを全復号したときのパディング。
- 全 Vitest 初回は539件合格、PGlite 初期化のタイムアウトで1スイートの3件が未実行。関連 Vitest の個別実行は53件合格。同時実行した初回の実画面保存試験は生成80%で時間切れ、FNF側2件は合格。保存の個別再試験も20秒時点の待機で時間切れとなったが、収録直後の画面には completed と保存リンクが表示されていた。他のブラウザー回帰終了後に同じ閾値で再実行し、デベロッパー画面の保存確認と同一タブの OPFS 回収は1件合格。PGlite も3件合格し、中間GitHub Actionsの全Vitest工程も成功。タイムアウトや精度基準は変更していない。
- 高エントロピーの5分素材・12区間で、製品の既存設定を使用したまま、5区間目の6,822フレーム付近で512 MiB枠の検査が機能した。停止時の書き込み完了量は535,923,315バイト。生成は完了せず、保存可能な実動画の成功とは扱わない。同じ高エントロピー描画条件で3素材・65秒に短縮した再試験では、完成動画のOPFS書き込み、保存、FFprobe検査とFFmpeg全編復号まで成功。製品のビットレートや解像度は変更していない。
- 65秒の実動画は308,816,612バイト（294.51 MiB）、1920×1080・3,900フレーム、映像／音声各65秒、48kHzステレオ。生成時間327.92秒、最大未処理書き込み3,104,221バイト、JSヒープ57,472,398バイト、RSS合計1,118.6 MiB、ストレージ推定308,817,032バイト。測定環境はLinux Chromium 156.0.8078.79。
- 最新コードの通常描画で合成3素材の1分・1080p60 OPFS 出力が成功。4,285,143バイト、172.98秒、最大書き込み待ち96,562バイト、JSヒープ43,552,036バイト、RSS合計802.4 MiB、origin ストレージ4,285,563バイト。音声・映像各60秒、3,600フレーム、全編復号。実行時間は他の検証との同時実行の影響を含む。
- 通常ルートと Pages サブパスのローカル関連E2Eは、デスクトップとモバイル幅を合わせ各6件通過。初回は専用プレビューの構成で本番系テストを走らせ、意図的に省かれたStudioへの戻りリンクで2件がタイムアウトした。通常ビルドで再実行した。
- サーバー API・deletion・notifications の各ビルド、静的 iPhone プレビュービルドが成功。[プレビューの先行成果物](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52425252225/artifacts/18105080724) は `ade13fc` 用。実装の [プレビューZIP](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52426761203/artifacts/18103684403) は `3874890` 用。ZIP内の build-info を確認し、HTTPS のテストオリジン上で Chromium のモバイル幅から解錠と診断を確認した（外部リクエスト0件）。後続で PR #48 固定の画面ラベルを修正し、`b88299d` 用のZIPを既存スクリプトから再生成した。ZIPの整合性と中の build-info を確認済み。最終確認時は PR の最新の iPhone preview で SHA を照合する。
- [第3回の中間CI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52425252246)、[EOF／FNF](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52425252261)、[Native](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52425252249)、[iPhone preview](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52425252225)。Native では6件失敗・6件が対応APIなしでスキップ、EOFのFNF比較は両ブラウザー成功。
- 終了実装の iPhone preview も Chromium／WebKit 合計36件通過。実機は別途確認が必要。終了実装の [CI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52426761050)、[EOF監査](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52426761065)、[Native監査](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52426761083)、[iPhone preview](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52426761203)、[Pages](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52426761194)。
- Cloud 環境に外部利用可能な HTTPS ポートは確認できない。既存ワークフローの PR #60 用静的アーティファクトを新規の無料プレビュープロジェクトへ Direct Upload する手順、短尺からの実機確認と診断コピー方法は [実機確認手順](docs/video/pr48-iphone-preview.md) を参照。本番へのデプロイは行っていない。全E2Eのローカル実行は未実施。関連のルート・サブパス各6件を優先した。保存と復元それぞれの追加メモリ量は未計測。

### 公開判定

**NO-GO。** iPhone 16e・iOS 27.2.1・Safari 実機での1080p60 AVC/AAC、Files／写真保存・再生、画面ロック復元は未確認。本番 Supabase の設定不足、Native recorder の既知6件と精密非対応環境の安全停止に対する承認、独立10周監査、最終公開承認が残る。WebKit 長尺 OPFS と iPhone の実ストレージ・メモリ上限も未測定。PR は Draft を維持する。

### 終了記録コミットの CI と OPFS 再確認

- `2e730ba6b391d6c7618a0d5b9956693201cbf9bd` の [全CI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52428569959) のブラウザー工程は176件合格、Native recorder の既知6件失敗、14件スキップ。[音声EOF／FNF](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52428569991) は全工程成功。[Native 専用監査](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52428569936) は失敗。[Pages](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52428569962) は本番 Supabase 設定の検査で停止。
- [iPhone preview](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52428569955) の [ZIP](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52428569955/artifacts/18105404774) は生成された。ブラウザー工程は35件合格、Chromium の OPFS 複数タブ試験1件失敗。試験では最後のタブを閉じた直後に回収を一度だけ実行していた。ブラウザーが閉じたタブの Web Lock を解放するまで回収を再試行する形に変更し、参照中の保持と参照終了後の完全な回収の両方を引き続き検査する。製品のロック・回収処理と試験全体の時間制限は従来どおり。

## 2026-12-30 — AUD-01 OPFS初期化失敗時の資源解放

- 作業開始 HEAD は `b792f480084c0dbbc47d5851b155f03d60f002ea`。監査基準 HEAD と `fix/av-followup-20261213` の先端は一致しており、開始前の追加差分はなかった。
- Draft PR #60 を継続使用。main へのマージ、公開、Draft 解除はしていない。AUD-02 と AUD-03 には着手していない。

### 再現条件

`encodeTimedLocal` が `createOpfsOutput` に成功したあと、次のいずれかが本体の `try/finally` に入る前に例外になると、一時 MP4、書き込みストリーム、Web Lock、Canvas、abort リスナーが残る。

- `Output` の生成
- フレーム検査用 `Uint8Array` の確保
- `VideoSampleSource` / `EncodedAudioPacketSource` / `AudioSampleSource` の生成
- 映像・音声トラックの追加
- abort リスナーの登録

`createOpfsOutput` の内部で失敗した場合は、既存の catch が未完成ファイルと lock を解放する。問題になるのは、作成が成功して呼び出し元へ戻った後の初期化である。

### 根本原因

未完成ファイルの `discard`、Output の `cancel`、リスナー解除、Canvas 解放はエンコード本体の `finally` にだけあった。OPFS 作成からその `try` までの初期化はその外だった。

### 修正内容

- OPFS 作成後の初期化とエンコード本体を一つの `try/finally` に入れた。初期化中の例外はラップせず、元の例外をそのまま伝える。エンコード開始後の失敗メッセージと `cause` は従来どおり。
- 所有権を渡す前（`handedOff` でない）だけ後始末する。未確定の Output は `cancel` し、`discard` は writer の abort が終わってから未完成ファイルだけを削除して Web Lock を解放する。完成して所有権を渡したファイルは削除しない。
- リスナーは登録できた場合だけ外す。Canvas のバッキングストアは `finally` で解放する。未初期化の Output には触らない。
- `discard` は同じ Promise を共有し、二度目の削除で出る `NotFoundError` は無視する。進行中の abort が終わる前には削除しない。

### 変更ファイル

- `src/services/video/local-timed-encode.ts`
- `src/services/video/opfs-output.ts`
- `tests/video/timed-init-cleanup.test.ts`
- `PROGRESS.md`

### 実行したテストと結果

- `npx tsc --noEmit --incremental false`: 成功。`next typegen` は実行していない。
- 変更3ファイルの `eslint --max-warnings=0`: 成功。
- `npx vitest run tests/video/timed-init-cleanup.test.ts tests/video/opfs-output.test.ts tests/local-encode.test.ts tests/video/fnf/session.test.ts`: 4ファイル / 34件成功。
  - 新規12件: OPFS作成直後、映像エンコーダー、音声エンコーダー、映像・音声トラック追加、初期化中キャンセル、abort 完了前は削除しない、close 完了前は削除しない、失敗後の再試行、完成ファイルと lock の保持、RAM 経路の失敗と完成、`discard` の二重呼び出し。
  - 既存 OPFS 13件、MediaRecorder 経路（FNF が使う従来録画）3件、FNF セッション6件も成功。
- `npm test`: 511件成功、44件失敗。失敗は `server/tests` の render / cloud / FNF showcase / projects。この環境には `ffmpeg` はあるが `ffprobe` がなく、`spawn ffprobe ENOENT`、`STORAGE_UNAVAILABLE`、`INPUT_UNSUPPORTED` になっている。差分は上記4ファイルだけで、サーバー試験の失敗は今回の変更では再現させていない。合格扱いにしない。

### 未検証

- 実ブラウザーの WebCodecs でエンコーダー初期化を失敗させる試験。完成保持の試験は疑似エンコーダーが実 `StreamTarget` に4バイト書き、`validateLocalOutput` はモック。
- Playwright の Chromium / WebKit、iPhone 実機。
- `npm run lint` のリポジトリ全体と `next typegen`。変更ファイル以外は触っていない。
- ffprobe がないため、サーバー側の実メディア試験44件。

### 残存するリスク

- Node では既に abort 済みの `AbortSignal` に後から付けたリスナーは発火しない。ブラウザーは実装によって同期または非同期に発火する。どちらの場合も `finally` が未完成資源を解放するが、実機の発火タイミングは未計測。
- `Output.cancel` と native abort の並走順は従来どおり。close 中に削除しないことは単体試験で確認した。
- 音質、画質、60fps、48kHz、Opus pre-skip、AAC 補正、OPFS 16MiB、RAM 256MiB、予約数の上限は変更していない。今回それらを実メディアで再測定してはいない。

### 次工程

- AUD-02 と AUD-03 は未着手。PR #60 は Draft のまま。

## 2026-12-30 — AUD-02 / AUD-03 復元ロックとタイムアウト後の後始末

- 作業開始 HEAD は `8d44b412b4bcd069ae644ef4f628592ecc2f7a27`。Part 1 のコミットと Draft PR #60 の head は一致していた。開始前の未コミット差分はなかった。
- Draft PR #60 を継続使用。main へのマージ、公開、Draft 解除はしていない。AUD-01 の初期化失敗時の解放は維持した。

### 再現条件

AUD-02: `loadExportEntries` が複数の完成動画を順に読む。`readOpfsOutput` が成功すると、その File の共有 Web Lock をページが保持する。その後に次のいずれかで復元全体が失敗すると、すでに取得した File のロックを解放する処理がなかった。

- 後続ファイルが存在しない
- 保存済みサイズと一致しない
- ローカルレシピの素材読み込み、または `hydrate` / `buildLocalJobs` が失敗する
- IndexedDB の `assets` 読み取りが例外になる

クラウドレシピの不正は行単位で捕捉され、復元全体は失敗しない。この場合は先に読んだ完成動画をキューへ渡すため、ロックは保持する。失敗と混同しない。

AUD-03: `initializeExportRecovery` は 90 秒で `AbortController` を中断するが、`loadExportEntries` に signal が渡っていなかった。タイムアウトで Promise が拒否され `initialized` が消えたあとも、古い読み取りが完了すると `localExportQueue.restore` と `setRecoveryError("")` に到達し得た。中断後に遅れて取得した File のロックも解放されなかった。

### 根本原因

完成 File のロック解放は、キューが所有権を受け取ったあとの退役処理にしかなかった。復元関数が例外で戻る経路は `releaseSavedOpfsOutput` を呼ばない。タイムアウトの signal は起動リースの待機にしか効かず、File 取得とレシピ復元は中断を見なかった。古い処理と再試行を区別する世代もなかった。

### 修正内容

- `loadExportEntries(signal)` は、今回取得し、まだ返していない OPFS File だけを記録する。失敗または中断では `releaseSavedOpfsOutput` で共有ロックだけを外す。ファイル、予約、IndexedDB は削除しない。成功して返す File は記録から外し、呼び出し側の所有にする。
- `readOpfsOutput` は signal を受ける。ロック取得後、File を公開する前の中断・サイズ不一致・読み取り失敗では、その場のロックだけを外して元の例外を投げる。
- 素材読み込みとローカルジョブ組み立ての途中でも signal を確認する。中断ならレシピ失敗で包まず、元の中断理由を伝える。
- 復元の 90 秒は変更していない。signal を復元全体に渡す。所有権は `localExportQueue.restore` が戻ったときだけ移す。それより前にタイムアウトまたは新しい試行へ置き換わった場合はキューへ載せず、保持中の File のロックを外す。
- タイムアウト後に IndexedDB や OPFS の読み取りが遅れても、完了時点で signal を見てロックを外す。中断できない API はその完了を待ってから後始末する。
- 古い試行は、自分より新しい試行がいるあいだ、キュー、復元件数、エラー表示を上書きしない。再試行は新しい signal で最初から読む。
- クラウドレシピだけの失敗、キャンセル済みジョブ、Object URL 利用中のロック、他タブが共有ロックを持つ File の削除回避は従来どおり。

### 変更ファイル

- `src/services/video/recovery-store.ts`
- `src/services/video/local-export-runtime.ts`
- `src/services/video/opfs-output.ts`
- `tests/video/recovery-lock-abort.test.ts`
- `PROGRESS.md`

### 実行したテストと結果

- `npx tsc --noEmit --incremental false`: 成功。`next typegen` は実行していない。
- 変更4ファイルの `eslint --max-warnings=0`: 成功。
- `npx vitest run tests/video/recovery-lock-abort.test.ts tests/video/recovery-store.test.ts tests/video/opfs-output.test.ts tests/video/cloud-local-job.test.ts tests/video/timed-init-cleanup.test.ts tests/local-encode.test.ts tests/video/fnf/session.test.ts`: 7ファイル / 72件成功。
  - 新規16件: 2件目の欠落、2件目のサイズ不一致、複数 File 取得後のローカルレシピ失敗、IndexedDB 例外、クラウドレシピ失敗では先のロックを保持、File 取得前・取得中・取得直後の中断、90秒タイムアウト後の遅延完了、タイムアウト直後の再試行、古い処理と新しい処理の競合、正常復元後の読み取り、Object URL 利用中のロック保持、他タブ相当の共有ロック中は削除しない、失敗後の再試行成功、キャンセル済みジョブを再開しない。
  - 既存の復元、OPFS、クラウドレシピ、AUD-01、MediaRecorder、FNF セッションも成功。
- 製品の 90 秒はテスト用に短縮していない。疑似タイマーで待った。タイムアウト試験は `advanceTimersByTimeAsync` が停止中の読み取り Promise まで待つため、同期的な `advanceTimersByTime` を使った。

### 未検証

- 実ブラウザーの Web Locks / OPFS / IndexedDB。ロック試験はプロセス内の疑似 `navigator.locks` と疑似 OPFS。
- 壁時計で 90 秒待った試験。疑似タイマーのみ。
- 別プロセスのタブが本当にロックを握る Playwright。試験は同一プロセスの共有ロックで削除を拒否する。
- `npm run lint` 全体、`next typegen`、全 Vitest、Playwright、iPhone 実機。
- 音質、画質、60fps、48kHz、Opus pre-skip、AAC 補正の再測定。今回の差分は復元経路だけ。

### 残存するリスク

- IndexedDB の `getAll` や OPFS の `getFile` は signal では途中で止まらない。中断後に完了した File は、公開前の確認でロックを外す。確認より前にプロセスが落ちた場合は、従来どおりページ終了までロックが残る。
- クラウドレシピの失敗はバッチを継続する。先に読んだ完成動画のロックはキューへ渡す。これは解放漏れではない。
- 所有権を渡したあとに `resume` が例外になると、ロックはキュー側に残る。`restore` は同期で、試験では完成行とキャンセル行だけを渡している。
- Node では abort 済み signal に後から付けたリスナーは発火しない。今回のタイムアウトはリスナー登録後に abort する。

### 次工程

- Part 3 には着手しない。PR #60 は Draft のまま。AUD-01 の初期化解放は変更していない。

## 2026-12-30 — Part 3 統合検証

製品コードは変更していない。AUD-01〜03 の差分確認、この環境で実行できる検査、および同一 SHA の GitHub Actions 結果の照合だけを行った。この自己検証は独立10周監査の代替ではない。Draft PR #60 は Draft のまま。main へのマージ、Draft 解除、HTTPS 公開はしていない。

| 項目 | 記録内容 |
| --- | --- |
| 開始HEAD | 監査基準 `b792f480084c0dbbc47d5851b155f03d60f002ea`。Part 3 着手時の branch 先端は `b33b6972f3957770c1cbf451bd2799838504985c` で、origin と一致し、未コミット差分はなかった。 |
| 最終HEAD | 本節を追加したコミット。親は `b33b6972f3957770c1cbf451bd2799838504985c`。記録コミット自身の SHA は本文に書けないので、監査時は `fix/av-followup-20261213` の先端を正とする。 |
| AUD-01 | 原因: `createOpfsOutput` 成功後、本体 `try/finally` の前の Output・配列・トラック・リスナー初期化で例外になると、未完成ファイル、writer、Web Lock、Canvas が残る。修正: 作成からエンコードまでを一つの `finally` に入れ、未所有のときだけ writer abort 後に未完成ファイルを削除する。初期化失敗は元の例外のまま。`discard` は同一 Promise を共有し、`NotFoundError` だけ無視する。検証: 新規12件を含む関連単体試験は成功。CI の全 Vitest 571件も成功。音質・画質の再測定はしていない。 |
| AUD-02 | 原因: 複数の完成動画を順に読む途中で後続が失敗すると、既に取得した File の共有 Web Lock を外す処理がなかった。修正: 未返却の File だけを記録し、失敗時は `releaseSavedOpfsOutput` で lock のみ外す。ファイル、予約、IndexedDB は削除しない。成功して返す File は呼び出し側の所有にする。クラウドレシピだけの失敗は従来どおり継続し、lock は保持する。検証: 新規16件と既存の復元・OPFS 試験は成功。実ブラウザーの Web Locks は未実施。 |
| AUD-03 | 原因: 90秒の abort が `loadExportEntries` に渡っておらず、タイムアウト後も古い読み取りがキューとエラー表示を更新し、遅れて取得した lock も残った。修正: 既存の90秒を変えず signal を復元全体へ渡す。`localExportQueue.restore` が戻ったときだけ所有権を移す。古い試行は新しい試行がいる間、キューと表示を上書きしない。検証: 疑似タイマーでタイムアウト、再試行、競合を確認。壁時計で90秒は待っていない。 |
| 変更ファイル | 監査基準からの変更は次の7件だけ。`src/services/video/local-timed-encode.ts`、`src/services/video/opfs-output.ts`、`src/services/video/recovery-store.ts`、`src/services/video/local-export-runtime.ts`、`tests/video/timed-init-cleanup.test.ts`（追加）、`tests/video/recovery-lock-abort.test.ts`（追加）、`PROGRESS.md`。`package.json` と lockfile、ワークフロー、既存テストファイルは無変更。削除行は同じ処理の移動と、失敗時に lock を残していた経路の置換であり、機能の削除ではない。 |
| テスト | ローカル（Node 22.24.0。リポジトリ指定は 24.19.0）: `tsc --noEmit --incremental false` 成功。変更6ファイルの `eslint --max-warnings=0` 成功。関連 Vitest 9ファイル89件成功（AUD-01 12、AUD-02/03 16、既存の OPFS・復元・クラウドレシピ・出力検証・音声EOF・MediaRecorder 3・FNFセッション 6）。CI（Node 24.19.0、同一 `b33b697`）: 全 Vitest 68ファイル571件成功。監査基準の543件から28件増で、増分は追加した28件と一致。既存試験の削除、skip、許容誤差の拡大はない。 |
| CI | すべて `b33b6972f3957770c1cbf451bd2799838504985c`。[CI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52734834123) は型検査、Lint、本番依存の監査、全 Vitest、本番ビルド、server の deletion / notifications ビルドまで成功。Chromium/WebKit の動画試験は176件成功、14件スキップ、6件失敗でジョブ失敗。失敗は強制 MediaRecorder の既知6件だけで、その後の E2E には到達していない。[音声EOF／FNF](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52734833988) は成功。対象 Vitest 6ファイル51件、Opus tail 14件、境界と関連ブラウザー試験は Chromium/WebKit で成功（うち5スキップ、89成功、canvas 4、WebKit繰り返し各10）。FNF入力比較は Chromium 40、WebKit 40、WebKit の durable 3。[Native精度](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52734833994) は6失敗6スキップ。[Pages](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52734833986) は本番 Supabase 設定の検査で停止。deploy はスキップ。[iPhone preview](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52734834071) は後述。 |
| 既知の問題 | 修正前の監査基準 [CI](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52512999042) でも同じ MediaRecorder 6件が失敗している。今回の失敗内容も、0.5秒、1秒、1.5秒、3秒、10秒、30秒の Chromium 精度不足で、WebKit は API なしでスキップ。試験は削除も緩和もしていない。GitHub Pages は本番用 Supabase の URL と公開鍵がリポジトリ変数に無く、設定検査で止まる。値は推測していない。iPhone 実機のエンコード、保存、復元は未実施。WebCodecs 非対応環境の ALL VERSIONS 互換制限は今回の差分の外で、そのまま残る。全依存を含めた `npm audit` は moderate 8、critical 2（Vite の開発サーバー、Windows 上の cross-spawn）。本番依存だけは moderate 1（semver）で high 以上はなく、監査基準の CI も同じ件数だった。依存関係は更新していない。 |
| 新規問題 | 製品の新しい失敗は確認していない。iPhone preview の `browser-audit` ジョブだけが、ffmpeg の導入中に15分制限へ達してキャンセルされ、そのジョブのブラウザー試験は未着手。preview ジョブ自体は成功している。同じ SHA の全動画試験と EOF 監査では、MediaRecorder 6件以外の Chromium/WebKit 試験は成功している。したがってこのキャンセルはコード回帰とは確認できない。ローカル全 Vitest、ローカル本番ビルド、ローカル E2E は、Node が 22 であり ffprobe と Chromium/WebKit が無いため再実行していない。合格扱いにはしない。 |
| データ保全 | 未完成の OPFS 出力だけを、writer の停止後に削除する。完成して所有権を渡したファイルは削除しない。復元失敗時に外すのは共有 Web Lock だけで、完成ファイル、予約、IndexedDB は残す。単体試験で、欠落、サイズ不一致、レシピ失敗、中断、タイムアウト、再試行、完成ファイルの保持を確認した。実機の保存容量とプロセス強制終了は未計測。 |
| FNF | 回帰として確認した範囲は成功。ローカルの MediaRecorder 経路3件と FNF セッション6件。CI の FNF 入力比較は Chromium 20回相当40件、WebKit 40件、WebKit の durable queue 3件が成功。全動画試験でも FNF の失敗は出ていない。音質、画質、同期の再測定はしていない。 |
| 実機検証 | 未実施。Linux の WebKit 成功を iPhone 実機の代替にしていない。残作業は、実機でのエンコード、ファイルアプリまたは写真への保存、再生、画面ロック後の復元、1080p60 AVC/AAC の確認。 |
| 公開判定 | **No-Go。** 実機確認、ChatGPT による独立監査、ユーザーの最終承認が未了。既知の MediaRecorder 6件と Pages の Supabase 設定不足も残る。成果物 ZIP の生成は HTTPS 公開ではない。PR #60 は Draft を維持し、main へはマージしない。 |

### 差分確認

- AUD-01 は `8d44b412b4bcd069ae644ef4f628592ecc2f7a27`、AUD-02 と AUD-03 は `b33b6972f3957770c1cbf451bd2799838504985c` に入っている。両方とも `opfs-output.ts` を触るが、変更箇所は `discard` と `readOpfsOutput` の signal で重なっていない。
- Part 1 の初期化失敗時の解放は Part 2 の後も残っている。
- 既存の公開関数の削除はない。`readOpfsOutput` と `loadExportEntries` と `hydrate` の signal は省略可能で、signal なしの既存呼び出しは残している。
- 通常長尺、縦型ショート、個別横型の解像度、60fps、48kHz、V4、時間精度、音源順序、無音、フェードの期待値は変更していない。これらを実メディアで新しく採寸してはいない。既存のレイアウト試験と Opus/AAC の EOF 試験は、上記 CI で MediaRecorder 6件以外が成功している。

### iPhone Preview

- 対象コミット: `b33b6972f3957770c1cbf451bd2799838504985c`。
- Workflow Run: https://github.com/AxsisAxsis0807/axflujo/actions/runs/52734834071
- preview ジョブは成功。typecheck、lint、`scripts/build-iphone-preview.mjs`、artifact アップロードを確認した。
- Artifact: https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52734834071/artifacts/18234990295 （id `18234990295`、7,323,408 bytes）。有効期限は 2027-01-06T10:55:05Z。未期限切れ。
- ZIP を取得し、`build-info.json` の `commit` が上記 SHA、`builtAt` が `2026-12-30T10:55:05.307Z` であることを確認した。
- 同じ workflow の `browser-audit` は試験開始前にキャンセル。前のコミット `8d44b41` の [preview](https://github.com/AxsisAxsis0807/axfluxo/actions/runs/52727188216) では browser-audit も成功していたが、それは最新 HEAD の結果ではない。
- この ZIP は静的成果物であり、公開サイトではない。外部アカウントの作成や公開はしていない。

### この環境で実行できなかったもの

- 全 Vitest のローカル再実行。ffprobe が無く、Node も 24 ではない。CI の 571件成功をローカル失敗で上書きしない。
- ローカルの本番ビルド、Chromium、WebKit、E2E。ブラウザー本体が無い。CI も既知6件で動画試験が失敗したため E2E 手順には入っていない。監査基準の CI も同じ位置で止まっている。
- iPhone 実機。Linux WebKit では代替しない。
