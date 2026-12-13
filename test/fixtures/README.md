# テスト用の音声

| ファイル | 中身 | 出どころ・ライセンス |
|---|---|---|
| `meeting3.wav` / `meeting3.json` | 3 人の会議 (64 秒、16 kHz)。セリフのあいだ 0.5 秒。json はセリフごとの話者・開始・終了・文 | VOICEVOX で作った合成音声。VOICEVOX:春日部つむぎ、VOICEVOX:青山龍星、VOICEVOX:冥鳴ひまり |
| `meeting4.wav` / `meeting4.json` | 4 人の会議 (41 秒)。セリフのあいだ 0.15〜0.3 秒、「はい。」などの短い相づちあり | VOICEVOX:春日部つむぎ、VOICEVOX:青山龍星、VOICEVOX:冥鳴ひまり、VOICEVOX:玄野武宏 |
| `fleurs-ja-1744.wav` / `fleurs-ja-1961.wav` | 人の声の読み上げ (10 秒・25 秒) | [Google FLEURS](https://huggingface.co/datasets/google/fleurs) の日本語のテストセット (CC BY 4.0)。[CohereLabs/cohere-transcribe-2.0-nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano) の `tests/` に入っているものと同じファイル (SHA-256 は `fleurs.json`) |
| `fleurs.json` | 上の 2 本の、正解の文 (`reference`) と、Cohere が Python (transformers) で出した Nano の書き起こし (`verbatim` / `clean`) | CohereLabs/cohere-transcribe-2.0-nano の `tests/samples.json` から抜き出したもの (Apache 2.0) |

正解の文は、ふつうの書き方 (数字は算用数字、「私」「違い」など) で書いています。VOICEVOX に読ませるときは、読みが同じになる書き方 (「二つ」「わたし」など) を使ったものもあります。
