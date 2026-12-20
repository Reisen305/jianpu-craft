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

from build_jpfun import jp_note, key_to_pc  # noqa: E402
from piano2jp import make_fixed_tempo_midi  # noqa: E402
from tempo_curve import extract_tempo_anchors, read_midi_meta  # noqa: E402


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


if __name__ == "__main__":
    unittest.main(verbosity=2)