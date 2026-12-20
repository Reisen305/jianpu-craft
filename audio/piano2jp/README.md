# 钢琴演奏 MIDI → 双手简谱（`audio/piano2jp`）

把「钢琴演奏 MIDI」整理成 jpFun 两行右手 / 左手简谱的可选工作流，适合先把钢琴音频转成 Transkun V2 演奏 MIDI，再量化成可读的双谱表简谱。

```
演奏 MIDI（Transkun V2 等）
   │  PM2S：拍点 / 下拍 / 左右手 / 调性 / 拍号 / 量化
   ▼
score.mid（带真实速度变化）
   ├─ 复制并压成固定 BPM MIDI ── MuseScore 4 ──▶ score.musicxml
   │                                                  │
   └─ 按窗口平滑提取速度锚点 ──▶ @tempoCurve ──▶ 两行双手简谱 .jp
```

## 依赖

- Python 3.10+，依赖见 [`requirements.txt`](requirements.txt)（`partitura`、`mido`、`numpy`、`pretty_midi`）。
- `quantize` 子命令还需要本机有一个 PM2S 仓库（例如 `https://github.com/cheriell/PM2S`），并安装它自己的运行依赖（torch 等）；本仓库不复制 PM2S 源码和模型权重。
- `musicxml` 子命令需要 MuseScore 4 命令行程序（默认尝试 `musescore` / `MuseScore4`，Windows 会查 `Program Files/MuseScore 4/bin/MuseScore4.exe`，也可以用 `--musescore` 指定）。
- 生成的 `.jp` 使用本仓库 `sheet2jp` 里 vendored jpfun 的 `@tempoCurve` 扩展（`jianpu.3` 及以上）；上游 jpFun 若没有该语法，需要保留本仓库的 vendored 版本。

## 一条命令跑完

```bash
python audio/piano2jp/piano2jp.py all \
  --performance-midi perf/solo-piano.mid \
  --pm2s-repo /path/to/PM2S \
  --out-dir out/solo-piano \
  --title "熟睡的猫" \
  --subtitle "Transkun V2 / PM2S（右手 / 左手 2 行 · 起音简化版 · 渐慢）" \
  --tempo 75 --bars-per-line 6 \
  --curve-start-bar 63 --curve-end-bar 69 \
  --curve-window 1.5 --curve-step 0.5 --curve-start-bpm 75 --curve-text "rit."
```

输出目录里会得到：

- `score.mid`：PM2S 量化后的双谱表乐谱 MIDI（带真实速度事件）
- `summary.json`：音符数量、左右手数量、拍号、调性、中位 BPM 等统计
- `score.fixed75.mid`：压成单一固定 BPM 的 MIDI（方便 MuseScore 导入）
- `score.musicxml`：MuseScore 4 导出的双谱表 MusicXML
- `solo-piano.2hands.attack.jp`：最终两行右手 / 左手简谱

如果你的演奏 MIDI 时长和默认推算不同，可加 `--end-time <秒>`（例如原实验用过 `--end-time 120.06`）。

## 分步执行

```bash
# 1) 演奏 MIDI → PM2S 量化 score.mid + summary.json
python audio/piano2jp/piano2jp.py quantize \
  --performance-midi perf/solo-piano.mid \
  --out-midi out/solo-piano/score.mid \
  --pm2s-repo /path/to/PM2S \
  --end-time 120.06

# 2) score.mid → 固定 BPM MIDI → MuseScore MusicXML
python audio/piano2jp/piano2jp.py musicxml \
  --score-midi out/solo-piano/score.mid \
  --out-musicxml out/solo-piano/score.musicxml \
  --bpm 75

# 3) MusicXML + score.mid → 双手简谱（片尾多点速度曲线）
python audio/piano2jp/piano2jp.py jp \
  --musicxml out/solo-piano/score.musicxml \
  --score-midi out/solo-piano/score.mid \
  --out out/solo-piano/solo-piano.2hands.attack.jp \
  --title "熟睡的猫" \
  --subtitle "Transkun V2 / PM2S（右手 / 左手 2 行 · 起音简化版 · 渐慢）" \
  --tempo 75 --bars-per-line 6 \
  --curve-start-bar 63 --curve-end-bar 69 \
  --curve-window 1.5 --curve-step 0.5 --curve-start-bpm 75 --curve-text "rit."
```

已有 `score.mid` / `score.musicxml` 时只跑第 3 步即可。

## 速度曲线怎么取

- `--curve-start-bar` / `--curve-end-bar`：在去掉首尾空小节后的简谱小节范围内展开（这里 63–69 即最后 7 个 2/4 小节，共 `span=14` QN）。
- `--curve-window`：每个锚点取前后窗口内的平均 BPM，默认 `1.5` QN，避免细粒度 MIDI tempo 事件造成的尖刺。
- `--curve-step`：锚点间隔，默认 `0.5` QN，因此 14 QN 会得到 29 个锚点。
- `--curve-start-bpm`：首锚点速度；默认取 `--tempo`，避免与前面的固定速度在小节边界硬跳。
- 想直接指定拍位时可用 `--curve-start-qn` / `--curve-end-qn`。
- 不加 `--curve-start-bar` 就不生成 `@tempoCurve`，只输出固定 `H.tempo` 的双手谱。

写入谱面的形式：

```jp
@tempoCurve(75, 60, 62.6, ..., 35.1, span=14, text="rit.")
```

## 排版

- 默认标准 A4：`@page(794, 1123, left=32px, right=32px, barNumbering="1")`；**不要**再手写 `@page(1200, 0, ...)`，否则宽高比不再是 A4，大图查看放大后会出现额外的横向滚动/拖动。
- 默认每行 `6` 小节（`--bars-per-line 6`），避免 A4 宽度下 32 分密集音符挤在一起；可按曲目改用 `4`、`6`、`8`。
- 每个谱表输出在同一个 `V{}` 下的两个 `N(...)` 块（默认 `右手` / `左手`），并每隔 `bars_per_line` 小节插入 `@br()`。

## 当前限制

- 起音简化版目前按 `2/4` 小节（16 个 32 分网格）设计，遇到更长小节（如 4/4 的 32 格）会明确报错；后续需要扩展时值编码后再支持。
- 需要 MusicXML 恰有两个谱表（`staff=1/2`）且小节等长；首尾空小节会自动裁掉。
- 只保留起音与按下一次起音截断的时值，不还原踏板、延音、微时间与力度表情。
- 速度曲线采样依赖 `score.mid` 里真实存在的 tempo 事件；如果 `score.mid` 只有固定速度，曲线会退化为常数。

## 测试

```bash
python -m unittest audio/piano2jp/test_piano2jp.py -v
```

当前测试覆盖简谱音名拼写、MIDI 调号/拍号读取、速度曲线提取和固定 BPM MIDI 生成；`partitura` / `MuseScore` / PM2S 属于运行期可选依赖。