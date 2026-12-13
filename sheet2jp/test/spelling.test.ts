/**
 * 等音拼写的「调号侧偏好」。2026-11-01 实测的坑：FOREST 原调 F（一个降号），
 * 全曲把那个 D♭/C♯ 写成 `#2` 共 105 次。旧费用只有「少偏移调号 + 少写升降号」两项，
 * 它俩打平后由「离原拼写的字母近」裁决，于是永远倒向升号那一边。
 * 现在再加一项：跟本段调号反着边的写法罚 10 分，把平票掰回调号那一侧；
 * 权重必须夹在 `|acc|*20` 与 `dist`(≤3) 之间——只翻平票，不许催生重升重降。
 * 无调号（C 大调 / A 小调）不偏向，否则半音经过音 `#1` 会被一起改成 `b2`。
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { parseKey, spellPitch } from "../src/abc.ts"

const SEMI: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
const KEY_ORDER = ["C", "D", "E", "F", "G", "A", "B"]
const key = (raw: string) => parseKey(raw, [])

test("降号调里两可时写降号：F 大调的 D♭/C♯ 是 E♭（b3），不是 D♯（#2）", () => {
  const s = spellPitch(63, key("F"))
  assert.equal(s.letter, "E")
  assert.equal(s.accidental, -1)
})

test("升号调里两可时写升号：B 小调的导音是 A♯，不是 B♭", () => {
  const s = spellPitch(70, key("Bm"))
  assert.equal(s.letter, "A")
  assert.equal(s.accidental, 1)
})

test("preferLetter 也不许把降号调的音掰到升号那边", () => {
  const s = spellPitch(63, key("F"), "D")
  assert.equal(s.letter, "E")
  assert.equal(s.accidental, -1)
})

test("无调号（C 大调 / A 小调）不偏向，沿用旧裁决", () => {
  for (const raw of ["C", "Am"]) {
    const s = spellPitch(63, key(raw))
    assert.equal(s.letter, "D", `${raw} 不该把 C♯ 改写成 E♭`)
    assert.equal(s.accidental, 1)
  }
})

test("全调全音级：绝对音高守恒，且永不出现重升重降", () => {
  const keys = ["C", "G", "D", "A", "E", "B", "F#", "C#", "F", "Bb", "Eb", "Ab", "Db", "Gb",
    "Am", "Em", "Bm", "F#m", "C#m", "G#m", "Dm", "Gm", "Cm", "Fm", "Bbm", "Ebm"]
  for (const raw of keys) {
    const k = key(raw)
    for (let midi = 48; midi < 84; midi += 1) {
      const s = spellPitch(midi, k)
      assert.ok(Math.abs(s.accidental) <= 1, `${raw} 的 ${midi} 写成了重升降：${s.letter}${s.accidental}`)
      assert.equal(SEMI[s.letter] + s.accidental + 12 * (s.octave + 1), midi, `${raw} 的 ${midi} 音高被改`)
      assert.ok(KEY_ORDER.includes(s.letter))
    }
  }
})
