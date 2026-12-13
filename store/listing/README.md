# ストアの画像

Chrome ウェブストアに載せる画面写真 4 枚 (1280×800) と、プロモーション タイル (440×280、1400×560) を作る。体裁 (色・丸の背景・見出しの組み方) は、オフラインOCR のストアの画像にそろえている。

画面の中身は、HTML で描いた見本ではなく、**本物の拡張の画面**。組み立てた `extension/` を Chrome for Testing に読みこませ (E2E と同じ `test/cdp.mjs`)、テスト用の会議の音声を実際に書き起こして、そのときのパネルを撮っている。

```bash
sh scripts/setup.sh                       # extension/ を組み立てる
node store/listing/capture.mjs            # 拡張の画面 (shots/)。2 分ほど
node store/listing/render.mjs             # ストアに出す画像 (out/)
```

- [demo/meeting.html](demo/meeting.html): 架空のウェブ会議のページ。capture.mjs がこのページを配り、`test/fixtures/meeting4.wav` (4 人の会議、VOICEVOX の声) を流して、拡張にタブの音を録らせる
- [capture.mjs](capture.mjs): 次の 3 つを撮る。パネルは、書き起こしたあとの DOM を写して、拡張の `sidepanel.css` で 2 倍の画素で撮りなおす
  - 会議のタブを録って、話者つきで書き起こしたところ (人数は 4 人と指定。自動だと、タブから録ったこの音声は 6 人と判定される)
  - 3 人の会議のファイルを、そのまま・「えーと」などを消して書き起こしたところ (`test/fixtures/meeting3.wav`)
  - 「このタブ＋マイク」で録っているところ (マイクは Chrome のにせもの)
  - `--render` を付けると撮りなおさず、`shots/*.html` から PNG だけ作りなおす
- [screenshots.html](screenshots.html): 画面写真とタイルの組み版。そのまま開くと全部を並べて見られる。`?only=s1` などで 1 枚だけになる
- [render.mjs](render.mjs): `screenshots.html` を 1 枚ずつ Chrome の headless shell で撮る (`scripts/headless-shell.mjs`)。見出しの字 (Noto Sans JP) は Google Fonts から読む
- `assets/`: たもこの絵と、安全の絵。オフラインOCR の紹介サイト (`site/assets/`) と同じもの

| 出力 | 中身 |
|---|---|
| `out/screenshot-1.png` | 表紙。会議のタブの横のパネルと、話者つきの書き起こし |
| `out/screenshot-2.png` | 録る音 (タブ・タブ＋マイク・画面全体の音・音声ファイル) と、録っているところのパネル |
| `out/screenshot-3.png` | 話者分けと、「えーと」などを消す前と後 |
| `out/screenshot-4.png` | 音声も文字も外に出ないこと、権限とその理由 |
| `out/promo-small.png` | 小さいプロモーション タイル (440×280) |
| `out/promo-marquee.png` | マーキーのプロモーション タイル (1400×560) |
