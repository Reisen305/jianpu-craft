#!/usr/bin/env python3
"""audio/piano2jp 的轻量单元测试（不依赖外部模型，可单独运行）。"""
from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import mido  # noqa: E402

from build_jpfun import (  # noqa: E402
    bar_weight,
    build_bars,
    build_jpfun,
    emit_event,
    jp_note,
    key_to_pc,
    load_score_data,
    plan_line_breaks,
    plan_tempo_curve,
    split_units,
)
from piano2jp import _curve_beats_in_qn, make_fixed_tempo_midi  # noqa: E402
from piano2hands_transcribe import (  # noqa: E402
    DEFAULT_CURVE_GROUP,
    DEFAULT_GROUP,
    _jp_command,
)
from pm2s_quantize import _tempo_changes_from_time_tick  # noqa: E402
from ref_quantize import (  # noqa: E402
    parse_key_changes,
    quantize_notes,
    write_score_midi,
)
from sheet_prior import derive_auto_structure, load_structure_prior  # noqa: E402
from tempo_curve import extract_tempo_anchors, fit_tempo_curve, read_midi_meta  # noqa: E402


class SpellingTest(unittest.TestCase):
    def test_ab_major_scale(self):
        self.assertEqual(key_to_pc("Ab"), 8)
        # 1=Ab：Ab4=68 → 1，Bb4=70 → 2，C5=72 → 3，Db5=73 → 4，Eb5=75 → 5 ...
        self.assertEqual(jp_note(68, 8), "1")
        self.assertEqual(jp_note(70, 8), "2")
        self.assertEqual(jp_note(72, 8), "3")
        self.assertEqual(jp_note(73, 8), "4")
        self.assertEqual(jp_note(75, 8), "5")
        self.assertEqual(jp_note(77, 8), "6")
        self.assertEqual(jp_note(79, 8), "7")
        self.assertEqual(jp_note(69, 8), "#1")
        self.assertEqual(jp_note(71, 8), "b3")
        self.assertEqual(jp_note(80, 8), "1'")
        self.assertEqual(jp_note(56, 8), "1,")


class LineBreakTest(unittest.TestCase):
    def test_chord_annotations_do_not_add_width(self):
        self.assertEqual(bar_weight("@up({1,},{3,}) 1/ 2//"), bar_weight("1/ 2//"))

    def test_dense_bars_break_earlier_than_sparse_bars(self):
        dense = [[" ".join([f"{i}"] * 30), "1"] for i in range(6)]
        self.assertEqual(plan_line_breaks(dense), {2})
        sparse = [["1 2", "1 2"] for _ in range(8)]
        self.assertEqual(plan_line_breaks(sparse), {5})

    def test_two_hands_share_the_denser_side_and_fixed_mode_still_works(self):
        bars = [[f"1 2 3 4", "1 2"] for _ in range(9)]
        self.assertEqual(plan_line_breaks(bars, bars_per_line=4), {3, 7})
        self.assertEqual(plan_line_breaks([["1"] * 2 for _ in range(3)], bars_per_line=1), {0, 1})


class MeterTest(unittest.TestCase):
    def test_long_note_splits_to_dashes(self):
        # 每拍 8 格：3/4 的全小节长音 24 格 = 1 拍音符 + 两根增时线
        self.assertEqual(split_units(24), [(8, "", False), (8, "-", True), (8, "-", True)])
        self.assertEqual(sum(u for u, _, _ in split_units(32)), 32)

    def test_unrepresentable_tail_uses_rest_instead_of_reattacking(self):
        # 5 格/13 格不能被增时线精确表示，末尾 1 格用休止补时，不能把同一音再写一次。
        self.assertEqual(split_units(5), [(4, "/", False)])
        self.assertEqual(split_units(13), [(12, ".", False)])
        for k in (5, 13, 21):
            tokens = emit_event([60], k, key_to_pc("C"))
            self.assertEqual(sum(1 for t in tokens if not t.startswith("0") and t != "-"), 1, tokens)
            merged = " ".join(tokens)
            self.assertIn("0///", merged)
            tokens_without_rests = " ".join(t for t in tokens if t != "0///")
            self.assertNotIn("1///", tokens_without_rests)

    def test_cross_bar_hold_is_tied_not_reattacked(self):
        score_data = {
            "notes": [
                {"on": 0.0, "dur": 8.0, "end": 8.0, "pitch": 79, "voice": 1, "staff": 1},
                {"on": 0.0, "dur": 8.0, "end": 8.0, "pitch": 48, "voice": 1, "staff": 2},
            ],
            "measure_bounds": [(0.0, 4.0), (4.0, 8.0)],
            "bar_qn": 4.0,
            "first_bar_start_qn": 0.0,
            "staffs": [1, 2],
        }
        bars, _, ties = build_bars(score_data, key_to_pc("C"), with_ties=True)
        self.assertEqual(len(ties[1]), 1)
        first_label, second_label = ties[1][0]
        self.assertIn(f"@{first_label}", bars[0][0])
        self.assertIn(f"@{second_label}", bars[1][0])
        self.assertNotIn(f"@{second_label}", bars[0][0])

    def test_three_four_bar_is_supported(self):
        score_data = {
            "notes": [
                {"on": 0.0, "dur": 1.0, "end": 1.0, "pitch": 60, "voice": 1, "staff": 1},
                {"on": 1.0, "dur": 2.0, "end": 3.0, "pitch": 48, "voice": 1, "staff": 2},
            ],
            "measure_bounds": [(0.0, 3.0)],
            "bar_qn": 3.0,
            "first_bar_start_qn": 0.0,
            "staffs": [1, 2],
        }
        bars, stats = build_bars(score_data, key_to_pc("C"))
        self.assertEqual(len(bars), 1)
        self.assertEqual(bars[0][0], "1 0 0")
        self.assertEqual(bars[0][1], "0 1, -")
        self.assertEqual(stats["single_events"], 2)

    def test_key_change_re_spells_and_marks_the_modulation_bar(self):
        score_data = {
            "notes": [
                {"on": 0.0, "dur": 4.0, "end": 4.0, "pitch": 67, "voice": 1, "staff": 1},
                {"on": 4.0, "dur": 4.0, "end": 8.0, "pitch": 71, "voice": 1, "staff": 1},
            ],
            "measure_bounds": [(0.0, 4.0), (4.0, 8.0)],
            "bar_qn": 4.0,
            "first_bar_start_qn": 0.0,
            "staffs": [1, 2],
        }
        bars, _ = build_bars(
            score_data,
            key_to_pc("C"),
            tonic_by_bar={1: 0, 2: key_to_pc("E")},
            bar_marks={2: '@mod("1=E")'},
        )
        self.assertEqual(bars[0][0], "5 - - -")
        self.assertEqual(bars[1][0], '@up({5}, @mod("1=E")) - - -')
        self.assertEqual(bars[1][1], "0 0 0 0")


class RefQuantizeTest(unittest.TestCase):
    def test_fit_tempo_curve_follows_beat_times(self):
        import math

        beats = [0.0, 0.85, 1.74, 2.58, 3.47, 4.25]
        bpms = fit_tempo_curve(beats, decimals=3)
        self.assertEqual(len(bpms), len(beats))
        self.assertTrue(all(v > 0 for v in bpms))

        def seg(b0, b1):
            if abs(b1 - b0) < 1e-12:
                return 60.0 / b0
            return 60.0 * math.log(b1 / b0) / (b1 - b0)

        t = 0.0
        for i in range(len(beats) - 1):
            t += seg(bpms[i], bpms[i + 1])
            self.assertLess(abs(t - (beats[i + 1] - beats[0])), 0.08)

    def test_parse_key_changes(self):
        self.assertEqual(parse_key_changes("1:C,37:E", 73), {1: "C", 37: "E"})
        with self.assertRaises(ValueError):
            parse_key_changes("74:E", 73)

    def test_quantize_notes_on_32nd_grid(self):
        qnotes = quantize_notes(
            [{"start": 0.48, "dur": 0.5, "pitch": 60, "vel": 80, "hand": 0}],
            [0.0, 1.0, 2.0, 3.0, 4.0],
            1,
            4,
        )
        self.assertEqual(len(qnotes), 1)
        self.assertEqual(qnotes[0]["on"], 4)
        self.assertEqual(qnotes[0]["off"], 8)

    def test_write_score_midi_with_key_change(self):
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "score.mid"
            write_score_midi(
                [{"hand": 0, "pitch": 60, "on": 0, "off": 2, "vel": 80}],
                p,
                meter=(4, 4),
                key_changes={1: "C", 37: "E"},
                bpm=67.5,
            )
            mid = mido.MidiFile(str(p))
            self.assertEqual(len(mid.tracks), 3)
            meta = mid.tracks[0]
            keys = []
            t = 0
            for msg in meta:
                t += msg.time
                if msg.type == "key_signature":
                    keys.append((t, msg.key))
            self.assertEqual(keys, [(0, "C"), (36 * 4 * 480, "E")])
            notes = [m for m in mid.tracks[1] if m.type == "note_on" and m.velocity > 0]
            self.assertEqual(len(notes), 1)
            self.assertEqual(len(mid.tracks[2]), 1)  # 只有 end_of_track

    def test_write_score_midi_six_eight_bar_ticks(self):
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "score.mid"
            write_score_midi(
                [{"hand": 0, "pitch": 60, "on": 0, "off": 4, "vel": 80}],
                p,
                meter=(6, 8),
                key_changes={1: "C", 3: "E"},
                bpm=72.5,
                grid=4,  # 6/8 下每八分拍 4 格 = 32 分寸
            )
            mid = mido.MidiFile(str(p))
            meta = mid.tracks[0]
            keys = []
            t = 0
            for msg in meta:
                t += msg.time
                if msg.type == "key_signature":
                    keys.append((t, msg.key))
            # 6/8 每小节 = 6 个八分音符 = 3 个四分音符 = 1440 tick；第 3 小节在 2880 tick。
            self.assertEqual(keys, [(0, "C"), (2 * 6 * 240, "E")])
            ons = [m.time for m in mid.tracks[1] if m.type in ("note_on", "note_off")]
            # 1 个八分音符 = 4 格 × 60 tick = 240 tick
            self.assertEqual(ons, [0, 240])

    def test_track_beats_scales_for_six_eight(self):
        from ref_quantize import track_beats

        # 4 小节 6/8，八分拍 0.25s；首拍 0.0，末音结束在 6.0s
        notes = [
            {"start": i * 0.25, "end": i * 0.25 + 0.2, "dur": 0.2, "vel": 80, "hand": i % 2, "pitch": 60}
            for i in range(24)
        ]
        notes[-1]["end"] = 6.0
        notes[-1]["dur"] = 6.0 - notes[-1]["start"]  # 末音结束在 6.0s
        beats = track_beats(notes, total_bars=4, beats_per_bar=6, beat_scale=0.5)
        self.assertEqual(len(beats), 25)
        self.assertAlmostEqual(beats[0], 0.0, places=3)
        self.assertAlmostEqual(beats[-1], 6.0, places=3)
        intervals = [beats[i + 1] - beats[i] for i in range(24)]
        self.assertLess(abs(sorted(intervals)[len(intervals) // 2] - 0.25), 0.04)


class StructurePriorTest(unittest.TestCase):
    def _write_prior(self, root: Path) -> None:
        (root / "meter.lab").write_text(
            "0.5\t4\t4\n3.5\t4\t4\n6.0\t4\t4\n", encoding="utf-8"
        )
        (root / "key.lab").write_text(
            "0.5\t6.0\tC:major\n6.0\t15.0\tE:major\n", encoding="utf-8"
        )
        (root / "downbeat.lab").write_text(
            "0.5\n3.5\n6.0\n9.0\n12.0\n15.0\n", encoding="utf-8"
        )

    def test_meter_and_key_change_scaled_from_old_downbeats(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            self._write_prior(root)
            prior = load_structure_prior(root)
            self.assertEqual(prior["meter"], "4/4")
            result = derive_auto_structure(
                prior,
                start_sec=0.5,
                last_onset_sec=14.8,
                last_end_sec=15.0,
                total_bars=5,
            )
            self.assertEqual(result["meter"], "4/4")
            # 旧 downbeat 2（6.0s）在 6 个旧小节中约占 1/3，缩放到 5 小节后是第 3 小节。
            self.assertEqual(result["key_changes"], {"1": "C", "3": "E"})
            self.assertEqual(result["bar_anchors"], {"3": 6.0})
            self.assertIsNone(result["final_chord_bar"])

    def test_auto_bars_and_final_chord_tail(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            self._write_prior(root)
            prior = load_structure_prior(root)
            result = derive_auto_structure(
                prior,
                start_sec=0.5,
                last_onset_sec=35.7,
                last_end_sec=38.0,
                beat_prior=0.88,
            )
            # 主段 35.2s / (4*0.88s) = 10 小节，最后一个长音再占 1 小节。
            self.assertEqual(result["total_bars"], 11)
            self.assertTrue(result["estimated_bars"])
            self.assertEqual(result["final_chord_bar"], 11)
            self.assertTrue(result["auto_final_chord"])

    def test_auto_final_chord_can_be_disabled_for_single_long_note(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            self._write_prior(root)
            prior = load_structure_prior(root)
            result = derive_auto_structure(
                prior,
                start_sec=0.5,
                last_onset_sec=35.7,
                last_end_sec=38.0,
                beat_prior=0.88,
                auto_final_chord=False,
            )
            # 末尾只是单音延续时不额外留一个尾和弦小节。
            self.assertEqual(result["total_bars"], 11)
            self.assertIsNone(result["final_chord_bar"])
            self.assertFalse(result["auto_final_chord"])

    def test_final_chord_detection_rejects_single_long_note(self):
        from ref_quantize import _looks_like_final_chord

        single = [{"start": 1.0, "end": 2.0, "dur": 1.0}]
        single.append({"start": 10.0, "end": 11.27, "dur": 1.27})
        self.assertFalse(_looks_like_final_chord(single))
        chord = [
            {"start": 10.0, "end": 11.0, "dur": 1.0},
            {"start": 10.05, "end": 11.0, "dur": 0.95},
            {"start": 10.1, "end": 18.0, "dur": 7.9},
        ]
        self.assertTrue(_looks_like_final_chord(chord))

    def test_six_eight_structure_prior_supported(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "meter.lab").write_text("0.0\t6\t8\n", encoding="utf-8")
            (root / "key.lab").write_text("0.0\t13.0\tEb:major\n", encoding="utf-8")
            (root / "beat.lab").write_text(
                "\n".join(f"{i * 0.25:.3f}\t{i % 6 + 1}\t6\t8" for i in range(48)) + "\n",
                encoding="utf-8",
            )
            (root / "downbeat.lab").write_text(
                "0.0\n1.5\n3.0\n4.5\n6.0\n7.5\n9.0\n10.5\n", encoding="utf-8"
            )
            prior = load_structure_prior(root)
            self.assertEqual(prior["meter"], "6/8")
            result = derive_auto_structure(
                prior,
                start_sec=0.0,
                last_onset_sec=11.8,
                last_end_sec=12.0,
                beat_prior=0.88,
            )
            # 6/8 的拍长按八分音符缩放：0.88 * 4 / 8 = 0.44s，每小节 6×0.44=2.64s；
            # 12.0s / 2.64s ≈ 4.55，自动取 5 小节。
            self.assertEqual(result["meter"], "6/8")
            self.assertEqual(result["total_bars"], 5)


class MidiWorkflowTest(unittest.TestCase):
    def _write_midi(self, path: Path) -> None:
        mid = mido.MidiFile(type=1, ticks_per_beat=480)
        t0 = mido.MidiTrack()
        t0.append(mido.MetaMessage("time_signature", numerator=2, denominator=4, time=0))
        t0.append(mido.MetaMessage("key_signature", key="Ab", time=0))
        t0.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(60), time=0))
        t0.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(120), time=960))
        t0.append(mido.MetaMessage("end_of_track", time=960))
        mid.tracks.append(t0)
        t1 = mido.MidiTrack()
        t1.append(mido.Message("note_on", note=68, velocity=80, time=0))
        t1.append(mido.Message("note_off", note=68, velocity=0, time=960))
        t1.append(mido.Message("note_on", note=70, velocity=80, time=0))
        t1.append(mido.Message("note_off", note=70, velocity=0, time=960))
        t1.append(mido.MetaMessage("end_of_track", time=0))
        mid.tracks.append(t1)
        mid.save(str(path))

    def test_meta_and_constant_tempo_curve(self):
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "m.mid"
            self._write_midi(p)
            meta = read_midi_meta(p)
            self.assertEqual(meta["key"], "Ab")
            self.assertEqual(meta["time_signature"], (2, 4))

            # 前两拍 60 BPM、后两拍 120 BPM，共 4 QN；窗口 0.5、步长 1 取 5 个锚点
            anchors = extract_tempo_anchors(
                p, 0.0, 4.0, window_qn=0.5, step_qn=1.0, start_bpm=None
            )
            self.assertEqual(len(anchors), 5)
            self.assertLess(anchors[0], anchors[-1])
            self.assertAlmostEqual(anchors[-1], 120.0, delta=0.5)

            with_start = extract_tempo_anchors(
                p, 0.0, 4.0, window_qn=0.5, step_qn=1.0, start_bpm=75.0
            )
            self.assertEqual(with_start[0], 75.0)

    def test_tempo_change_clamps_extreme_gap_to_midi_range(self):
        # time→tick 差值极小时会算出超慢速度；不应触发 PM2S 的 <8 BPM 断言，
        # 而应夹到 MIDI 24 位 tempo 上限。
        changes = _tempo_changes_from_time_tick(
            {0: 0, 1_000_000: 480, 11_000_000: 481}, 480
        )
        self.assertEqual(changes[0], {"tick": 0, "tempo": 1_000_000})
        self.assertEqual(changes[1], {"tick": 480, "tempo": 0xFFFFFF})

    def test_six_eight_curve_uses_quarter_note_span(self):
        # 2 小节 6/8 = 6 个四分音符；八分拍等距 0.25s，速度应为 120 BPM。
        # 新版连续曲线按 0.5 QN（一个八分拍）取锚点，共 12 段 13 个锚点。
        beats = [i * 0.25 for i in range(12 * 1 + 1)]
        summary = {"meter": "6/8", "total_bars": 2, "beats": beats}
        bpms, span_qn = _curve_beats_in_qn(summary)
        self.assertAlmostEqual(span_qn, 6.0, places=6)
        self.assertEqual(len(bpms), 13)
        self.assertTrue(all(abs(b - 120.0) < 0.5 for b in bpms), bpms)

    def test_six_eight_midi_scores_both_hands_without_timing_shift(self):
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "score.mid"
            # 2 小节 6/8；每拍（八分音符）4 格，每小节 24 格。
            write_score_midi(
                [
                    {"hand": 0, "pitch": 76, "on": 0, "off": 4, "vel": 80},
                    {"hand": 0, "pitch": 76, "on": 24, "off": 28, "vel": 80},
                    {"hand": 1, "pitch": 48, "on": 0, "off": 8, "vel": 70},
                ],
                p,
                meter=(6, 8),
                key_changes={1: "C"},
                bpm=72.5,
                grid=4,
            )
            score = load_score_data(p)
            self.assertEqual(len(score["measure_bounds"]), 2)
            self.assertAlmostEqual(score["bar_qn"], 3.0)
            right = sorted(n["on"] for n in score["notes"] if n["staff"] == 1)
            self.assertEqual(right, [0.0, 3.0])
            left = [n for n in score["notes"] if n["staff"] == 2]
            self.assertEqual(len(left), 1)
            self.assertAlmostEqual(left[0]["on"], 0.0)
            self.assertAlmostEqual(left[0]["dur"], 1.0)
            bars, _ = build_bars(score, key_to_pc("C"))
            self.assertEqual(len(bars), 2)
            self.assertIn("3", " ".join(bars[0][0]))
            self.assertIn("3", " ".join(bars[1][0]))

    def test_tempo_curve_has_its_own_line(self):
        with tempfile.TemporaryDirectory() as td:
            midi_path = Path(td) / "score.mid"
            jp_path = Path(td) / "score.jp"
            write_score_midi(
                [
                    {"hand": 0, "pitch": 76, "on": 0, "off": 4, "vel": 80},
                    {"hand": 1, "pitch": 48, "on": 0, "off": 8, "vel": 70},
                ],
                midi_path,
                meter=(6, 8),
                key_changes={1: "Eb"},
                bpm=72.5,
                grid=4,
            )
            build_jpfun(
                midi_path,
                jp_path,
                title="测试",
                key="Eb",
                meter="6/8",
                score_midi=midi_path,
                curve={"start_bar": 1, "span_qn": 3.0, "bpms": [72.5, 72.5], "text": "rit."},
            )
            lines = jp_path.read_text(encoding="utf-8").splitlines()
            curve_idx = next(i for i, line in enumerate(lines) if line.startswith("@tempoCurve("))
            self.assertTrue(lines[curve_idx].startswith('@tempoCurve(tc0, tc1, "rit.",'))
            self.assertNotIn("|", lines[curve_idx])
            text = "\n".join(lines)
            self.assertIn("@tc0", text)
            self.assertIn("@tc1", text)

    def test_plan_tempo_curve_uses_token_labels_and_resamples(self):
        # 4/4 一小节 32 格；末记号从第 24 格开始（最后 1 拍），标签跨度实际是 3 QN。
        token_spans = [
            [
                [(0, "1"), (16, "2"), (24, "0")],
                [(0, "5")],
            ]
        ]
        plan = plan_tempo_curve(
            [60.0, 64.0, 68.0, 72.0, 76.0],
            span_qn=4.0,
            start_bar=1,
            token_spans=token_spans,
            bar_qn=4.0,
        )
        self.assertEqual(plan["hand"], 0)
        self.assertEqual(plan["end_token_idx"], 2)
        self.assertAlmostEqual(plan["end_qn"], 3.0)
        self.assertEqual(len(plan["targets"]), 3)
        for got, want in zip(plan["targets"], [64.0, 68.0, 72.0]):
            self.assertAlmostEqual(got, want)

    def test_plan_tempo_curve_skips_tie_labeled_tokens(self):
        # 末记号已有连音标签时不能复用，端点退到前一个无标签记号（第 16 格 = 2 QN）。
        token_spans = [
            [
                [(0, "1"), (16, "2"), (24, "0@t9")],
                [(0, "5")],
            ]
        ]
        plan = plan_tempo_curve(
            [60.0, 64.0, 68.0, 72.0, 76.0],
            span_qn=4.0,
            start_bar=1,
            token_spans=token_spans,
            bar_qn=4.0,
        )
        self.assertEqual(plan["end_token_idx"], 1)
        self.assertAlmostEqual(plan["end_qn"], 2.0)

    def test_fixed_tempo_midi(self):
        with tempfile.TemporaryDirectory() as td:
            src = Path(td) / "m.mid"
            dst = Path(td) / "fixed.mid"
            self._write_midi(src)
            make_fixed_tempo_midi(src, dst, 75.0)
            out = mido.MidiFile(str(dst))
            tempos = [
                msg.tempo
                for tr in out.tracks
                for msg in tr
                if msg.type == "set_tempo"
            ]
            self.assertEqual(len(tempos), 1)
            self.assertEqual(tempos[0], int(round(mido.bpm2tempo(75.0))))
            notes = [
                msg.note
                for tr in out.tracks
                for msg in tr
                if msg.type == "note_on" and msg.velocity > 0
            ]
            self.assertEqual(notes, [68, 70])


class PianoHandsGroupsTest(unittest.TestCase):
    def test_default_groups_place_plain_group_before_curve_group(self):
        self.assertEqual(DEFAULT_GROUP, "固定调简谱·钢琴双手")
        self.assertEqual(DEFAULT_CURVE_GROUP, "固定调简谱·钢琴双手·速度曲线")
        self.assertLess(DEFAULT_GROUP, DEFAULT_CURVE_GROUP)

    def test_jp_command_only_adds_curve_for_curve_group(self):
        summary = {"tempo_bpm": 70.7}
        plain = _jp_command(
            Path("out/固定调简谱·钢琴双手/score.jp"),
            Path("work/score.mid"),
            Path("work/summary.json"),
            summary,
            title="测试",
            comment="注释",
            key_arg="37:E",
            with_curve=False,
        )
        curve = _jp_command(
            Path("out/固定调简谱·钢琴双手·速度曲线/score.jp"),
            Path("work/score.mid"),
            Path("work/summary.json"),
            summary,
            title="测试",
            comment="注释",
            key_arg="",
            with_curve=True,
        )
        self.assertNotIn("--curve-summary", plain)
        self.assertNotIn("--curve-text", plain)
        self.assertEqual(plain[plain.index("--tempo") + 1], "70.7")
        self.assertEqual(plain[plain.index("--key-changes") + 1], "37:E")
        self.assertIn("--curve-summary", curve)
        self.assertEqual(curve[curve.index("--curve-text") + 1], "")
        self.assertNotIn("--key-changes", curve)


if __name__ == "__main__":
    unittest.main(verbosity=2)