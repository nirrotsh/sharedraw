# ShareDraw performance data

[Dashboard](https://nirrotsh.github.io/sharedraw/) · [Measurement code](https://github.com/nirrotsh/sharedraw/tree/main/scripts/history)

The dashboard reads docs/history.json. Each raw directory names the Actions run.
The initial import preserves all 10 performance and startup ZIP files from 9 runs
available on 2026-12-25. Each run has separate base and head observations.
Old closed PR runs lack base SHAs in the GitHub response. Those fields are null.
The two initial main samples reuse run 51765752480 head and 51811415025 base.
Their Git trees match bc5256d and 00b8592 respectively. Dates for reconstructed
samples are run timestamps. No measurements were invented for earlier versions.
Release snapshots use the first measured main commit of each version.
