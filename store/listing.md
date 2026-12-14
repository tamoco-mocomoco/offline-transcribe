# Chrome Web Store に出すときの文面

デベロッパー ダッシュボードの欄ごとに、そのまま貼れる文面です。版は 0.1.0。

## パッケージ

`extension/` を組み立ててから (`sh scripts/setup.sh`)、中身を zip にします。E2E が使う `extension/test/` は入れません。

```bash
cd extension && zip -r ../offline-transcribe-0.1.0.zip . -x 'test/*' '*.DS_Store'
```

- モデルこみで約 430 MB です。ストアのパッケージの上限は 2 GB です ([Publish in the Chrome Web Store](https://developer.chrome.com/docs/webstore/publish))。
- 名前 (manifest の `name`) は 75 文字まで、概要 (`description`) は 132 文字まで。いまは 30 文字と 60 文字です。

## ストアの掲載情報

### 名前・概要 (manifest から入ります)

- 名前: オフライン書き起こし (Transcribe 2 Nano)
- 概要: タブ・マイク・画面全体の音や音声ファイルを、ネットにつながずにブラウザの中で日本語に書き起こします。話者も分けられます。

### カテゴリ・言語

- カテゴリ: 仕事効率化 › ツール
- 言語: 日本語

### 説明

```text
ネットにつながずに、ブラウザの中で日本語を書き起こす拡張です。会議のタブ、自分のマイク、パソコン全体の音、音声ファイルを、手元のパソコンの GPU で文字にします。音声も書き起こしも、外に送りません。

■ できること
・タブの音を録って書き起こす (ブラウザで開いたウェブ会議・動画など)
・マイクの声もまぜて録る (相手の声と自分の声の両方)
・画面全体の音 (OS の音) を録る (デスクトップ版の会議アプリなど)
・音声・動画ファイルを選ぶか、パネルに落として書き起こす
・だれが話したかを「話者 A」「話者 B」…と分ける (人数は自動か、2〜5 人で指定)
・「えーと」「あのー」などのつなぎの言葉を消す
・段落ごとに時刻をつけて表示し、コピーや .txt で保存

■ ネットにつながない
・書き起こしのモデル (Cohere Transcribe 2 Nano、約 370 MB) と、話者分けのモデル (約 33 MB) は、拡張の中に入っています。
・動いているあいだ、拡張はどこにも通信しません。アカウントの登録もいりません。
・使う権限は「サイドパネル」と「タブの録音」の 2 つだけです。どのサイトの中身も読みません。

■ 使い方
1. 書き起こしたいタブを開いて、ツールバーのボタンを押す
2. サイドパネルで「録る音」を選んで、録音を押す
3. 「■ 止めて書き起こす」を押す

マイクを使うときは、はじめの 1 回だけ、マイクの許可のページが開きます。
画面全体の音は、Chrome の共有の画面で「画面全体」を選び、「システムの音声も共有する」を入れてください (Mac では、Chrome に「画面収録」の許可も要ります)。

■ 動く環境
・Chrome 124 以降。WebGPU が使えると速く動きます (使えなければ CPU で動き、時間がかかります)。
・目安: M2 Max の Mac で、1 分の会議を約 5 秒で書き起こします。
・サイドパネルを開くと、すぐにモデルを読みこみはじめます (5〜10 秒)。「準備ができました」と出たら使えます。

■ 気をつけること
・日本語の書き起こし向けです。
・聞きまちがいはあります。大事な記録は、音声と見くらべてください。
・話者分けは声の近さで分けるので、似た声や短い相づちはまちがえることがあります。

■ オープンソース
ソースコード (MIT): https://github.com/tamoco-mocomoco/offline-transcribe
モデル: Cohere Transcribe 2 Nano (Apache 2.0)、pyannote segmentation-3.0 (MIT)、WeSpeaker ResNet34-LM (CC BY 4.0)。くわしくはリポジトリの README を見てください。
```

### 説明 (英語、英語の掲載も出すとき)

```text
Transcribe Japanese speech inside your browser, fully offline. Record a tab, your microphone, or the whole system's audio, or drop in an audio file; the extension turns it into text on your own GPU. Neither the audio nor the transcript ever leaves your computer.

Features
- Record a tab (web meetings, videos) and transcribe it
- Mix in your microphone, so both sides of a call are captured
- Record whole-screen (OS) audio, e.g. from desktop meeting apps
- Transcribe audio or video files (pick or drag and drop)
- Speaker labels ("Speaker A", "Speaker B", …), automatic or 2–5 speakers
- Optional removal of filler words
- Timestamped paragraphs; copy or save as .txt

Offline by design
- The speech model (Cohere Transcribe 2 Nano, ~370 MB) and the speaker models (~33 MB) ship inside the extension.
- The extension makes no network requests while it runs. No account needed.
- Only two permissions: side panel and tab capture. It never reads page content.

Requirements: Chrome 124+. Fast with WebGPU (about 5 s for a 1-minute meeting on an M2 Max Mac); falls back to the CPU otherwise.
Japanese only. Transcripts can contain mistakes; check important records against the audio.

Source code (MIT): https://github.com/tamoco-mocomoco/offline-transcribe
Models: Cohere Transcribe 2 Nano (Apache 2.0), pyannote segmentation-3.0 (MIT), WeSpeaker ResNet34-LM (CC BY 4.0).
```

### 画像

| 欄 | 大きさ | ファイル |
|---|---|---|
| ストアのアイコン | 128×128 (絵は 96×96、まわりに透明な余白) | `extension/icons/icon-128.png` |
| スクリーンショット (1〜5 枚) | 1280×800 か 640×400 | `store/listing/out/screenshot-1.png`〜`screenshot-4.png` (この順に) |
| 小さいプロモーション タイル | 440×280 | `store/listing/out/promo-small.png` |
| マーキーのプロモーション タイル (任意) | 1400×560 | `store/listing/out/promo-marquee.png` |

アイコンは `assets/icon.svg` (128) と `assets/icon-small.svg` (16・32・48) から、`node scripts/icons.mjs` で作ります。
スクリーンショットとタイルは、本物の拡張で書き起こした画面から作ります (git には入れていないので、手元で作ってください)。作り方は [listing/README.md](listing/README.md) にあります。

## プライバシーへの取り組み

### 単一用途の説明

```text
音声 (ブラウザのタブ、マイク、画面全体の音、音声ファイル) を、ネットにつながずにブラウザの中で日本語の文字に書き起こすこと。
```

### 権限が必要な理由

sidePanel:

```text
録音の操作と書き起こしの結果を、見ているページの横のサイドパネルに出すために使います。
```

tabCapture:

```text
使う人がツールバーのボタンを押したタブの音声を録って、書き起こすために使います。録るのは、ボタンを押したタブの音声だけです。ほかのタブの音や、ページの中身には触れません。録った音声は拡張の中で文字にするだけで、どこにも送らず、保存もしません。
```

### リモートコード

「いいえ、リモートコードは使用していません」を選びます。

```text
すべての JavaScript と WebAssembly (onnxruntime-web) とモデルは、拡張のパッケージに入っています。CSP の 'wasm-unsafe-eval' は、パッケージの中の WebAssembly を動かすためだけに使います。
```

### データの使用

- 集めるデータ: どの種類にもチェックを入れません。音声は拡張の中で文字にするだけで、外に送らず、保存もしません。書き起こしは、使う人がコピーか .txt の保存を選んだときだけ、使う人の手元に出ます。
- 下の 3 つの宣言には、すべてチェックを入れます (承認された用途以外でユーザーデータを販売・転送しない、など)。
- プライバシー ポリシーの URL: データを集めないので必須ではありません。入れるなら、リポジトリの README (`https://github.com/tamoco-mocomoco/offline-transcribe#readme`) にします。
