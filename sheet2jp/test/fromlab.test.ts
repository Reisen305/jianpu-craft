/**
 * fromlab 的小节末拍吸附。2026-10-28 实测踩的坑：
 * 最后一拍永远选不中（只扫到倒数第二拍），落在最后一拍里的音按「第二拍 + 1.x 拍」外推，
 * 第 15 个子拍不可达——小节末尾的十六分音被挤进第 14 格，前一音被截短、末尾补一个休止。
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseFromLab } from "../src/fromlab.ts"

/** 两小节 4/4、每拍 0.5 s；notes 是 `起始秒 结束秒 MIDI` 行 */
function convert(notes: string) {
  const dir = mkdtempSync(join(tmpdir(), "fromlab-"))
  try {
    const beats: string[] = []
    for (let k = 0; k < 8; k += 1) beats.push(`${(k * 0.5).toFixed(3)} ${(k % 4) + 1} 4 4`)
    writeFileSync(join(dir, "beat.lab"), beats.join("\n") + "\n", "utf8")
    writeFileSync(join(dir, "melody_vocal.lab"), notes, "utf8")
    const score = parseFromLab(dir, [], "测试")
    assert.ok(score, "应当能从小节拍点建谱")
    const events = score.voices[0].bars[0].events
    return events.map((e) => ({
      kind: e.kind,
      dur: `${e.dur.num}/${e.dur.den}`,
    }))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test("小节最后一个十六分位能被吸附到第 15 格", () => {
  // 第 1 小节 1.875 s（最后一拍的后半格）→ 前面 15 个十六分休止 + 1 个十六分音
  const events = convert("1.875 2.000 60\n")
  assert.deepEqual(events, [
    { kind: "rest", dur: "15/4" },
    { kind: "note", dur: "1/4" },
  ])
})

test("最后一拍里的其他子拍照常吸附（第 14 格不变）", () => {
  const events = convert("1.750 2.000 60\n")
  assert.deepEqual(events, [
    { kind: "rest", dur: "7/2" },
    { kind: "note", dur: "1/2" },
  ])
})

test("末小节没有下一小节起点，退回首尾两点法也能到第 15 格", () => {
  const dir = mkdtempSync(join(tmpdir(), "fromlab-"))
  try {
    const beats: string[] = []
    for (let k = 0; k < 8; k += 1) beats.push(`${(k * 0.5).toFixed(3)} ${(k % 4) + 1} 4 4`)
    writeFileSync(join(dir, "beat.lab"), beats.join("\n") + "\n", "utf8")
    writeFileSync(join(dir, "melody_vocal.lab"), "3.875 4.000 60\n", "utf8")
    const score = parseFromLab(dir, [], "测试")
    assert.ok(score)
    const events = score.voices[0].bars[1].events
    assert.deepEqual(events.map((e) => `${e.kind}:${e.dur.num}/${e.dur.den}`), ["rest:15/4", "note:1/4"])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("调性头段起点比小节线晚十几毫秒时吸附到该小节", () => {
  // 灰烬实测：调性头给 89.723，小节线 89.710；差 13 ms 就整小节还挂在旧调
  const dir = mkdtempSync(join(tmpdir(), "fromlab-"))
  try {
    const beats: string[] = []
    for (let k = 0; k < 12; k += 1) beats.push(`${(k * 0.5).toFixed(3)} ${(k % 4) + 1} 4 4`)
    writeFileSync(join(dir, "beat.lab"), beats.join("\n") + "\n", "utf8")
    writeFileSync(join(dir, "key.lab"), "0.000 2.013 C:major\n2.013 6.000 G:major\n", "utf8")
    writeFileSync(join(dir, "melody_vocal.lab"), "0.000 1.000 60\n2.000 3.000 67\n4.000 5.000 67\n", "utf8")
    const score = parseFromLab(dir, [], "测试")
    assert.ok(score)
    assert.equal(score.voices[0].bars[1].key?.tonic, "G", "第 2 小节（2.000 s）应当已经转 G")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("beat.lab 漏一拍时按拍号补回网格，不把整句压进前半小节", () => {
  // 灰烬 199.430 那小节实测：beat.lab 只有 1、3、4 拍（第 2 拍整行缺失），
  // 旋律 3,3,2,3,3,2 个十六分被压下标的旧算法量化成 2,1,1,3,3,2 + 4 分休止。
  // 这里复刻同样的数据：每拍 0.5 s，第 2 小节从 2.0 s 起，缺 2.5 s 的那拍。
  const dir = mkdtempSync(join(tmpdir(), "fromlab-"))
  try {
    const beats = ["0.000 1 4 4", "0.500 2 4 4", "1.000 3 4 4", "1.500 4 4 4",
                   "2.000 1 4 4", "3.000 3 4 4", "3.500 4 4 4", "4.000 1 4 4"]
    writeFileSync(join(dir, "beat.lab"), beats.join("\n") + "\n", "utf8")
    writeFileSync(join(dir, "melody_vocal.lab"), [
      "2.000 2.375 60", "2.375 2.750 62", "2.750 3.000 63",
      "3.000 3.375 65", "3.375 3.750 63", "3.750 4.000 62",
    ].join("\n") + "\n", "utf8")
    const score = parseFromLab(dir, [], "测试")
    assert.ok(score)
    const events = score.voices[0].bars[1].events
    assert.deepEqual(events.map((e) => `${e.kind}:${e.dur.num}/${e.dur.den}`), [
      "note:3/4", "note:3/4", "note:1/2", "note:3/4", "note:3/4", "note:1/2",
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("structure.lab 段起点贴着小节线前一瞬，归到下一小节而不是上一小节", () => {
  const dir = mkdtempSync(join(tmpdir(), "fromlab-"))
  try {
    const beats: string[] = []
    for (let k = 0; k < 8; k += 1) beats.push(`${(k * 0.5).toFixed(3)} ${(k % 4) + 1} 4 4`)
    writeFileSync(join(dir, "beat.lab"), beats.join("\n") + "\n", "utf8")
    writeFileSync(join(dir, "melody_vocal.lab"), "0.000 2.000 60\n2.000 4.000 62\n", "utf8")
    // 2.0 s 是第 2 小节的起点；lab 早一点点（实测最多 34ms）不能算进第 1 小节
    writeFileSync(join(dir, "structure.lab"), "1.966 3.000 chorus\n", "utf8")
    const score = parseFromLab(dir, [], "测试")
    assert.ok(score)
    assert.deepEqual(score.sectionsByBar, [{ bar: 1, label: "chorus", t: 1.966 }])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("structure.lab 段起点真在小节末尾（离小节线 >50ms）仍留在本节", () => {
  const dir = mkdtempSync(join(tmpdir(), "fromlab-"))
  try {
    const beats: string[] = []
    for (let k = 0; k < 8; k += 1) beats.push(`${(k * 0.5).toFixed(3)} ${(k % 4) + 1} 4 4`)
    writeFileSync(join(dir, "beat.lab"), beats.join("\n") + "\n", "utf8")
    writeFileSync(join(dir, "melody_vocal.lab"), "0.000 2.000 60\n2.000 4.000 62\n", "utf8")
    writeFileSync(join(dir, "structure.lab"), "1.900 3.000 chorus\n", "utf8")
    const score = parseFromLab(dir, [], "测试")
    assert.ok(score)
    assert.deepEqual(score.sectionsByBar, [{ bar: 0, label: "chorus", t: 1.9 }])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("段起点前是弱起（休止引进的几个音）→ 边界回扩到弱起第一个音", () => {
  const dir = mkdtempSync(join(tmpdir(), "fromlab-"))
  try {
    const beats: string[] = []
    for (let k = 0; k < 8; k += 1) beats.push(`${(k * 0.5).toFixed(3)} ${(k % 4) + 1} 4 4`)
    writeFileSync(join(dir, "beat.lab"), beats.join("\n") + "\n", "utf8")
    // 第 1 小节：长音到 1.0s，空一拍，然后 1.5/1.75 两个音引进 2.0s 的小节线（回音 chorus 的形状）
    writeFileSync(join(dir, "melody_vocal.lab"),
      "0.000 1.000 60\n1.500 1.750 62\n1.750 2.000 64\n2.000 4.000 66\n", "utf8")
    writeFileSync(join(dir, "structure.lab"), "2.000 4.000 chorus\n", "utf8")
    const score = parseFromLab(dir, [], "测试")
    assert.ok(score)
    assert.deepEqual(score.sectionsByBar, [{ bar: 0, label: "chorus", t: 1.5 }])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("段起点前是连贯跑句（没有休止引进）→ 不回扩，仍挂小节第一个音", () => {
  const dir = mkdtempSync(join(tmpdir(), "fromlab-"))
  try {
    const beats: string[] = []
    for (let k = 0; k < 8; k += 1) beats.push(`${(k * 0.5).toFixed(3)} ${(k % 4) + 1} 4 4`)
    writeFileSync(join(dir, "beat.lab"), beats.join("\n") + "\n", "utf8")
    writeFileSync(join(dir, "melody_vocal.lab"),
      "0.000 0.500 60\n0.500 1.000 62\n1.000 1.500 64\n1.500 2.000 66\n2.000 4.000 67\n", "utf8")
    writeFileSync(join(dir, "structure.lab"), "2.000 4.000 chorus\n", "utf8")
    const score = parseFromLab(dir, [], "测试")
    assert.ok(score)
    assert.deepEqual(score.sectionsByBar, [{ bar: 1, label: "chorus", t: 2 }])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

/** 弱起形状的公共骨架：长音到 1.0s → 空一拍 → 1.5/1.75 引进 2.0s 的小节线 */
function pickupCase(stamps?: number[]) {
  const dir = mkdtempSync(join(tmpdir(), "fromlab-"))
  try {
    const beats: string[] = []
    for (let k = 0; k < 8; k += 1) beats.push(`${(k * 0.5).toFixed(3)} ${(k % 4) + 1} 4 4`)
    writeFileSync(join(dir, "beat.lab"), beats.join("\n") + "\n", "utf8")
    writeFileSync(join(dir, "melody_vocal.lab"),
      "0.000 1.000 60\n1.500 1.750 62\n1.750 2.000 64\n2.000 4.000 66\n", "utf8")
    writeFileSync(join(dir, "structure.lab"), "2.000 4.000 chorus\n", "utf8")
    const score = parseFromLab(dir, [], "测试", stamps)
    return score?.sectionsByBar
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test("唱词行戳落在弱起之后 → 弱起音带的是上一句的字，不回扩", () => {
  // 两人的画像 / Dr.サニーデイ 的形状：本行 1.7s 才起唱，1.5s 那个音已经属于上一句
  assert.deepEqual(pickupCase([1.7]), [{ bar: 1, label: "chorus", t: 2 }])
})

test("唱词行戳晚到小节线后 30ms → 仍算从小节线起唱，不回扩", () => {
  // 終わりなき空 bridge：边界 195.400、行戳 195.430，弱起音 195.197 是上一句的尾字
  assert.deepEqual(pickupCase([2.03]), [{ bar: 1, label: "chorus", t: 2 }])
})

test("弱起那音先于本行唱词开唱（回音「只」）→ 回扩到弱起第一个音", () => {
  assert.deepEqual(pickupCase([1.4]), [{ bar: 0, label: "chorus", t: 1.5 }])
})

test("没有唱词（纯器乐 / 找不到 .lrc）→ 回扩只按旋律判据", () => {
  assert.deepEqual(pickupCase(), [{ bar: 0, label: "chorus", t: 1.5 }])
})
