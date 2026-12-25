import test from "node:test";
import assert from "node:assert/strict";
import { compileJpFun } from "../src/render.ts";
import { layoutNodes } from "../src/jpfun-layout.ts";

test("谱头：有副标题时，调号与调性从副标题下方开始，并在同一行", () => {
  const src = `H.title: 标题
H.subtitle: 声部：Vocal（自动）
H.left: {@key(C) @meter(4,4) @text("（调性 C#）")}
H.tempo: 83
H.author: 作者

N: {
1 2 3 4 |
}
`;
  const compiled = compileJpFun(src);
  const objects = layoutNodes(compiled) as Array<{
    ast?: { constructor?: { name?: string } };
    box?: { x: number; y: number; w: number; h: number };
  }>;
  const boxes = (name: string) => objects.filter((o) => o.ast?.constructor?.name === name).map((o) => o.box!);
  const textBoxes = boxes("TextNode").sort((a, b) => a.y - b.y);
  const title = textBoxes[0];
  const subtitle = textBoxes[1];
  const hint = textBoxes[2];
  const key = boxes("KeyNode")[0];
  const meter = boxes("MeterNode")[0];
  assert.ok(title && subtitle && hint && key && meter, "谱头对象应齐全");
  const subtitleBottom = subtitle.y + subtitle.h;
  assert.ok(key.y >= subtitleBottom - 0.01, `调号应从副标题下方开始：key.y=${key.y} subtitleBottom=${subtitleBottom}`);
  assert.ok(meter.y + meter.h > subtitleBottom, "拍号也在副标题下方");
  assert.ok(hint.y >= subtitleBottom - 0.01, `调性文字应从副标题下方开始：hint.y=${hint.y}`);
  assert.ok(Math.abs(hint.y - key.y) < 6, `调性文字与调号同一行：hint.y=${hint.y} key.y=${key.y}`);
});