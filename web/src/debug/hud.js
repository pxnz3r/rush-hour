// Small text overlay for checking the plumbing. Press H to hide or show. Plain DOM, no framework.
export function createHud() {
  const el = document.createElement('pre');
  Object.assign(el.style, {
    position: 'fixed', left: '8px', top: '8px', margin: '0', padding: '8px 10px', zIndex: 10,
    font: '12px/1.35 ui-monospace, Consolas, monospace', color: '#cfd6dd', background: 'rgba(8,10,12,0.72)',
    pointerEvents: 'none', whiteSpace: 'pre', maxWidth: '60vw', overflow: 'hidden',
  });
  document.body.appendChild(el);
  // Hidden by default so it never covers the scene; ?hud=1 shows it from the start.
  let visible = new URLSearchParams(location.search).has('hud');
  el.style.display = visible ? '' : 'none';
  addEventListener('keydown', (e) => {
    if (e.key === 'h' || e.key === 'H') { visible = !visible; el.style.display = visible ? '' : 'none'; }
  });

  return {
    update(status, state, t) {
      if (!visible) return;
      const lines = [`connection: ${status}${t != null ? `  t=${t.toFixed(1)}s` : ''}  uptime ${state.uptime.toFixed(1)}s`];
      lines.push('');
      for (const p of state.products) {
        lines.push(`${p.name.padEnd(14)} avail ${String(p.available).padStart(3)}  held ${String(p.reserved).padStart(3)}  sent ${String(p.dispatched).padStart(3)}${p.lockHolder ? '  lock:' + p.lockHolder : ''}`);
      }
      const s = state.stations;
      lines.push('', `stations ${s.busyCount}/${s.total} busy, ${s.waiting} waiting`);
      lines.push('stages ' + Object.entries(state.stageCounts).map(([k, v]) => `${k} ${v}`).join(', '));
      lines.push('', 'last events:');
      for (const e of state.recentEvents.slice(-8)) {
        lines.push(`  #${e.seq} ${e.t?.toFixed?.(2) ?? ''} ${e.thread} ${e.kind} ${e.order ?? ''} ${e.detail ?? ''}`);
      }
      el.textContent = lines.join('\n');
    },
  };
}
