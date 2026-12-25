/**
 * sheet2jp 插件层：在 jpFun 内置函数表上追加简谱排版用的语法糖。
 *
 * 提供（见 `jpfun-sugar.ts` 的对照表）：
 *   · `@chord("C")` / `@cn("C")` —— 和弦标记，等价于 `@text("C", size=0.62em)`
 *   · `@sec("副歌")` —— 段落名上标，等价于 `@text("副歌", size=0.66em)`
 *   · `@mod("1=G")` —— 转调提示上标，等价于 `@text("1=G", size=0.66em)`
 *   · `@ruby("漢")` —— 歌词汉字注音，挂在 `@down({音符}, …)` 里
 *
 * 这些短名只在本机（渲染链和网页编辑器的编译服务）注册，
 * jpFun 在线编辑器不认——要粘过去得先经 `expandSugar` 翻译成内置写法。
 *
 * 注意：自定义函数必须连同 `defaultFunctions` 一起注册，否则内置函数全部失效。
 */
import { defaultFunctions, type ASTFunctionClass } from "jpfun"
import { SUGARS, type SugarDef } from "./jpfun-sugar.ts"

/** jpFun 的函数定义结构（发布包的 .d.ts 里没导出具体类型，这里按需取用） */
type AnyFunctionClass = any

function findBuiltin(name: string): AnyFunctionClass {
  const found = (defaultFunctions as AnyFunctionClass[]).find((fn) =>
    (fn?.def?.name as string[] | undefined)?.includes(name),
  )
  if (!found) throw new Error(`jpFun 内置函数表里找不到「${name}」`)
  return found
}

const TextFunction = findBuiltin("text")

/**
 * jpFun 不同快照的 length 默认值形状不一致：有的用 `{ value, unit }`，有的用 `{ px, em }`。
 * 取内置 @text 的 size 默认值来判断，避免按错形状时 length2px 算出 NaN、导致带标注的整行及之后所有行高度变 NaN。
 */
const sizeDefault: any = (TextFunction.def.args as any[])[1]?.default
const usesValueUnitLength = Boolean(sizeDefault && "value" in sizeDefault && "unit" in sizeDefault)

/** `0.62em`/`12px` → 当前 jpFun 运行时接受的 length 值 */
function parseSize(size: string): any {
  const m = /^([\d.]+)(\w+)$/.exec(size)
  if (!m) throw new Error(`字号写法不认识：${size}`)
  const num = Number(m[1])
  const unit = m[2]
  if (usesValueUnitLength) return { value: num, unit }
  // em 相对当前字号（绝对 px=0）；px 绝对长度（em=0）。SUGARS 历史档位全是 em，px 仅兜底。
  return unit === "px" ? { px: num, em: 0 } : { px: 0, em: num }
}

/** 一个简写＝一个 @text，只把默认的 0.8em 换成这一档的字号（其余实参原样继承） */
function makeSugar(def: SugarDef): AnyFunctionClass {
  const args = TextFunction.def.args.map((arg: any, index: number) =>
    index === 1
      ? { ...arg, default: parseSize(def.size), description: `${def.label}字号` }
      : arg,
  )
  return class extends TextFunction {
    static override def = {
      ...TextFunction.def,
      name: [...def.names],
      description: def.label,
      details: `\
~~~jpfun
@up({1'/}, @${def.names[0]}("…"))
~~~
等价于 \`@text("…", size=${def.size})\`${def.kind === "ruby" ? "，配合 `@down` 挂在音符下方" : "，配合 `@up` 写在音符上方"}`,
      args,
    }
  }
}

const KeyFunction = findBuiltin("key")

/**
 * jpfun 1.x 的简谱生成器用 `@key(X4, size=0px)` 做「只换 1= 基准、不画调号标记」；
 * jpfun 2.0 的 positiveLength 拒绝 0px 并回退默认 18px，会在首调谱上把隐藏调号画成
 * 和 @mod("1=X") 重复的一枚大号标记。这里只对 @key 的 size 放行 0px，保持旧谱语义。
 */
class KeyNode extends KeyFunction {
  override positiveLength(ctx: any, value: any, name = "size") {
    if (name === "size" && ctx.length2px(value) === 0) return 0
    return super.positiveLength(ctx, value, name)
  }
}

/** 注册了插件的函数表，传给 `compileScore(source, { functions })` */
export const pluginFunctions: ASTFunctionClass[] = [
  ...(defaultFunctions as ASTFunctionClass[]).map((fn) =>
    fn === KeyFunction ? (KeyNode as unknown as ASTFunctionClass) : fn,
  ),
  ...SUGARS.map((s) => makeSugar(s) as unknown as ASTFunctionClass),
]
