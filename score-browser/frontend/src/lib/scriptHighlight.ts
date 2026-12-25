/**
 * score.jp / jpFun 脚本的轻量语法着色。
 * 只负责把文本切成安全的 HTML 片段，供编辑区背后的高亮层使用；
 * 不改变原文本，未知写法一律按普通文本显示。
 */

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function span(cls: string, text: string): string {
  return `<span class="${cls}">${escapeHtml(text)}</span>`;
}

// 音乐行里的记号：字符串、注释、@指令、小节线、音符（含升降号与八度逗号/撇号）。
// 音符前后避开单词字符与小数点，避免把 @text(..., size=0.66em) 里的数字也标成音符。
const MUSIC_TOKEN_RE =
  /"(?:\\.|[^"\\])*"|%.*$|@[A-Za-z_][\w-]*|\|+|(?<![\w.=])[#b]?[0-7][,']*(?![\w.])/g;

// 谱头 / 标签 / 歌词行只着色字符串、指令与行尾注释，不把参数里的数字当成音符。
const PLAIN_TOKEN_RE = /"(?:\\.|[^"\\])*"|%.*$|@[A-Za-z_][\w-]*/g;

function highlightInline(text: string, allowNotes: boolean): string {
  const re = allowNotes ? MUSIC_TOKEN_RE : PLAIN_TOKEN_RE;
  re.lastIndex = 0;
  let out = '';
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) out += escapeHtml(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith('"')) out += span('tok-string', token);
    else if (token.startsWith('%')) out += span('tok-comment', token);
    else if (token.startsWith('@')) out += span('tok-directive', token);
    else if (token.startsWith('|')) out += span('tok-bar', token);
    else out += span('tok-note', token);
    last = match.index + token.length;
  }
  if (last < text.length) out += escapeHtml(text.slice(last));
  return out;
}

export function highlightScript(source: string): string {
  if (!source) return '';
  // Windows 下 score.jp 常是 CRLF；<textarea> 的 value 会归一成 LF，
  // 高亮层若保留 \r，被 HTML 解析成换行会让带样式的行多出一行，光标就纵向错位。
  const normalized = source.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const out = lines.map((line) => {
    // 整行注释（% 开头）
    if (/^\s*%/.test(line)) return span('tok-comment', line);

    // 谱头键：H.title: / H.subtitle: / H.tempo: / H.left: ...
    const header = /^(H\.[A-Za-z]+)(\s*:)(.*)$/.exec(line);
    if (header) {
      return `${span('tok-header', header[1])}${escapeHtml(header[2])}${highlightInline(header[3], false)}`;
    }

    // 块标签：N: / N(人声旋律): / V{}: / V: / L: / L(verse): ...
    const label = /^(\s*)([A-Za-z_][\w-]*(?:\([^)\n]*\))?(?:\{\})?\s*:)(.*)$/.exec(line);
    if (label) {
      return `${escapeHtml(label[1])}${span('tok-label', label[2])}${highlightInline(label[3], false)}`;
    }

    return highlightInline(line, true);
  });
  let html = out.join('\n');
  // 文本以换行结尾时补一个空格占位，避免 <pre> 折叠最后一行导致滚动高度少一行
  if (normalized.endsWith('\n')) html += ' ';
  return html;
}