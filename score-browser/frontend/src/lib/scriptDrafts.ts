/** 脚本编辑器的会话内草稿缓存：切换谱组 / 视图后返回时恢复未保存内容。 */
const drafts = new Map<string, string>();

function keyOf(songName: string, groupName: string): string {
  return `${songName}\u0000${groupName}`;
}

export function loadScriptDraft(songName: string, groupName: string): string | null {
  return drafts.get(keyOf(songName, groupName)) ?? null;
}

export function rememberScriptDraft(
  songName: string,
  groupName: string,
  draft: string,
  fileSource: string,
): void {
  const key = keyOf(songName, groupName);
  if (draft === fileSource) drafts.delete(key);
  else drafts.set(key, draft);
}