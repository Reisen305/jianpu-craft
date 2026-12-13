#!/usr/bin/env python3
"""把「参考谱的音符」与「我们转写的旋律」按**首调数字**对账。

为什么比首调而不是绝对音高
--------------------------
2026-10-22 的教训：`城里的月光1.png` 上写着 `1=G`，而同一首音频的 chroma 与
`chord.lab` 明确是 **Bb**（差小三度）。参考谱是给人唱的移调版本（或音频是移调
翻唱），**绝对音高直接对账会得出「全线错音」的假结论**。首调数字（1–7 相对主音）
把这种整体移调抹掉，剩下的差异才是真正要查的谱面问题。

两种对账模式
------------
1. **degree 模式（默认）**：两边各自按自己的主音换算成首调数字（`1`/`#4`/`b7`…）
   再对齐 → 整体移调无影响。这是跨调对照唯一可信的比法。
2. **midi 模式**：外加一个全局半音偏移搜索（`--shift auto`），适合两边同调、
   只想确认没必要移调的情形（凰华 就是这种：0 偏移最优，且远好于其它候选）。

输出
----
* 总一致率（以参考谱的音数为分母，同时也给以我们的音数为分母）；
* **分段表**：按参考谱的「行」（system）分别统计，一眼看出差异集中在哪一段；
* **调性偏移剖面**：滑动窗口内各自的最优半音偏移，用来发现「音频中途升 key、
  而纸谱没升」这种整体差；
* 前若干处不一致的明细（`--show N`）。

用法
----
  # 参考：矢量 PDF 抽出的 TSV（score_pdf_vec.py --tsv）
  python score_pdf_vec.py 谱.pdf --tsv ref.tsv
  python compare_melody.py --ref ref.tsv --ours <歌曲目录>/melody_full.lab

  # 参考谱写了 1=G，音频是 Bb：degree 模式天然免疫，直接比就行
  python compare_melody.py --ref ref.tsv --ours melody_vocal.lab --ref-key G

  # 只想看「到底差几个半音」，不换算首调
  python compare_melody.py --ref ref.tsv --ours melody_full.lab --mode midi --shift auto

目录里若有 `key.lab`（SheetSage2 输出），`--ours-key auto` 会读它第一行的调；
读不到就退回 `--ours-key C`。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from difflib import SequenceMatcher
from pathlib import Path

# ------------------------------------------------------------------ 主音/音级
# 音名 → 半音（C=0）
NOTE_SEMI = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
# 大调音阶里各半音位置对应的级数
MAJOR_DEGREE = {0: "1", 2: "2", 4: "3", 5: "4", 7: "5", 9: "6", 11: "7"}

# 升降号优先用升号（中文简谱习惯 #1/#2/#4/#5/#6），b 作为可选风格
SHARP_FIRST = {1: "#1", 3: "#2", 6: "#4", 8: "#5", 10: "#6"}
FLAT_FIRST = {1: "b2", 3: "b3", 6: "b5", 8: "b6", 10: "b7"}


def parse_key(text: str) -> tuple[int, str]:
    """'G' / 'Bb' / '1=G' / 'F#:major' / 'C:major' → (主音音级 0-11, 原始字符串)"""
    if text is None:
        return 0, "C"
    t = text.strip()
    # key.lab 形如 "0.010000  86.000000  C:major"
    m = re.search(r"([A-Ga-g])([#b]?)", t)
    if not m:
        return 0, "C"
    letter = m.group(1).upper()
    acc = m.group(2)
    pc = NOTE_SEMI[letter] + (1 if acc == "#" else -1 if acc == "b" else 0)
    return pc % 12, f"{letter}{acc}"


def degree_of(midi: int, tonic_pc: int, flats: bool = False) -> str:
    """MIDI 音高 → 首调数字（不含八度）。tonic_pc 是主音的音级。"""
    pc = (midi - tonic_pc) % 12
    if pc in MAJOR_DEGREE:
        return MAJOR_DEGREE[pc]
    table = FLAT_FIRST if flats else SHARP_FIRST
    return table.get(pc, "?")


def octave_of(midi: int, tonic_pc: int) -> int:
    """相对主音的八度（同调对照时用来发现八度错位）"""
    return (midi - tonic_pc) // 12


# ------------------------------------------------------------------ 读入
def read_ref_tsv(path: str) -> list[dict]:
    """读 score_pdf_vec.py --tsv 的输出：page system measure x dname midi dia"""
    rows = []
    lines = Path(path).read_text(encoding="utf-8", errors="ignore").splitlines()
    if not lines:
        return rows
    header = lines[0].split("\t")
    idx = {name: i for i, name in enumerate(header)}
    need = ("midi",)
    if not all(k in idx for k in need):
        raise SystemExit(f"{path}: 表头里找不到 midi 列（拿到 {header}）")
    for line in lines[1:]:
        p = line.split("\t")
        if len(p) <= idx["midi"]:
            continue
        try:
            midi = int(float(p[idx["midi"]]))
        except ValueError:
            continue
        rows.append(dict(
            midi=midi,
            page=int(float(p[idx["page"]])) if "page" in idx and p[idx["page"]] else 0,
            system=int(float(p[idx["system"]])) if "system" in idx and p[idx["system"]] else 0,
            measure=int(float(p[idx["measure"]])) if "measure" in idx and p[idx["measure"]] else 0,
            dname=p[idx["dname"]] if "dname" in idx else "",
        ))
    return rows


def read_lab(path: str) -> list[dict]:
    """读 SheetSage2 的 melody_*.lab / beat.lab 类文件（whitespace 分隔，第三列是 MIDI）"""
    rows = []
    for line in Path(path).read_text(encoding="utf-8", errors="ignore").splitlines():
        p = line.split()
        if len(p) < 3:
            continue
        try:
            start, end, midi = float(p[0]), float(p[1]), int(float(p[2]))
        except ValueError:
            continue
        rows.append(dict(midi=midi, start=start, end=end))
    return rows


def read_ours_key(path: str) -> str | None:
    """从歌曲目录的 key.lab 读第一个调（取出现时间最早的那一段）"""
    kl = Path(path) / "key.lab"
    if not kl.exists():
        return None
    best = None
    for line in kl.read_text(encoding="utf-8", errors="ignore").splitlines():
        p = line.split()
        if len(p) < 3:
            continue
        try:
            t = float(p[0])
        except ValueError:
            continue
        if best is None or t < best[0]:
            best = (t, p[2])
    return best[1] if best else None


# ------------------------------------------------------------------ 对齐
def align(seq_a, seq_b):
    """返回 (matched, ratio_a, ratio_b, ops, matched_flags_a)"""
    sm = SequenceMatcher(a=seq_a, b=seq_b, autojunk=False)
    blocks = sm.get_matching_blocks()
    matched = sum(b.size for b in blocks)
    flags = [False] * len(seq_a)
    for b in blocks:
        for k in range(b.a, b.a + b.size):
            flags[k] = True
    return matched, matched / max(1, len(seq_a)), matched / max(1, len(seq_b)), sm.get_opcodes(), flags


def shift_profile(ref_midis, our_midis, window=30, step=10, span=(-4, 5), radius=90):
    """滑动窗口：每段各自找最优半音偏移，用来发现中途升/降 key。

    关键：**只在对应的邻域里搜**。两边都是时间顺序的，所以参考的第 a 个音大致
    对应我们的第 a/len(ref)*len(our) 个音；以它为中心取 radius 个音做局部比对。
    （早期版本拿整条我们的序列去搜，结果 -4 因为巧合到处"最优"，剖面全是噪声。）
    """
    out = []
    n_ref, n_our = len(ref_midis), len(our_midis)
    if n_ref < window or n_our == 0:
        return out
    for a in range(0, n_ref - window + 1, step):
        proj = a / max(1, n_ref - 1) * (n_our - 1)
        lo = max(0, int(proj) - radius)
        hi = min(n_our, int(proj) + window + radius)
        seg_ours = our_midis[lo:hi]
        if len(seg_ours) < 5:
            continue
        seg = ref_midis[a:a + window]
        best = None
        for s in range(span[0], span[1] + 1):
            m, _, _, _, _ = align(seg, [x + s for x in seg_ours])
            if best is None or m > best[1]:
                best = (s, m)
        out.append(dict(at=a, shift=best[0], matched=best[1], of=len(seg),
                        conf=best[1] / window))
    return out


def local_shift_segments(profile, total, min_conf=0.45, min_len=2):
    """把滑窗偏移剖面压成「连续段」：[(起始下标, 结束下标, 半音偏移)]

    低置信度的窗口沿用前一段；只有连续 min_len 个窗口一致才承认换调，
    避免把个别装饰音造成的抖动当成升 key。
    """
    if not profile:
        return [(0, total - 1, 0)]
    # 1) 先按合并相邻同 shift 的方式压成 run
    runs = []
    for p in profile:
        s = p["shift"] if p["conf"] >= min_conf else None
        if runs and (s is None or runs[-1][0] == s):
            runs[-1][1] = p["at"]
            if s is not None:
                runs[-1][2] += 1
        else:
            runs.append([s, p["at"], 1])
    # 2) 太短或未知的 run 归并到前一个（开头则归并到后一个）
    clean = []
    for r in runs:
        if r[0] is None or r[2] < min_len:
            if clean:
                clean[-1][1] = r[1]
            else:
                clean.append([None, r[1], 0])
        else:
            clean.append(r)
    if clean and clean[0][0] is None:
        nxt = next((c[0] for c in clean if c[0] is not None), 0)
        clean[0][0] = nxt
    segs = []
    for i, (shift, at, _) in enumerate(clean):
        start = 0 if i == 0 else clean[i - 1][1]
        end = clean[i + 1][1] if i + 1 < len(clean) else total - 1
        segs.append((start, end, shift if shift is not None else 0))
    return segs


def piecewise_shift(ref_midis, our_midis, span=(-4, 5), window=30, step=10):
    """返回 (segments, shifted_our_midis, profile)：
    按参考谱序号分段的半音偏移，套到我们的音高上。"""
    profile = shift_profile(ref_midis, our_midis, window=window, step=step, span=span)
    segs = local_shift_segments(profile, len(ref_midis))
    shifted = apply_segments(segs, our_midis, len(ref_midis))
    return segs, shifted, profile


def _ref_to_our_map(ops, n_ref, n_our):
    """由对齐结果建「参考序号 → 我们的序号」的单调映射（等值块当锚点，块间线性插值）"""
    anchors = [(0, 0)]
    for tag, i1, i2, j1, j2 in ops:
        if tag == "equal" and i2 > i1:
            anchors.append((i1, j1))
            anchors.append((i2 - 1, j2 - 1))
    anchors.append((n_ref - 1, n_our - 1))
    anchors.sort()
    # 去重 + 保证 j 单调
    dedup = []
    for a, b in anchors:
        if dedup and a <= dedup[-1][0]:
            if b > dedup[-1][1]:
                dedup[-1] = (dedup[-1][0], b)
            continue
        dedup.append((a, max(b, dedup[-1][1]) if dedup else b))

    def f(i: float) -> float:
        if i <= dedup[0][0]:
            return dedup[0][1]
        for k in range(len(dedup) - 1):
            a0, b0 = dedup[k]
            a1, b1 = dedup[k + 1]
            if a0 <= i <= a1:
                if a1 == a0:
                    return b1
                return b0 + (b1 - b0) * (i - a0) / (a1 - a0)
        return dedup[-1][1]

    return f


def apply_segments(segs, our_midis, n_ref, ref2our=None):
    """把分段半音偏移作用到我们的音高序列上（默认按线性比例定位对应段）"""
    n_our = len(our_midis)
    shifted = []
    for i, m in enumerate(our_midis):
        if ref2our is not None:
            r = ref2our(i)
        else:
            r = (i / max(1, n_our - 1)) * (n_ref - 1)
        s = 0
        for a, b, sh in segs:
            if a <= r <= b:
                s = sh
                break
        shifted.append(m + s)
    return shifted


# ------------------------------------------------------------------ 主流程
def main(argv=None) -> int:
    ap = argparse.ArgumentParser(
        description="参考谱 vs 转写旋律：按首调数字（默认）或绝对音高对账")
    ap.add_argument("--ref", required=True,
                    help="参考谱音符：score_pdf_vec.py 导出的 TSV")
    ap.add_argument("--ours", required=True,
                    help="我们的旋律 lab：melody_full.lab / melody_vocal.lab，或歌曲目录")
    ap.add_argument("--mode", choices=("degree", "midi"), default="degree",
                    help="degree=比首调数字（跨移调，默认）；midi=比绝对音高")
    ap.add_argument("--ref-key", default=None,
                    help="参考谱的调（如 G / Bb / 1=G）。缺省按 C 处理（无调号）")
    ap.add_argument("--ours-key", default="auto",
                    help="我们的调：auto 读 key.lab；也可直接给 G / Bb / C")
    ap.add_argument("--flats", action="store_true", help="变化音用 b 而不是 #（b3/b6/b7）")
    ap.add_argument("--shift", default="auto",
                    help="midi 模式的半音偏移：auto 搜索 / 0 / 整数")
    ap.add_argument("--rekey", choices=("auto", "global", "local"), default="auto",
                    help="degree 模式如何处理移调：global=只按各自主音换算（整体移调免疫）；"
                         "local=另外检测中途升降 key 并分段归位；auto=分段明显更优时才用分段（默认）")
    ap.add_argument("--shift-span", default="-6..6", help="auto 搜索范围，如 -6..6")
    ap.add_argument("--show", type=int, default=8, help="打印前 N 处不一致的明细")
    ap.add_argument("--sections", action="store_true", default=True,
                    help="输出按参考谱「行」的分段表（默认开）")
    ap.add_argument("--no-sections", dest="sections", action="store_false")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args(argv)

    # ---- 读参考谱
    ref_rows = read_ref_tsv(args.ref)
    if not ref_rows:
        raise SystemExit(f"{args.ref}: 没读到音符")
    ref_midis = [r["midi"] for r in ref_rows]

    # ---- 读我们的旋律
    ours_path = Path(args.ours)
    if ours_path.is_dir():
        for name in ("melody_vocal.lab", "melody_full.lab", "melody_instrumental.lab"):
            if (ours_path / name).exists():
                ours_path = ours_path / name
                break
        else:
            raise SystemExit(f"{args.ours}: 目录里没有 melody_*.lab")
    our_rows = read_lab(str(ours_path))
    if not our_rows:
        raise SystemExit(f"{ours_path}: 没读到音符")
    our_midis = [r["midi"] for r in our_rows]

    # ---- 调
    ref_pc, ref_key_str = parse_key(args.ref_key) if args.ref_key else (0, "C(无调号)")
    if args.ours_key.strip().lower() == "auto":
        k = read_ours_key(str(ours_path.parent))
        our_pc, our_key_str = parse_key(k) if k else (0, "C(未知)")
        our_key_src = f"key.lab={k}" if k else "缺 key.lab，按 C"
    else:
        our_pc, our_key_str = parse_key(args.ours_key)
        our_key_src = "命令行指定"

    # ---- 全局半音偏移（midi 模式用）
    shift = 0
    shift_table = []
    if args.mode == "midi":
        lo, hi = (int(x) for x in args.shift_span.split(".."))
        if args.shift.strip().lower() == "auto":
            best = None
            for s in range(lo, hi + 1):
                m, ra, _, _, _ = align(ref_midis, [x + s for x in our_midis])
                shift_table.append(dict(shift=s, matched=m, ratio=ra))
                if best is None or m > best[1]:
                    best = (s, m, ra)
            shift = best[0]
        else:
            shift = int(args.shift)

    # ---- 序列化
    segs = []
    profile = []
    rekey_used = "global"
    if args.mode == "degree":
        seq_ref = [degree_of(m, ref_pc, args.flats) for m in ref_midis]
        seq_our = [degree_of(m, our_pc, args.flats) for m in our_midis]
        matched0, ra0, _, _, _ = align(seq_ref, seq_our)
        if args.rekey in ("local", "auto"):
            # 1) 粗分段（按线性比例定位）
            profile = shift_profile(ref_midis, our_midis)
            segs = local_shift_segments(profile, len(ref_midis))
            shifted = apply_segments(segs, our_midis, len(ref_midis))
            deg_local = [degree_of(m, our_pc, args.flats) for m in shifted]
            m1, ra1, _, ops1, _ = align(seq_ref, deg_local)
            # 2) 用第一次对齐的单调映射再精修一遍
            if ops1:
                r2o = _ref_to_our_map(ops1, len(ref_midis), len(our_midis))
                shifted = apply_segments(segs, our_midis, len(ref_midis), ref2our=r2o)
                deg_local = [degree_of(m, our_pc, args.flats) for m in shifted]
                m2, ra2, _, ops2, flags2 = align(seq_ref, deg_local)
                if m2 >= m1:
                    m1, ra1, ops1, flags1 = m2, ra2, ops2, flags2
                else:
                    flags1 = align(seq_ref, deg_local)[4]
            else:
                m1, ra1, flags1 = matched0, ra0, align(seq_ref, seq_our)[4]
            # auto：分段要「明显」更好才采用（相对提升 ≥8%）
            if args.rekey == "local" or (m1 > matched0 * 1.08 and len(segs) > 1):
                seq_our = deg_local
                rekey_used = "local"
                matched, ra, rb, ops, flags = m1, ra1, m1 / max(1, len(seq_our)), ops1, flags1
            else:
                matched, ra, rb, ops, flags = align(seq_ref, seq_our)
        else:
            matched, ra, rb, ops, flags = align(seq_ref, seq_our)
    else:
        seq_ref = ref_midis
        seq_our = [m + shift for m in our_midis]
        matched, ra, rb, ops, flags = align(seq_ref, seq_our)

    # 调性偏移剖面：midi 模式必给；degree 模式在检测到中途移调时也给
    if not profile and (args.mode == "midi" or rekey_used == "local"):
        profile = shift_profile(ref_midis, our_midis)

    # ---- 分段（按参考谱的行）
    sections = []
    if args.sections:
        keys = []
        for r in ref_rows:
            k = (r["page"], r["system"])
            if not keys or keys[-1] != k:
                keys.append(k)
        start = 0
        for k in keys:
            n = sum(1 for r in ref_rows[start:] if (r["page"], r["system"]) == k)
            seg_flags = flags[start:start + n]
            sections.append(dict(
                page=k[0], system=k[1], n=n,
                matched=sum(seg_flags),
                ratio=(sum(seg_flags) / n) if n else 0.0,
                start_index=start,
            ))
            start += n
        # 上面按「连续相同 key」聚合，若某行被跳过（无符头）则 n=0，直接滤掉
        sections = [s for s in sections if s["n"] > 0]

    # ---- 差异明细
    mismatches = []
    for tag, i1, i2, j1, j2 in ops:
        if tag == "equal":
            continue
        mismatches.append(dict(
            kind=tag,
            ref=seq_ref[i1:i2], ours=seq_our[j1:j2],
            ref_at=i1, ours_at=j1,
            ref_time=[our_rows[min(j1, len(our_rows) - 1)]["start"]] if our_rows else [],
        ))

    result = dict(
        mode=args.mode,
        ref=dict(path=args.ref, notes=len(ref_midis), key=ref_key_str),
        ours=dict(path=str(ours_path), notes=len(our_midis), key=our_key_str, key_src=our_key_src,
                  file=ours_path.name),
        shift=shift if args.mode == "midi" else None,
        shift_table=shift_table,
        matched=matched,
        ratio_of_ref=ra,
        ratio_of_ours=rb,
        sections=sections,
        shift_profile=profile,
        mismatches=mismatches[:max(args.show, 0)],
        mismatch_count=len(mismatches),
    )

    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=1))
        return 0

    # ---- 人读输出
    print(f"参考谱 : {args.ref}")
    print(f"          {len(ref_midis)} 音，调 {ref_key_str}")
    print(f"我们的 : {ours_path}")
    print(f"          {len(our_midis)} 音，调 {our_key_str}（{our_key_src}）")
    if args.mode == "midi":
        print(f"半音偏移: {shift:+d}" + ("（自动搜索）" if args.shift.strip().lower() == "auto" else "（指定）"))
        if shift_table:
            top = sorted(shift_table, key=lambda d: -d["matched"])[:3]
            print("          候选：" + "，".join(
                f"{d['shift']:+d}→{d['matched']}音({100 * d['ratio']:.0f}%)" for d in top))
    print()
    print(f"对齐一致 : {matched} 音"
          f"（占参考 {100 * ra:.1f}%，占我们 {100 * rb:.1f}%）"
          f"    差异块 {len(mismatches)} 处")

    if sections:
        print()
        print("分段（按参考谱的行）:")
        worst = sorted(sections, key=lambda s: s["ratio"])[:5]
        for s in sections:
            bar = "█" * int(round(s["ratio"] * 20))
            mark = " ←低" if s in worst and s["ratio"] < 0.6 else ""
            print(f"  p{s['page']} 行{s['system']:<2d} {s['n']:3d}音 "
                  f"{100 * s['ratio']:5.1f}% {bar:<20s}{mark}")

    if profile:
        print()
        print("调性偏移剖面（窗口内最优半音偏移，用来发现中途升/降 key）:")
        line = "".join(f"{p['shift']:+d}" if p["shift"] else " ." for p in profile)
        print(f"  {line}")
        print(f"  窗口起点 {profile[0]['at']} → {profile[-1]['at']}（每格一个窗口）")

    if mismatches and args.show > 0:
        print()
        print(f"前 {min(args.show, len(mismatches))} 处不一致:")
        for m in mismatches[:args.show]:
            r = " ".join(str(x) for x in m["ref"][:12])
            o = " ".join(str(x) for x in m["ours"][:12])
            if len(m["ref"]) > 12:
                r += " …"
            if len(m["ours"]) > 12:
                o += " …"
            t = f" @{m['ref_time'][0]:.1f}s" if m["ref_time"] else ""
            print(f"  [{m['kind']}] 参考 {r}  |  我们 {o}{t}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
