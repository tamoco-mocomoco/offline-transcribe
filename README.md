# offline-transcribe

タブの音声・マイク・画面全体の音 (OS) や音声ファイルを、**ネットにつながずに**ブラウザの中で日本語に書き起こす Chrome 拡張です。

- 書き起こしのモデルは [Cohere Transcribe 2 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano) (450M、Apache 2.0、2026-12-07 公開) を使います。動かすのは [transformers.js](https://github.com/huggingface/transformers.js) で、計算はブラウザの WebGPU (手元の GPU) で行います。
- モデル (約 370 MB) は拡張の中に入れます。動いているあいだ、拡張はどこにも通信しません。音声も書き起こしも外に出ません。
- ツールバーのボタンでサイドパネルを開き、「● このタブを録音」→「■ 止めて書き起こす」。録る音は「このタブ」「このタブ＋マイク」「画面全体の音 (OS)」「画面全体の音 (OS)＋マイク」から選べます。音声・動画ファイルを選ぶか、パネルに落としても書き起こせます。
- 「話者を分ける」を入れると、だれが話したかを「話者 A」「話者 B」…と付けます。これには、別の小さなモデル 2 つ (pyannote segmentation-3.0 と WeSpeaker ResNet34、あわせて約 33 MB) を使います。こちらも拡張の中に入れ、CPU (WASM) で動かします。

> [!NOTE]
> transformers.js で Transcribe 2 を動かす部分は、まだ取りこまれていない PR ([huggingface/transformers.js#1995](https://github.com/huggingface/transformers.js/pull/1995)) のコミット a1b5a3de (WebGPU で GPU のメモリが漏れる不具合を直したもの、2026-12-11) を固定して使っています。正式に入ったら、npm の版に切りかえる予定です。

## 入れ方

Node.js (v24 で確かめました)・git・curl が要ります。

```bash
git clone https://github.com/tamoco-mocomoco/offline-transcribe.git
cd offline-transcribe
sh scripts/setup.sh
```

`setup.sh` がすること (ネットを使うのはここだけです):

1. transformers.js の PR #1995 を、コミットを固定して取る (`.cache/transformers.js`)
2. npm の依存を lockfile どおりに入れる (`ignore-scripts`。インストール時のスクリプトは動かさない)
3. サイドパネルの JS を esbuild で 1 つにまとめ (`extension/sidepanel.js`)、onnxruntime-web の WASM を `extension/ort/` に写す
4. モデル (onnx-community の ONNX 変換。書き起こしは q4f16、話者分けの 2 つは fp32) を版を固定して取り、SHA-256 を確かめる (`extension/models/`)

できたら、Chrome の `chrome://extensions` で「デベロッパー モード」を入れ、「パッケージ化されていない拡張機能を読み込む」から `extension/` を選びます。

## 使い方

- **タブの音声**: 書き起こしたいタブ (会議・動画など) を開いて、ツールバーのボタンを押す → サイドパネルの「● このタブを録音」。止めると書き起こします。録っているあいだも、タブの音は聞こえます。
- **＋マイク (自分の声も)**: 「録る音」で「＋マイク」を選ぶと、マイクの音もまぜて録ります。ブラウザで開いたウェブ会議なら、相手の声 (タブ) と自分の声 (マイク) の両方が書き起こせます。
  - はじめて使うときは、マイクの許可のページ (mic.html) がタブで開きます。「マイクを許可する」を押して、パネルでもう一度録音を押してください。サイドパネルからは、Chrome が許可を聞く画面を出せないためです。許可は拡張に残るので、1 回だけです。
  - manifest の権限は増えません (マイクは、ふつうのウェブページと同じ許可で使います)。
- **画面全体の音 (OS)**: デスクトップ版の Zoom・Teams など、ブラウザの外のアプリの音を録ります。録音を押すと Chrome の共有の画面が出るので、「画面全体」を選び、「システムの音声も共有する」を入れてください。画面の映像は使わず、すぐ止めます。
  - Mac では、Chrome に「画面収録」の許可 (システム設定 → プライバシーとセキュリティ) が要ります。Mac でシステムの音声を共有できるのは macOS 14.2 以降・Chrome 141 以降、という報告があります ([addpipe のブログ](https://blog.addpipe.com/getdisplaymedia-allows-capturing-the-screen-with-system-sounds-on-chrome-on-macos/))。手元の Mac での確認は、まだです。
  - 共有の「停止」を押すと、そこまでを書き起こします。
- **ファイル**: 「音声ファイルを選ぶ」か、パネルに落とす。
- 「「えーと」などを消す」を入れると、Transcribe 2 の clean モードで書き起こします。
- 「話者を分ける」を入れると、行ごとに「話者 A」などを付けます。人数がわかっているときは、横の選択で人数を決めると確かになります (「人数は自動」でも、声の近さで人数を決めます)。
- 書き起こしは、無音のところで区切った段落ごとに、はじまりの時刻を付けて出します。コピーと .txt の保存ができます。

## 試した結果

2026-12-12、MacBook Pro (M2 Max)、モデルは q4f16。

| | 音声 | 書き起こしにかかった時間 |
|---|---|---|
| Chrome 158 の普通のページ、WebGPU | 会議 64 秒 | 約 5 秒 (11〜12 倍速) |
| Chrome 158 の普通のページ、CPU (WASM) | 会議 64 秒 | 約 14〜43 秒 (ばらつきが大きい) |
| この拡張 (Chrome for Testing 149)、WebGPU | 会議 64 秒 | 約 5〜6 秒 |
| この拡張、CPU (WASM) | 会議 64 秒 | 約 15 秒 |
| この拡張、タブを録音して | 会議 66 秒 | 約 5 秒 |

- モデルは、パネルを開いたときに読みこみはじめます (5〜10 秒ほど。拡張の中のファイルを読むだけで、通信はしません)。読みこみ中に録音をはじめても、録っているあいだに読み終わります。
- 会議の音声は、VOICEVOX の 3 人の声で作った、答えのわかっている 64 秒の会話です。ファイルで渡したときの文字の誤り率 (句読点を除く) は約 0.6% (「えーと」→「ええと」、「あのー」→「あの」など)。タブを録音したときは、それに加えて「370メガバイト」を「370MB」と書いた分だけ違いました (約 2.2%)。
- 人の声 (Google の FLEURS の日本語 2 本) は、Cohere が Python で出した Nano の書き起こし (モデルの `tests/samples.json`) と 1 文字も違わない結果になりました。
- 単語ごとの時刻 (`return_timestamps: 'word'`) は、会議の 11 のセリフのはじまりと 0.03〜0.11 秒の差でした。

### 話者分け

2026-12-13、同じ Mac、この拡張 (Chrome for Testing 149)。VOICEVOX の声で作った、だれがいつ話したかの答えがある会話 2 本で試しました。セリフごとに、いちばん長く割り当てた話者が答えと合っているかを数えています (話者の番号と人の対応は 1 対 1)。

| 会話 | 人数は自動 | 人数を指定 (正しい人数) | 話者分けにかかった時間 |
|---|---|---|---|
| 3 人・64 秒・セリフのあいだ 0.5 秒 | 3 人と判定、11 / 11 | 11 / 11 | 約 3〜4 秒 |
| 4 人・41 秒・セリフのあいだ 0.15〜0.3 秒、「はい。」などの短い相づちあり | 4 人と判定、13 / 13 | 13 / 13 | 約 2〜3 秒 |
| 3 人の会話を、タブを録音して (66 秒) | 3 人と判定、11 / 11 | - | 約 3 秒 |

- 人数を実際より少なく指定すると、声の近い 2 人 (どちらも女性の声) がまとめられました。
- 試したのは合成音声だけです。人の声の会議、声が重なるところ、雑音の多い録音では、まだ試していません。

### 気づいたこと

- **長い音声を一度に渡すと、途中から句読点が付かなくなることがありました。** 1 分の会議をまとめて渡すと、30 秒あたりから後ろが「。」も「、」もない 1 行になり、「WebGPU」が「webgpu」になりました。同じ文を 1 つずつ (11 文) 渡すと、どれも文の終わりに「。」か「？」が付き、「WebGPU」「CPU」も大文字になりました。
- そこでこの拡張では、無音のところで 10〜25 秒に区切ってから渡しています ([src/split.js](src/split.js))。短く切りすぎる (4〜12 秒) と、文の途中に「。」が入り、人の声で「故意」が「恋」になるなど、かえって悪くなりました。
- **区切りの頭に無音が長く残ると、段落まるごと句読点が付かないことがありました。** 3 人の会議で、4 段落のうち 1 つ (12 秒、声の前に 0.3 秒の無音) が「その場合はCPUで動きますただ10分の音声に…」と、句読点のない 1 行になりました。同じ音声は何度渡しても同じ結果で、はじまりを 0.2 秒うしろにずらすか、2 つに分けると、句読点が付きました。前に 0.5 秒の無音を足しても直りませんでした。
- そこで、区切りの前後の無音を、声の前後に 0.1 秒だけ残して削っています ([src/piece.js](src/piece.js))。3 人の会議では、どの段落にも句読点が付き、文の終わりの「。」「？」が 69% → 100% 残るようになりました。0.05〜0.1 秒がよく、0.2 秒以上残すと、また句読点の少ない段落が出ました。
- それでも、20 文字以上あって句読点が 1 つもない段落が出たら、残す無音を 0.05 秒・0.2 秒に変えて、それでもだめなら、いちばん長い無音で 2 つに分けて、やりなおします (この 2 つの会議では、やりなおしは起きていません。やりなおしの動きは、にせものの書き起こしを使った単体テストで確かめています)。
- 話している人の区別 (話者分離) は、Transcribe 2 にはありません (モデルカードの Limitations に書いてあります)。そこで、別の小さなモデルで話者を分けてから、替わり目ごとに書き起こしています ([src/diarize.js](src/diarize.js))。
- pyannote segmentation-3.0 だけで区切ると、0.2 秒ほどの短い間で話し手が替わったとき、2 人を 1 人とみなすことがありました (4 人の会話で 13 セリフ中 2 つ)。声の大きさが下がる息つぎでも細かく切り、その 1 つずつを声の近い人に割り当てると、すべて合いました。ただ、0.5 秒より短い声は特徴がぶれるので、そのまわりの同じ人の声でまとめて決めています。

## テスト

```bash
npm test          # ブラウザなし: manifest の権限・CSP・COOP/COEP、無音で区切る・削る処理、句読点が消えたときのやりなおし (1 秒かからない)
npm run test:e2e  # 組み立てた拡張を Chrome for Testing に読みこませて確かめる (約 4 分)
```

E2E は、依存を足さずに Node.js (v24) の `node:test` と、Chrome DevTools Protocol を直接話す小さなクライアント ([test/cdp.mjs](test/cdp.mjs)) で動かします。

- 先に `sh scripts/setup.sh` で `extension/` を組み立てておきます。
- ブラウザは、拡張を `--load-extension` で読める Chrome for Testing か Chromium を使います (ふつうの Chrome は、137 から読めなくなりました)。Playwright や Puppeteer が入れたものがあれば、自動で見つけます。なければ `npx @puppeteer/browsers install chrome@stable` などで入れて、`CHROME=<パス>` で渡してください。
- ふだんは画面を出さずに (headless) 動かします。`E2E_HEADED=1` で画面を出します。
- マイクは Chrome のにせもの (`--use-fake-device-for-media-stream` と `--use-file-for-fake-audio-capture`) に WAV を流し、許可は CDP の `Browser.grantPermissions` で与えます。許可の画面を自動で通す `--use-fake-ui-for-media-stream` を付けると、タブの録音が「Requested device not found」で失敗するので、画面全体の音のテストだけ、別のブラウザで付けて動かします。

E2E で確かめること (音声は [test/fixtures/](test/fixtures/README.md)、下回ったら失敗):

| テスト | 基準 | 2026-12-13 の結果 |
|---|---|---|
| 拡張のページ | cross-origin isolated で、WebGPU が使える | ○ |
| パネルを開いたとき | 何も押さずに、モデルを読みこんで「準備ができました」になる | ○ |
| 人の声 (FLEURS 2 本) | Cohere が Python で出した Nano の書き起こしとの文字の誤り率 2% 以下 | 0% (1 文字も違わない) |
| 3 人の会議 (話者分けあり) | 答えとの文字の誤り率 3% 以下 (句読点・空白は除く)、句読点が 1 つもないセリフがなく、セリフの 9 割以上が「。」「？」で終わる | 0.6%、10 割 |
| 3 人・4 人の会議 (話者分けなし) | 区切って渡し、誤り率 3% 以下、句読点が 1 つもない段落がなく、文の終わりの「。」「？」を 8.5 割以上残す | 3 人: 2.2%・10 割、4 人: 0.5%・約 9 割 |
| 話者分け (人数は自動) | 3 人・4 人の会議の人数を当て、セリフの 9 割以上で話者が合う | 3 人・4 人、どちらも 10 割 |
| 話者分け (人数を指定) | 4 人と指定して 4 人に分け、9 割以上合う | 10 割 |
| 「えーと」などを消す | 「ええと」「えーと」「あのー」が残らない | ○ |
| CPU (WASM) | 人の声の誤り率 2% 以下 | 0% |
| タブの音声 | 会議を流したタブを録音して止めると、誤り率 4% 以下で、3 人に分かれる | 0.6%、3 人 (10 割) |
| タブ＋マイク | 4 人の会議を流したタブと、にせのマイク (会議のあとに FLEURS の 1 文) をまぜて録り、全体の誤り率 4% 以下・マイクの文の誤り率 10% 以下。マイクの許可がないときは、録らずに許可のページを開く | 全体 0.4〜1.2%、マイクの文 0〜6% (1 文 31 字のうち 0〜2 字) |
| マイクの許可のページ | 「マイクを許可する」で許可をもらえる | ○ |
| 画面全体の音 (OS) | Chrome のにせものの共有の画面を通して録りはじめ、止めると録った長さが返る (headless では OS の音は流れないので、中身は確かめない) | ○ |
| 通信 | 拡張のページ・ワーカーから、chrome-extension: / data: / blob: 以外への通信が 0 件 | 0 件 (拡張の中は 66 件) |

- 話者分けの基準 (人数を当てる)、外への通信、区切らずに渡す、前後の無音を削らない、マイクをまぜない、の 5 つの不具合は、わざと入れてみて、テストが落ちることを確かめました。
- 4 人の会議 (話者分けなし) で「。」が 1 つ抜けるのは、0.3 秒の間で話者が替わるところ (「進み具合から」「はい。」が「進み具合からはい。」になる) です。
- 誤り率は、文字の書き方 (「2つ」と「二つ」、「370MB」と「370メガバイト」など) の違いも誤りに数えます。
- 速さは、機械によって変わるので基準にせず、テストの最後に出す結果 (JSON) に書くだけにしています。

## しくみ

```text
サイドパネル (sidepanel.html)
 ├─ 録音: このタブ (chrome.tabCapture.getMediaStreamId → getUserMedia) か、画面全体の音 (getDisplayMedia、映像はすぐ止める)
 │     ＋マイク (getUserMedia) → AudioContext (16 kHz) で 1 つにまぜる → AudioWorklet で集める
 ├─ ファイル: read_audio (16 kHz)
 ├─ (話者を分けるとき) diarize: pyannote segmentation-3.0 で話しているところを出す → 息つぎで細かく切る
 │     → WeSpeaker で声の特徴 → 近い声をまとめる → 話者の替わり目で区切る (CPU / WASM、約 33 MB)
 └─ splitAtPauses で 10〜25 秒に区切る → 前後の無音を 0.1 秒残して削る → transformers.js の pipeline('automatic-speech-recognition')
      │   (句読点が 1 つもなければ、削り方を変える・2 つに分けて、やりなおす)
      └─ onnxruntime-web (WebGPU) ── モデル: extension/models/ (q4f16、約 370 MB)
```

- `env.allowRemoteModels = false` と `env.localModelPath = '/models/'` で、モデルは拡張の中からだけ読みます。
- `env.localModelPath` を `http://…` や `chrome-extension://…` の完全な URL にすると、`preprocessor_config.json` があるかの確認で「なし」と判定され、processor が読まれずにエラーになりました。`/models/` のような、パスだけにしてください。
- WASM のスレッドのために、manifest で COOP/COEP を付けています (`cross_origin_embedder_policy` / `cross_origin_opener_policy`)。

## ストアに出すとき

Chrome Web Store の欄ごとの文面 (説明・単一用途・権限の理由・データの使用) と、zip の作り方は [store/listing.md](store/listing.md) にまとめています。アイコンは `assets/*.svg` から `node scripts/icons.mjs` で作ります (Playwright が入れた chrome-headless-shell を使います)。スクリーンショットとプロモーション タイルは、本物の拡張で書き起こした画面から作ります ([store/listing/README.md](store/listing/README.md))。

## ライセンス

このリポジトリのコードは MIT ([LICENSE](LICENSE))。`setup.sh` が取ってくるものは、それぞれのライセンスです。

- Cohere Transcribe 2 Nano (Cohere): Apache 2.0。ONNX 変換は [onnx-community/cohere-transcribe-2.0-nano-ONNX](https://huggingface.co/onnx-community/cohere-transcribe-2.0-nano-ONNX) (Apache 2.0)
- transformers.js (Hugging Face): Apache 2.0
- onnxruntime-web (Microsoft): MIT
- pyannote segmentation-3.0 ([pyannote/segmentation-3.0](https://huggingface.co/pyannote/segmentation-3.0)、Hervé Bredin ほか): MIT。ONNX 変換は [onnx-community/pyannote-segmentation-3.0](https://huggingface.co/onnx-community/pyannote-segmentation-3.0) (MIT)
- WeSpeaker ResNet34-LM ([WeSpeaker](https://github.com/wenet-e2e/wespeaker) の `wespeaker-voxceleb-resnet34-LM`、VoxCeleb で学習。pyannote が [pyannote/wespeaker-voxceleb-resnet34-LM](https://huggingface.co/pyannote/wespeaker-voxceleb-resnet34-LM) で公開): CC BY 4.0。ONNX 変換は [onnx-community/wespeaker-voxceleb-resnet34-LM](https://huggingface.co/onnx-community/wespeaker-voxceleb-resnet34-LM) (CC BY 4.0)。変換のほかに手は加えていません
