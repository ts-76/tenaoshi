# 大規模プロジェクトの長時間メモリ計測

[大規模プロジェクトの編集性能](LARGE-PROJECT-PERFORMANCE.md)と同じ600 TSXコンポーネントと1,200レコードを使う。既存の短時間試行後、同じページで選択、Layers 検索、パレット検索、通常保存、Undo を反復する。保存後は CSS とプレビューの幅を確認し、Undo 後は CSS の全バイトとプレビューの幅が元に戻ることを確認する。

依存、Chromium、バンドルを用意したワークツリーで、他の計測やビルドが終わり、負荷が落ち着いてから実行する。以下は反復区間を2時間とする例。準備の短時間試行、最後のサイクルと後始末の時間を別に見込む。

```sh
(
  lock=/tmp/tenaoshi-236-perf-exclusive.lock
  mkdir "$lock" || exit 1
  trap 'rmdir "$lock"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  uptime
  TENAOSHI_BENCH_REPORT=/tmp/tenaoshi-edit-soak.json \
    TENAOSHI_BENCH_EDIT_SOAK_SECONDS=7200 \
    TENAOSHI_BENCH_CHECKPOINT_SECONDS=60 \
    node --expose-gc scripts/large-project-performance.mjs 2
)
```

スモークでは反復時間を2秒、記録間隔を1秒にする。期限に達しても進行中のサイクルを最後まで実行する。記録はサイクルの間に行うため、間隔は操作時間に応じて延びる。

JSON の `editSoak.checkpoints` に経過ミリ秒、完了サイクル数、ロード平均、GC 後の Node とレンダラーのヒープ、Node と Chromium の RSS をバイトで記録する。Chromium の RSS は macOS と Linux で取得し、プロセス間の共有メモリが重複することがある。Node には計測スクリプトと両サーバーが含まれる。ウォームアップ後の基準値から、操作数と負荷を併せて、後半まで増加が続くかを確認する。

記録ごとに JSON を置き換える。操作エラーや SIGINT・SIGTERM では、後始末を試みた後にエラーまたはシグナルと最後に採取した値を記録する。強制終了時は最後に保存済みのチェックポイントを参照できる。終了状態と完了サイクル数を確認してから結果を比較する。
