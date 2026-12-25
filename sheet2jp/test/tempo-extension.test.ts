import test from "node:test";
import assert from "node:assert/strict";
import { compileScore, compilePlayback, performanceTimeToSeconds } from "jpfun";

test("jpfun 2.0 原生速度曲线：@tempoCurve(from,to,text,deltas) 生成连续速度", () => {
  const src = `H.title: tempo curve
H.signature: 1=C 4/4
H.tempo: 120
V{}
N: {
1@a 2 3 4@b |
5 6 7 8 |
@tempoCurve(a, b, "", -20, -20)
}
`;
  const compiled = compileScore(src);
  assert.deepEqual(compiled.diagnostics, [], "新版速度曲线不应产生诊断");

  const plan = compilePlayback(compiled.lowering);
  const map = plan.tempoMap as { performance: number; bpm: number }[];
  assert.deepEqual(
    map.map((point) => [Number(point.performance), point.bpm]),
    [
      [0, 120],
      [1.5, 100],
    ],
  );
  const threeQnSeconds = performanceTimeToSeconds(plan.tempoMap, 3);
  assert.ok(threeQnSeconds > 1.7 && threeQnSeconds < 2.0, `前 3 QN 应从 120 渐变到 80，实际 ${threeQnSeconds}s`);
  assert.ok(plan.durationSeconds > 0 && Number.isFinite(plan.durationSeconds));
  const integrated = performanceTimeToSeconds(plan.tempoMap, plan.performanceDuration.toNumber());
  assert.ok(Math.abs(integrated - plan.durationSeconds) < 1e-6, "tempoMap 积分应与总时长一致");
});