# 简谱工坊（Jianpu Craft）

**把音频变成可编辑的简谱。** Jianpu Craft 是一套本地运行的音乐转写与乐谱整理工具：SheetSage2-Refined 生成音乐标注，`sheet2jp` 将标注转换为 `jpfun` 简谱脚本，`jpfun` 负责简谱编译、自动排版与 SVG 渲染，`score-browser` 提供本地曲库浏览、试听和编辑界面。

项目面向希望在自己的电脑上处理音频和乐谱的用户。音频、转写产物和用户状态保存在本机；模型权重由上游单独提供，不随本项目源码仓库分发。

<img width="900" alt="新版歌曲工作台：左侧为简谱源码，右侧为实时排版预览" src="docs/images/score-browser-song-page.png">

## 能做什么

- **音频转写**：从歌曲音频生成音符、节拍、小节、调性等标注；纯钢琴曲可在网页里追加生成双手简谱。
- **简谱排版**：生成固定调与首调简谱，可选择八度检查等处理。
- **本地曲库**：在浏览器中浏览、试听、查看和编辑已生成的产物。
- **导入与导出**：导入 `.jp` / `.jpfun`，下载简谱、SVG、PNG、PDF 等已有产物。
- **可选分析**：Tsumugi-Chords 和弦补充、Tsumugi-Genres 题材标签、stem 分离、TIFA 音频/歌词工具、五线谱输出、纯钢琴音频 → 双手简谱转写，以及钢琴演奏 MIDI → 双手简谱工作流。部分功能需要额外依赖或模型。

> **能力边界**：SheetSage2-Refined 主要面向单旋律转写，输出仍需人工校对；转写结果的时间轴可能存在系统性偏移，具体表现因曲目而异，部分曲目与原曲时间基本一致。转写默认使用 CPU；GPU 能否使用及其性能取决于显卡、驱动和 PyTorch 构建。

## 快速开始

> **不想装 Git / Node / Python？** Windows x64 有免安装包：在 [Releases](https://github.com/Reisen305/jianpu-craft/releases/latest) 下载 `jianpu-craft-v*-win-x64-preview.zip`，解压后双击 `启动简谱工坊.cmd`。包里带便携 Node 22 与 CPython 3.12，曲库、试听、编辑和排版编译开箱可用；**不含**转写运行时与模型权重，需要转写仍按下面的源码安装。校验和见同一页的 `SHA256SUMS.txt`。

### 1. 准备环境

安装以下依赖：

- Git
- Node.js 18+ 和 npm
- Python 3.10+
- FFmpeg

安装器会检查这些依赖，并在需要时准备网页编译依赖。缺少系统级依赖时，它会给出安装提示，不会自动调用 `sudo` 安装。

### 2. 获取项目

```
git clone https://github.com/Reisen305/jianpu-craft.git
cd jianpu-craft
```

Windows 用户也可以通过 Git 客户端克隆仓库，然后进入仓库目录。

### 3. 准备网页依赖

在仓库根目录运行：

- Linux：`./install.sh`
- Windows：双击 `install.cmd`

默认模式会检查基础依赖，并在网页编译依赖缺失时补装。它不会自动创建转写 Python 环境、安装 PyTorch 或下载模型。

### 4. 启动曲库

- Linux：`./score-browser/start-score-browser.sh`
- Windows：双击 `score-browser\start-score-browser.cmd`

浏览器会打开本地曲库。默认端口为 `8317`，实际访问地址以启动日志为准。

网页曲库、试听、简谱编辑和 jpfun 排版编译可以直接使用。

### 5. 可选：启用音频转写

如果需要将音频转换为简谱，再准备转写运行时：

- Linux：`./install.sh --runtime`
- Windows：`install.cmd --runtime`

安装器会优先复用已有的可用 Python 环境；确实没有时才创建托管运行时。

准备完成后，运行仓库根目录的转写启动器：

- Linux：`./start-sheetsage2.sh`
- Windows：双击 `start-sheetsage2.cmd`

首次使用相应模型时，系统会按需下载模型权重。

**更新项目代码后，请重启正在运行的网页服务和转写进程，让新代码生效。**

## 新版前端（工作台）

仓库内置了新版曲库工作台，现在是默认界面：启动服务后访问 `http://127.0.0.1:<端口>/` 会自动进入新版（`/next/`）。旧界面仍保留在 `/legacy/`，新旧界面的入口都放在设置页里。

新版工作台覆盖曲库浏览与筛选、按谱试听与原曲播放、简谱与五线谱实时预览、大图查看、播放跟随高亮和点谱定位；歌曲页采用编辑与预览并排的双栏布局，可编辑保存脚本、实时预览草稿并重排谱面，也支持词行配词与固化 / 解除、假名注音、补唱名、八度预览与应用、和弦来源切换、重切节奏、派生谱生成、歌曲备注、歌单与看板、谱组管理、删除歌曲、导入简谱、添加转写任务、下载与批量导出，以及本机目录授权、GPU 和音频裁判设置。底部播放条可切回曲库或换歌后继续播放，支持按谱合成试听、原曲 / 钢琴混音、音色 / 速度 / 音量记忆、A-B 循环和分声部静音、独奏与音量调整。

构建产物已随仓库提供，不需要单独构建。需要修改前端源码时：

```bash
cd score-browser/frontend
npm install
npm run build                 # 输出到 score-browser/static/next/
npm run check                 # 可选类型检查
```

开发时先启动曲库服务，再在 `score-browser/frontend` 下运行 Vite（代理会处理回环 Host 与 Origin 校验）：

```bash
JIANPU_BACKEND=http://127.0.0.1:8317 npm run dev
```

Windows PowerShell 使用 `$env:JIANPU_BACKEND='http://127.0.0.1:8317'; npm run dev`，然后打开 `http://127.0.0.1:5600/next/`。完整说明与端口说明见 [`score-browser/frontend/README.md`](score-browser/frontend/README.md)。

## 模型与可选功能

模型权重不包含在源码仓库中。首次运行相应功能时，上游组件会按需下载权重；也可以配置已有的本地模型目录。

| 组件                 | 用途                 | 说明                          |
| ------------------ | ------------------ | --------------------------- |
| SheetSage2-Refined | 音频转写               | 主转写组件；需要可用的 Python 运行时和模型权重 |
| Tsumugi-Chords     | 和弦补充               | 可选；通过转写启动器的 `--chords` 启用   |
| Tsumugi-Genres     | 题材标签               | 可选；默认流程可生成题材结果，缺少依赖或模型时会提示  |
| Demucs             | stem 分离            | 可选；用于分 stem 等流程，需要额外依赖      |
| TIFA               | 音频/歌词相关工具          | 可选；依赖独立运行环境与模型              |
| Playwright         | PNG / PDF / 五线谱等输出 | 可选；缺少时部分流程会降级为 JP / SVG     |
| PM2S + MuseScore 4 | 纯钢琴音频 → 双手简谱 | 可选；在网页转写弹窗追加「纯钢琴双手谱」，或经 `audio/piano2jp/` 脚本生成 |

首次转写可能需要下载数 GB 级别的模型权重，具体体积随上游版本变化。模型缓存可通过 `HF_HOME` / `HF_HUB_CACHE` 配置；已有 Refined 模型目录可用 `REFINED_MODEL` 指定。

纯钢琴双手谱所需的已装 Transkun 解释器与 PM2S 仓库，可在网页设置页「纯钢琴双手谱环境」填写（支持保存与一键检测），也可用 `install.sh` / `install.cmd` 的 `--piano2jp-py` / `--piano2jp-pm2s` 写入设置，或继续用 `PIANO2JP_PY` / `PIANO2JP_PM2S_REPO` 环境变量；`doctor.py` 会一并检查。

### GPU

转写默认使用 CPU。准备好匹配当前平台的 PyTorch GPU 环境后，可通过 `--device auto` 或 `--device cuda[:N]` 尝试 GPU。

CUDA 与 ROCm 轮子不可互换；GPU 支持和性能取决于操作系统、显卡、驱动、PyTorch 构建及音频长度。GPU 运行失败时，部分路径会回退 CPU，但不应据此推断所有可选功能都能自动回退。

## 本地文件访问与隐私

- 网页服务默认只监听 `127.0.0.1`，不是面向公网或局域网的 Web 服务。不要在未配置认证、反向代理和网络访问控制的情况下对外暴露。
- 服务端对本机文件访问实行允许根限制。需要访问额外音乐目录时，可在设置页使用系统目录选择授权，或按需配置 `JP_ALLOWED_ROOTS`。
- 长期固定的目录授权保存在设备本地的状态目录；它不是跨设备通用授权，也不建议随漫游配置同步。
- 旧版本的 `score-browser/allowed_roots.txt` 会作为只读回退来源；新授权写入新状态目录，旧文件不会自动删除。

## 文档

- [命令行参数参考](COMMANDS.md)：转写启动器、安装器、网页启动器、导入与自检脚本的常用参数，以及 local-env 机器本地配置。
- [jpFun 语法规范](https://madderscientist.github.io/jpFun/docs/reference/grammar/)：上游 jpFun 的在线语法手册。
- [jpFun 上游仓库](https://github.com/madderscientist/jpFun)
- [第三方归属与许可](NOTICE)

## 许可证

Jianpu Craft 自有项目代码采用 [Apache License 2.0](LICENSE)。第三方代码、字体、音源和模型权重各自适用其原有许可证；Apache-2.0 不会覆盖或重新许可第三方模型权重。

- SheetSage2-Refined、MERT 系列及 Tsumugi 相关模型权重中有采用 **CC BY-NC 4.0** 的资产，仅限非商业用途，并须遵守署名和许可证要求。
- 上游代码采用 MIT 等许可，不代表对应模型权重也采用相同许可。
- TIFA 预训练模型的再分发许可需以其上游说明为准；不确定时不要自行再分发。

请同时阅读 [NOTICE](NOTICE) 和相关上游许可证；商业用途应先向相应权利方取得许可。
