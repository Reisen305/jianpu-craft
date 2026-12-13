"""Contract test: shared frames, not re-encoded inputs, feed both outputs."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import audio.shared_sections_keys as shared


FRAMES = {"probs": {"beat": []}, "states": [], "pitch": [], "sung": [], "duration": 1.0}


class FakeEncoderConfig:
    sample_rate = 24_000


class FakeEncoder:
    config = FakeEncoderConfig()


class FakeBeats:
    encoder = FakeEncoder()


class FakeHeads:
    def __init__(self) -> None:
        self.beats = FakeBeats()
        self.melody = object()
        self.chord_arg = None
        self.frames_calls: list[tuple[object, object]] = []

    def frames(self, wave, chord):
        self.frames_calls.append((wave, chord))
        return FRAMES


class FakeKeys:
    def __init__(self) -> None:
        self.heads = FakeHeads()
        self.chord = object()
        self.key_calls: list[object] = []

    @classmethod
    def load(cls, model: str, device: str):
        instance = cls()
        cls.last = instance
        return instance

    def keys(self, frames):
        self.key_calls.append(frames)
        return {"keys": [{"start": 0.0, "end": 1.0, "key": "C:major"}], "other": "not-copied"}


class FakeSections:
    original: "FakeSections | None" = None
    shared_instance: "FakeSections | None" = None

    def __init__(self, beats, melody, model, priors, device, **decoding):
        self.beats = beats
        self.melody = melody
        self.model = model
        self.priors = priors
        self.device = device
        self.decoding = decoding
        self.section_calls: list[object] = []
        if FakeSections.original is None:
            FakeSections.original = self
            self.model = {"model": True}
            self.priors = {"priors": True}
        else:
            FakeSections.shared_instance = self

    @classmethod
    def load(cls, model: str, device: str):
        cls.original = None
        cls.shared_instance = None
        return cls(None, None, None, None, None)

    def sections(self, frames):
        self.section_calls.append(frames)
        return {"sections": [{"start": 0.0, "end": 1.0, "label": "intro"}], "other": "not-copied"}


class SharedSectionsKeysTest(unittest.TestCase):
    def test_one_frames_computation_feeds_both_outputs_and_schemas(self) -> None:
        # `HeadSections.load` in upstream constructs a complete instance; our
        # fake starts empty, then run_one replaces it with shared components.
        original_load = FakeSections.load

        @classmethod
        def load(cls, model: str, device: str):
            cls.original = cls(None, None, None, None, None)
            cls.original.model = {"model": True}
            cls.original.priors = {"priors": True}
            cls.original.decoding = {"boundary_weight": 8.0}
            cls.shared_instance = None
            return cls.original

        FakeSections.load = load
        old_keys, old_sections, old_waveform = shared.HeadKeys, shared.HeadSections, shared.load_waveform
        shared.HeadKeys = FakeKeys
        shared.HeadSections = FakeSections
        shared.load_waveform = lambda audio, rate: [0.0, 0.1]
        try:
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                audio = root / "song.wav"
                audio.write_bytes(b"fake")
                shared.run_one(
                    audio,
                    "model",
                    "cpu",
                    root / "sections",
                    root / "keys",
                )
                keys_tracker = FakeKeys.last
                section_tracker = FakeSections.shared_instance
                self.assertIsNotNone(section_tracker)
                assert section_tracker is not None
                self.assertEqual(len(keys_tracker.heads.frames_calls), 1)
                self.assertEqual(section_tracker.section_calls, [FRAMES])
                self.assertEqual(keys_tracker.key_calls, [FRAMES])
                self.assertIs(section_tracker.beats, keys_tracker.heads.beats)
                self.assertIs(section_tracker.melody, keys_tracker.heads.melody)
                self.assertEqual(section_tracker.model, {"model": True})
                self.assertEqual(section_tracker.priors, {"priors": True})

                sections_path = root / "sections" / "song.sections.json"
                keys_path = root / "keys" / "song.keys.json"
                section_json = json.loads(sections_path.read_text(encoding="utf-8"))
                keys_json = json.loads(keys_path.read_text(encoding="utf-8"))
                self.assertEqual(section_json["sections"], [{"start": 0.0, "end": 1.0, "label": "intro"}])
                self.assertEqual(keys_json["keys"], [{"start": 0.0, "end": 1.0, "key": "C:major"}])
                self.assertEqual(section_json["audio"], str(audio.resolve()))
                self.assertIn("other", section_json)
                self.assertIn("other", keys_json)
        finally:
            shared.HeadKeys, shared.HeadSections, shared.load_waveform = old_keys, old_sections, old_waveform
            FakeSections.load = original_load

    def test_sections_output_is_left_if_keys_fail(self) -> None:
        # Failure semantics are intentionally per output; callers fall back.
        class KeysFail(FakeKeys):
            def keys(self, frames):
                raise RuntimeError("keys failed")

        original_load = FakeSections.load

        @classmethod
        def load(cls, model: str, device: str):
            cls.original = cls(None, None, None, None, None)
            cls.original.model = None
            cls.original.priors = None
            cls.original.decoding = {}
            cls.shared_instance = None
            return cls.original

        FakeSections.load = load
        old_keys, old_sections, old_waveform = shared.HeadKeys, shared.HeadSections, shared.load_waveform
        shared.HeadKeys = KeysFail
        shared.HeadSections = FakeSections
        shared.load_waveform = lambda audio, rate: []
        try:
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                audio = root / "song.wav"
                audio.write_bytes(b"fake")
                with self.assertRaisesRegex(RuntimeError, "keys failed"):
                    shared.run_one(audio, "model", "cpu", root / "sections", root / "keys")
                self.assertTrue((root / "sections" / "song.sections.json").is_file())
                self.assertFalse((root / "keys" / "song.keys.json").exists())
        finally:
            shared.HeadKeys, shared.HeadSections, shared.load_waveform = old_keys, old_sections, old_waveform
            FakeSections.load = original_load


if __name__ == "__main__":
    unittest.main()
