# 命令行参数参考（COMMANDS）

本文件汇总 Jianpu Craft 面向命令行的入口与常用参数。图形/网页操作不需要这些；Windows 用对应 `.cmd`，开关与 Linux/macOS 的 `.sh` 同名。

- 参数的运行时事实源是各脚本头部注释、`install.sh --help`、`--print-paths`；本文件是人类可读速查，可能随版本微调，以脚本为准。
- 机器本地的路径/解释器/镜像配置放在 `score-browser/local-env.sh`（Windows：`score-browser/local-env.cmd`），由启动器/安装器自动读取，**不入库**；不要为单机布局去改脚本默认值。模板见同目录 `local-env.*.example`。
- 旧聚合根 `SHEET2JP_AI_ROOT`（其下有 `models/ outputs/ vendor/ tools/`）仅在显式设置、或目录确实是 `<AI>/tools/jianpu-craft` 且带 `models/outputs/vendor` 兄弟目录时才识别；任意位置的 clone 不再向上猜父目录。

---

## 1. 转写启动器 `start-sheetsage2`

音频 → SheetSage2-Refined 转写 → 标注/lab → jpFun 简谱/五线谱。双击或无参数进入交互菜单；命令行用法：

```bash
./start-sheetsage2.sh [音频文件] [选项]
./start-sheetsage2.sh --jianpu-only <已转写目录> [选项]
# Windows：start-sheetsage2.cmd ，参数相同
```

### 输入与输出

| 参数 | 作用 |
|---|---|
| `[音频文件]` | 位置参数；交互菜单可拖入或选示例 |
| `-o, --output <目录>` | 指定产物输出目录（默认按数据根/歌曲名推导） |
| `--jianpu-only <目录>` | 不重新转写，只对已有产物目录排谱 |
| `--jianpu-audio <路径>` | 排谱核对时指定原始音频（去重/音频核对用） |

### 谱面与声部

| 参数 | 作用 |
|---|---|
| `--no-jianpu` | 本次不出简谱 |
| `--jianpu-all-voices` | 真 stem 双声部（两条显著重叠的旋律线） |
| `--jianpu-movable` | 只出首调简谱 |
| `--jianpu-fixed` | 只出固定调简谱 |
| `--jianpu-octave <N\|auto>` | 整体八度偏移（整数，或 `auto`） |
| `--jianpu-dedupe` | 删除与前一节音符完全相同的相邻小节（默认关） |
| `--jianpu-staff` | 顺便排五线谱（`staff_*.png` + `staff.pdf`，abcjs/playwright） |
| `--no-key-head` | 不跑 0.5.0 调性头，用解码器自带调性 |

### 和弦、题材、分 stem、设备

| 参数 | 作用 |
|---|---|
| `--chords` | 启用 Tsumugi-Chords 和弦换源（默认只留主旋律、不跑和弦模型） |
| `--no-chords-tsumugi` | 本次不跑 Tsumugi 和弦，沿用 Refined 和弦 |
| `--no-genres` | 不跑 Tsumugi-Genres 题材标签（默认跑，写 `genres.json`，不挡转写） |
| `--stems` | 额外分 stem 出双声部谱（demucs，较慢） |
| `--stems-device <auto\|gpu\|cpu>` | stem 分离设备，默认 `auto`（有 `sheetsage2-gpu`/`STEMS_GPU_PY` 且 CUDA 可用走 GPU，否则 CPU） |
| `--device <cpu\|auto\|cuda[:N]>` | 转写设备，默认 `cpu`；`auto` 探测 CUDA，失败自动退 CPU |

### 路径 / 运行时环境变量（通常写进 local-env，而非每次命令行）

`SHEET2JP_AI_ROOT`（旧聚合根）、`SHEETSAGE2_OUT_ROOT`（精确产物/数据根，优先级最高）、`JIANPU_DATA_HOME`（新统一数据根本身，**不**再拼 `audio/sheetsage2`）、`JIANPU_RUNTIME_HOME`（托管运行时目录）、`REFINED_ROOT` / `REFINED_PKG` / `REFINED_PY` / `REFINED_MODEL` / `REFINED_GPU_PY` / `REFINED_ENV`、`TSUMUGI_PY` / `TSUMUGI_GENRES_PY` / `TSUMUGI_GENRES_MODEL` / `TSUMUGI_GENRES_ENCODER`、`STEMS_GPU_PY` / `STEMS_PY` / `STEMS_CACHE_KEEP`、`TIFA_PY` / `TIFA_ROCM`、`HF_HOME` / `HF_HUB_CACHE` / `HF_ENDPOINT` / `HF_HUB_OFFLINE` / `TRANSFORMERS_OFFLINE`。

解释器发现顺序：显式 `REFINED_PY`/`TSUMUGI_PY`/`TIFA_PY` → 聚合/托管目录 venv（Windows `Scripts\python.exe`、Linux `bin/python`）→ 常见 conda 环境（`sheetsage2`、`sheetsage2-gpu`、`tsumugi`、`tifa`）→ `~/sheetref` 旧布局 → PATH 上的 `python3`。已有可用解释器不会被强制换装。

- `--print-paths`：只打印解析出的根/包/解释器/模型路径后退出，不加载模型、不写产物，用于排障与双平台对照。
- 转写启动器**没有 `--help`**；完整开关以本文件和脚本头部注释为准。`install.sh` 另有 `-h/--help`。

---

## 2. 安装器 `install.sh` / `install.cmd`

```bash
./install.sh [选项]
# Windows：双击 install.cmd，或 cmd 里 install.cmd [选项]，开关同名
```

| 选项 | 作用 |
|---|---|
| （仓库内无参数） | 检查系统依赖；缺网页编译依赖时补装；只检测转写运行时并提示，**不**自动 clone/pull、不建/重装 venv、不下载 Torch/模型 |
| `--web-deps-only` | 只准备网页/公共依赖（`sheet2jp` 的 npm/jpfun），不处理 Python 转写运行时 |
| `--runtime` | 显式准备托管转写运行时：优先复用 `REFINED_PY`/conda/现有 venv，确实没有才在 `JIANPU_RUNTIME_HOME` 建 venv 并装 Torch/Tsumugi |
| `--managed-ai-root` | 显式采用旧式聚合目录一键托管（代码 + 运行时 + 模型/产物集中在一个根）；空目录双击/拷入安装器时默认走此模式；不自动迁移或删除已有数据 |
| `--print-paths` | 只读打印解析路径与计划动作，不执行任何安装 |
| `--cpu` / `--cuda` | 仅影响显式运行时供给的轮子选择；单独给出不触发安装。`TORCH_INDEX` 可覆盖轮子源 |
| `--piano2jp-py <PY>` | 纯钢琴双手谱解释器（已安装 transkun 的 Python）；校验后合并写入 `<数据根>/.settings.json`，等价于在设置页填写 `PIANO2JP_PY` |
| `--piano2jp-pm2s <DIR>` | 纯钢琴 PM2S 仓库（包含 `pm2s/`）；校验后合并写入 `<数据根>/.settings.json`，等价于在设置页填写 `PIANO2JP_PM2S_REPO` |
| `-h, --help` | `install.sh` 帮助 |

系统依赖（git、Python ≥3.10、Node ≥18、npm、ffmpeg）缺失时只给对应包管理器命令，**不会自动 sudo 安装**；模型权重不在安装期下载，首次转写经 HF 缓存（默认 `hf-mirror.com`）按需获取。代码更新与运行时供给分离：安装器不对已有仓库自动 `git pull`，更新代码用显式 `git pull` 或 Windows 的 `update.cmd`，之后重启服务/启动器让新代码生效。

> 在 WSL 或 Windows/Linux 共享磁盘环境中，Windows 的 `Scripts\python.exe` 不能作为 Linux Python 使用。如果 Linux 侧已有可用的 conda GPU 环境，请先确认解释器发现结果，再运行 `--runtime`。不要贸然创建新的 Linux venv，以免遮蔽已有 conda 环境及其 GPU 加速能力。

---

## 3. 网页 / 曲库启动器 `start-score-browser`

```bash
./score-browser/start-score-browser.sh
:: Windows：双击 score-browser\start-score-browser.cmd
```

无命令行开关；启动本地网页服务并打开浏览器（默认端口 `8317`，实际地址/端口以启动日志为准，端口占用时服务端会探测顺延；Windows 启动器处理回退，Linux 薄启动器固定打开 8317）。机器配置、数据/授权根、`JP_ALLOWED_ROOTS` 等通过 `score-browser/local-env.sh` / `local-env.cmd` 设置（模板 `local-env.*.example`，不入库）。也可直接：

```bash
python3 score-browser/server.py [端口]
```

---

## 4. 导入外部简谱 `import-jp`

```bash
python3 import-jp.py <文件或目录...> [选项]
```

根目录 `import-jp.py` 是包装入口（实际模块 `score-browser/import_jp.py`）。网页端可用首页「导入简谱」或直接粘贴脚本文本，无需命令行。

| 选项 | 作用 |
|---|---|
| `--root <DIR>` | 曲库/产物根（默认按数据根解析） |
| `--name <NAME>` | 指定歌名 |
| `--force` | 覆盖已有谱组（旧 `score.jp` 自动备份） |
| `--dry-run` | 只演练不写盘 |
| `--on-conflict <skip\|overwrite\|rename>` | 同名冲突策略（网页弹窗对应：跳过 / 覆盖留备份 / 另存 `歌名 (2)`） |

---

## 5. 只读自检 `doctor`

```bash
python3 score-browser/doctor.py [--json] [--port N]
```

汇总目录与可写性、node/ffmpeg、Refined/TIFA 解释器与模型、纯钢琴双手谱环境（可选项：设置文件 `piano2jp_py` / `piano2jp_pm2s_repo`、兼容 `PIANO2JP_PY` / `PIANO2JP_PM2S_REPO` 自动探测，并检查 `transkun` 等模块）、HF 缓存边界、固定授权状态、端口、本机选择后端。**只读**：不建目录、不下载模型、不弹授权框、不迁移数据；有失败项时退出码非 0（纯钢琴环境缺失或异常只提醒，不判失败）。`--json` 供工单/CI，`--port` 探测指定端口上的服务。

---

## 6. 机器本地配置 `local-env`

复制模板为同目录真实文件（gitignored）后填写，启动器/安装器启动时自动读取：

- Linux/macOS：`score-browser/local-env.sh`（模板 `local-env.sh.example`）
- Windows：`score-browser/local-env.cmd`（模板 `local-env.cmd.example`）

外部或当前会话已定义的变量优先（模板用 `${VAR:-默认}` / `if not defined` 非覆盖写法）；因此残留的旧全局变量可能盖住 local-env，需要时先清掉旧导出或在会话里显式指定。常用变量见模板注释与上文各节；旧聚合布局用 `SHEET2JP_AI_ROOT`，精确产物根用 `SHEETSAGE2_OUT_ROOT`，新统一数据/状态/运行时根用 `JIANPU_DATA_HOME` / `JIANPU_STATE_HOME` / `JIANPU_RUNTIME_HOME` 等。纯钢琴双手谱两项（`PIANO2JP_PY`、`PIANO2JP_PM2S_REPO`）也可在网页设置页或安装器参数中配置，优先级为设置文件 > 环境变量 > 自动探测。

---

## 7. 钢琴演奏 MIDI → 双手简谱 `audio/piano2jp`

把 Transkun V2 等钢琴演奏 MIDI 经 PM2S 量化、MuseScore 4 导出 MusicXML，再排成 jpFun 两行右手/左手简谱。可选依赖（`partitura`、`mido`、`numpy`、`pretty_midi`）、外部 PM2S 仓库与详细说明见 [`audio/piano2jp/README.md`](audio/piano2jp/README.md)。

```bash
python audio/piano2jp/piano2jp.py all \
  --performance-midi perf/solo-piano.mid \
  --pm2s-repo /path/to/PM2S \
  --out-dir out/solo-piano \
  --title "熟睡的猫" --tempo 75 --bars-per-line 6 \
  --curve-start-bar 63 --curve-end-bar 69
```

| 子命令 | 作用 |
|---|---|
| `quantize` | 演奏 MIDI → PM2S 量化 `score.mid` + `summary.json`（需要 PM2S 仓库及依赖） |
| `fixed-midi` | 把带速度变化的 `score.mid` 压成固定 BPM MIDI |
| `musicxml` | 固定 BPM MIDI → MusicXML（调用 MuseScore 4 命令行，可用 `--musescore` 指定） |
| `jp` | MusicXML + `score.mid` → `.jp`（`--bars-per-line` 默认 6，A4 标准页面；`--curve-start-bar` 等生成 `@tempoCurve`） |
| `all` | 一次跑完 `quantize → musicxml → jp` |

常用选项：`--bars-per-line 6`、`--tempo 75`、`--key` / `--meter` 覆盖元数据；速度曲线用 `--curve-start-bar` / `--curve-end-bar`、`--curve-window 1.5`、`--curve-step 0.5`、`--curve-start-bpm`、`--curve-text "rit."`；也可用 `--curve-start-qn` / `--curve-end-qn` 直接指定拍位。
