export type UrlState = {
  song: string | null;
  group: string | null;
  view: string | null;
};

export function readUrlState(): UrlState {
  const params = new URLSearchParams(window.location.search);
  return {
    song: params.get('song') || null,
    group: params.get('group') || null,
    view: params.get('view') || null,
  };
}

export function writeUrlState(next: {
  song?: string | null;
  group?: string | null;
  view?: string | null;
  clearGroupView?: boolean;
}): void {
  const params = new URLSearchParams(window.location.search);
  if (next.clearGroupView) {
    params.delete('group');
    params.delete('view');
  }
  if ('song' in next) {
    if (next.song) params.set('song', next.song);
    else params.delete('song');
  }
  if ('group' in next) {
    if (next.group) params.set('group', next.group);
    else params.delete('group');
  }
  if ('view' in next) {
    if (next.view === 'jianpu' || next.view === 'pages' || next.view === 'staff' || next.view === 'edit') {
      params.set('view', next.view);
    } else {
      params.delete('view');
    }
  }
  const query = params.toString();
  const url = query ? `${window.location.pathname}?${query}` : window.location.pathname;
  window.history.replaceState(null, '', url);
}