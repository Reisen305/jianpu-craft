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
- 生成的 `.jp` 使用本仓库 `sheet2jp` 里 vendored jpfun 的原生 `@tempoCurve(from, to, 文本, ...相对偏移)`（`2.1.0+main-b333c33-jianpu.1`，对应上游 2.1.0 提交 `b333c33`；速度曲线自上游 2.0 `bbd15b3` 起提供，本地只保留 `@head` 侧栏下沿补丁）。不再需要旧版数值锚点扩展或 `@rit/@accel`。

## 一条命令跑完

```bash
python audio/piano2jp/piano2jp.py all \
  --performance-midi perf/solo-piano.mid \
  --pm2s-repo /path/to/PM2S \
  --out-dir out/solo-piano \
  --title "熟睡的猫" \
  --subtitle "Transkun V2 / PM2S（右手 / 左手 2 行 · 起音简化版 · 渐慢）" \
  --tempo 75 \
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
  --tempo 75 \
  --curve-start-bar 63 --curve-end-bar 69 \
  --curve-window 1.5 --curve-step 0.5 --curve-start-bpm 75 --curve-text "rit."
```

已有 `score.mid` / `score.musicxml` 时只跑第 3 步即可。

## 速度曲线怎么取

- `--curve-start-bar` / `--curve-end-bar`：在去掉首尾空小节后的简谱小节范围内展开（这里 63–69 即最后 7 个 2/4 小节，共 `span_qn=14`）。
- `--curve-window`：每个锚点取前后窗口内的平均 BPM，默认 `1.5` QN，避免细粒度 MIDI tempo 事件造成的尖刺。
- `--curve-step`：锚点间隔，默认 `0.5` QN，因此 14 QN 会得到 29 个锚点。
- `--curve-start-bpm`：首锚点速度；默认取 `--tempo`，避免与前面的固定速度在小节边界硬跳。
- 想直接指定拍位时可用 `--curve-start-qn` / `--curve-end-qn`。
- 不加 `--curve-start-bar` 就不生成 `@tempoCurve`，只输出固定 `H.tempo` 的双手谱。

写入谱面的形式（端点是挂在同一手记号上的标签，数字是相对曲线起点当前 BPM 的分段偏移）：

```jp
@tempoCurve(tc0, tc1, "rit.", 0, -15, ..., -40)
```

- 起点标签挂在该手起始小节的第一个记号，终点标签挂在结束小节最后一个可挂标签的记号（已有 `@t编号` 连音标签的记号不会复用）；整曲曲线直接从第一拍开始时会把 `H.tempo` 设为曲线首 BPM，避免起点硬跳。
- 新版曲线内部按控制点数量等分区间、逐段 BPM 线性变化并闭式积分，没有旧版的 512 点上限，因此一条曲线即可覆盖整曲，不必再按小节拆成多条。
- 端点只能落在记号起点，通常比小节线早不到一拍；末拍之后保持终点速度，所以最多只影响最后一个长音的收尾时长，不影响任何后续起音。整曲曲线遇到不是锚点整数倍的尾部时，会按实际标签端点重采样。
- `--curve-step 0.5` 的局部曲线、以及 6/8 等八分拍的整曲摘要（`_curve_beats_in_qn` 按 0.5 QN 取锚点）都会保留更密的锚点。

## 排版

- 默认标准 A4：`@page(794, 1123, left=32px, right=32px, barNumbering="1")`；**不要**再手写 `@page(1200, 0, ...)`，否则宽高比不再是 A4，大图查看放大后会出现额外的横向滚动/拖动。
- 默认按密度自适应分行（预算 `LINE_BUDGET=100`，与 `sheet2jp` 的 115 同口径但给双手和弦略留余量）：左右手取较密一侧的音符骨架字符数累计，超过预算或达到 6 小节就提前 `@br()`，且每行至少 2 小节（尾行除外）；稀疏段保持最多 6 小节/行，32 分密集段自动缩到 3–4 小节/行，避免 A4 宽度下整行被压缩重叠。
- 想固定每行小节数时显式给 `--bars-per-line N`（如 `4`、`6`、`8`），不再做密度拆分。
- 每个谱表输出在同一个 `V{}` 下的两个 `N(...)` 块（默认 `右手` / `左手`），左右手共用同一组断行点。

## 参考谱约束重排

PM2S 自动拍点明显跑偏、但手头有参考谱可确认拍号和小节数时，可先用 `ref_quantize.py` 按演奏起音做动态规划节拍跟踪，再重新量化：

```bash
python audio/piano2jp/ref_quantize.py \
  --performance-midi audio/solo-piano.mid \
  --out-midi audio/solo-piano.ref.score.mid \
  --summary audio/ref_summary.json \
  --pm2s-repo /path/to/PM2S \
  --meter 4/4 --bars 73 \
  --key-changes "1:C,37:E" \
  --final-chord-bar 73 \
  --bar-anchors "37:131.166"
```

- `--meter` / `--bars` 按参考谱锁定拍号与小节数，拍点用演奏起音动态规划跟踪；左右手仍由 PM2S 的 hand-part 模型分配。
- `--final-chord-bar` 把最后一个起音（含几十毫秒的琶音滚动）对齐到该小节首拍，并把末小节长和弦延长到最后一个音的结束位置。
- `--bar-anchors "小节:秒"` 用于终止、延长音后的小节错位：把指定小节首拍钉在参考/听感确认的时间点，其余拍点在锚点之间重新分配。
- `--key-changes` 写入 score MIDI 的调号变化；生成 `.jp` 时再给 `piano2jp.py jp` 传同口径的 `--key-changes "37:E"`，会在第 37 小节前写 `@key(E4, size=0px)`（播放换基准、不显示）并在右手首音挂 `@mod("1=E")` 提示。
- 生成 `.jp` 时加 `--curve-summary audio/ref_summary.json --curve-text ""`，会直接用摘要里的逐拍 `beats` 拟合整曲 `@tempoCurve`（不显示速度文字），让试听/高亮时间轴跟随实际演奏的推拉与末小节延长；这样播放时间不再固定按 `H.tempo` 匀速推进。

限制：量化仍是 32 分网格，三连音等非二分时值只能近似；节拍锚点需要按参考谱/听感确认；小节数和小节等长约束不满足时会明确报错，不会悄悄生成错位谱。

### 旧路线轻量结构标签先验（无参考谱）

如果同一首歌以前用 SheetSage2-Refined 跑过，可以把它输出目录里的 `meter.lab`、`key.lab`、`beat.lab`、`downbeat.lab` 当作自动结构先验，不必再手填拍号、调性变化和小节锚点：

```bash
python audio/piano2jp/ref_quantize.py \
  --performance-midi audio/solo-piano.mid \
  --out-midi audio/solo-piano.auto.score.mid \
  --summary audio/auto_summary.json \
  --pm2s-repo /path/to/PM2S \
  --structure-dir outputs/旧路线输出目录
```

- `meter.lab`：取出现次数最多的拍号（当前支持四分音符为一拍的 x/4 以及 6/8 等每小节不超过 4 个四分音符的三拍子拍号，按分母拍计数）；
- `key.lab`：读取调性段顺序与起始时间；除首段外，按该时间在旧 `downbeat.lab` 中的序号占全部旧下拍的比例，缩放到本次目标小节数后落到具体小节，并把调性段起始时间写成 `bar_anchors`；
- 总小节数：未显式给 `--bars` 时，先按主段演奏时长除以 `拍号分子 × (--beat-prior × 4 / 拍号分母)`（默认 0.88 秒，6/8 即每小节 6 个八分拍、每拍约 0.44 秒）估算一个起点，再围绕它按真实起音网格搜索一遍（拍点落在起音上的支持度、起音强度、拍间隔规整度与速度先验综合评分，分数接近时优先原估算）；只有结尾是“多个音同时起音、长延续”的尾和弦才自动留出最后一小节并设置 `final_chord_bar`，单音长音不算，避免把正常尾音误当成尾和弦（《熟睡的猫》由此从 45 小节修正为 49 小节）；
- 旧 `downbeat.lab` 数量可能比真实小节多（可能包含停顿拆拍和补小节），因此只取其相对结构位置，不原样铺满小节；`beat.lab` 仅用于记录与统计，不会逐拍硬约束网格。

像《凰华》这样旧路线给出 `4/4`、`C:major → E:major @131.27s`、41/84 个旧下拍处在转调点时，自动推断为 4/4、73 小节、第 37 小节转 E，并生成 `37:131.27` 锚点；与手工参考谱约束版相比拍点中位差 0 秒、95 分位差约 0.07 秒、最大差约 0.45 秒。

### 网页「纯钢琴双手谱」选项

新版前端转写弹窗里勾选「纯钢琴双手谱」后只入队一个任务：`piano2hands_transcribe.py` 先用 `start-sheetsage2 --output <歌目录> --no-jianpu --melody-only --no-chords-tsumugi --no-genres` 只生成结构标签（不排默认单旋律简谱），再用 Transkun V2 + PM2S 和结构先验同时生成两份双手谱与 PNG/SVG 预览：

- `<歌>/固定调简谱·钢琴双手/`：无速度曲线，固定基准速度，默认排在前面；
- `<歌>/固定调简谱·钢琴双手·速度曲线/`：带 `@tempoCurve`，按实际演奏速度回放。

两份谱的音符、连音、调号与拍号完全一致，仅谱头速度显示和是否有 `@tempoCurve` 不同。原歌目录里已有的默认谱组不会被覆盖；如果只想要默认单旋律谱，不勾选本选项即可。

运行环境按以下优先级解析（server、`doctor.py` 与安装器共用）：

1. **设置页**「纯钢琴双手谱环境（可选）」（存在数据根 `<DATA_ROOT>/.settings.json` 的 `piano2jp_py` / `piano2jp_pm2s_repo`，可点「检测纯钢琴环境」）；
2. **安装参数**：`install.sh --piano2jp-py <PY> --piano2jp-pm2s <DIR>` 或 `install.cmd --piano2jp-py <PY> --piano2jp-pm2s <DIR>`，校验后合并写入同一份设置文件；
3. **环境变量**（兼容 `local-env.cmd` / `local-env.sh` 与旧别名 `PM2S_REPO`）：

```bash
PIANO2JP_PY=/path/to/piano-transkun-pm2s/.venv/bin/python   # 已安装 transkun 的 Python
PIANO2JP_PM2S_REPO=/path/to/PM2S                            # 包含 pm2s/ 的仓库；不设时尝试在解释器旁查找 PM2S
PIANO2JP_DEVICE=cpu                                         # 可选，Transkun 设备，默认 cpu
```

4. **自动探测**：`$JIANPU_RUNTIME_HOME/piano2jp-venv`（或 `piano2jp/venv`）的解释器，以及解释器附近最多四级目录里的 `PM2S/`。

`python score-browser/doctor.py` 会只读检查这两项和解释器里的 `transkun / numpy / mido / pretty_midi`；缺配置或失效路径只给提醒（可选能力，不影响默认转写）。

单独运行驱动脚本（默认会自己跑结构标签阶段；调试时可给 `--structure-dir` 复用已有标签、`--performance-midi` 复用已有演奏 MIDI）：

```bash
python audio/piano2jp/piano2hands_transcribe.py \
  --audio /path/to/song.wav \
  --out-dir /path/to/产物根/歌名 \
  --pm2s-repo /path/to/PM2S
```

这条路线量化完成后直接把 `score.mid` 交给 `build_jpfun` 排版，不经过 MuseScore 的 MIDI 导入；6/8 等非四分拍号下 MuseScore 会把音符位置按拍号分母缩放错，导致后半首被截掉。`@tempoCurve` 也按四分音符 QN 重采样，6/8 不会再出现跨度翻倍、播放快一倍的问题。

## 当前限制

- 起音简化版以 32 分网格（每拍 8 格）展开，目前支持 2/4、3/4、4/4 以及 6/8（按四分音符折合，每小节最多 4 个四分音符、32 格），遇到更长小节会明确报错；长音用基本音符加增时线表示。
- 需要 MusicXML 恰有两个谱表（`staff=1/2`）且小节等长；首尾空小节会自动裁掉。
- 只保留起音与按下一次起音截断的时值，不还原踏板、延音、微时间与力度表情。
- 速度曲线采样依赖 `score.mid` 里真实存在的 tempo 事件；如果 `score.mid` 只有固定速度，曲线会退化为常数。
- PM2S 把音符起止时间映射到 tick 时，长音 / 稀疏段偶尔会产出低于 8 BPM 的合法慢速并触发它自己的断言；量化时把极端 tempo 夹到 MIDI 24 位上限内（`0xFFFFFF`），不会中断整首导出。实际演奏鼓点过于杂乱时建议只用固定 `H.tempo`，不要整曲套 `@tempoCurve`。
- 中途换调号需要在 MusicXML/MIDI 里明确写出、由 `--key-changes` 显式提供，或通过 `--structure-dir` 读取旧路线 `key.lab`；目前不会只凭音频自动识别调性。

## 测试

```bash
python -m unittest audio/piano2jp/test_piano2jp.py -v
```

当前测试覆盖简谱音名拼写、MIDI 调号/拍号读取、速度曲线提取与 6/8 曲线 QN 换算、固定 BPM MIDI 生成、中途调号拼写/标记、参考谱约束量化中的 key-changes 解析/32 分量化/score MIDI 写入与 6/8 直读、以及旧路线结构标签解析、转调小节缩放与自动小节数/尾和弦推断；`partitura` / `MuseScore` / PM2S 属于运行期可选依赖。