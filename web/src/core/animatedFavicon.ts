/**
 * Live 64×64 Canvas Animated Favicon Engine for QuantOnEdge.
 * Renders the obsidian beveled hexagon + rising Glacier Ice-Mint financial edge +
 * scanning Chartreuse-Lime (#E6FA94) radar pulse directly into the browser tab icon.
 * Accelerates softly while AI / Terminal work is running and pauses when tab is hidden.
 */

let running = false;
let busyMode = false;
let timerId: number | null = null;
let phase = 0;

function ensureIconLink(): HTMLLinkElement {
  let link = document.querySelector<HTMLLinkElement>('link[data-qoe-favicon="1"]');
  if (!link) {
    // Remove static icon links so browsers honor the animated data URL cleanly
    document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]').forEach((el) => el.remove());
    link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/png';
    link.setAttribute('data-qoe-favicon', '1');
    document.head.appendChild(link);
  }
  return link;
}

function drawFrame(ctx: CanvasRenderingContext2D, t: number, busy: boolean) {
  const S = 64;
  ctx.clearRect(0, 0, S, S);

  // Obsidian rounded tile background
  ctx.fillStyle = '#101312';
  ctx.beginPath();
  ctx.roundRect(1, 1, S - 2, S - 2, 15);
  ctx.fill();

  // Beveled Hexagon crystal
  const cx = 32;
  const cy = 32;
  const r = 24;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  const bg = ctx.createLinearGradient(8, 8, 56, 56);
  bg.addColorStop(0, '#27332F');
  bg.addColorStop(1, '#121716');
  ctx.fillStyle = bg;
  ctx.fill();

  // Rotating subtle Chartreuse-Lime & Ice-Mint orbital rim highlight
  const rotX = cx + Math.cos(t) * 28;
  const rotY = cy + Math.sin(t) * 28;
  const rim = ctx.createLinearGradient(rotX, rotY, S - rotX, S - rotY);
  rim.addColorStop(0, '#E6FA94');
  rim.addColorStop(0.5, 'rgba(221, 242, 238, 0.5)');
  rim.addColorStop(1, 'rgba(74, 222, 155, 0.28)');
  ctx.strokeStyle = rim;
  ctx.lineWidth = busy ? 3.2 : 2.3;
  ctx.stroke();

  // Rising QuantOnEdge candlestick-pulse vector blade
  const pts: [number, number][] = [
    [17, 41],
    [25, 33],
    [32, 37],
    [46, 20],
  ];
  const lineGrad = ctx.createLinearGradient(16, 42, 48, 18);
  lineGrad.addColorStop(0, '#4ADE9B');
  lineGrad.addColorStop(0.58, '#DDF2EE');
  lineGrad.addColorStop(1, '#E6FA94');
  ctx.strokeStyle = lineGrad;
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.stroke();

  // Living breathing beacon dot at the apex edge
  const pulse = 0.5 + 0.5 * Math.sin(t * (busy ? 3.2 : 1.6));
  ctx.fillStyle = `rgba(230, 250, 148, ${0.22 + pulse * 0.36})`;
  ctx.beginPath();
  ctx.arc(46, 20, 5.2 + pulse * 3.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#E6FA94';
  ctx.beginPath();
  ctx.arc(46, 20, 3.6 + pulse * 1.1, 0, Math.PI * 2);
  ctx.fill();
}

export function startAnimatedFavicon(): () => void {
  if (typeof document === 'undefined' || running) return () => {};
  running = true;

  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  const tick = () => {
    if (document.hidden) return;
    phase += busyMode ? 0.42 : 0.16;
    drawFrame(ctx, phase, busyMode);
    try {
      ensureIconLink().href = canvas.toDataURL('image/png');
    } catch {
      // ignore sandboxed environments
    }
  };

  tick();
  timerId = window.setInterval(tick, 180);

  const onVis = () => {
    if (!document.hidden) tick();
  };
  document.addEventListener('visibilitychange', onVis);

  return () => {
    running = false;
    if (timerId != null) {
      window.clearInterval(timerId);
      timerId = null;
    }
    document.removeEventListener('visibilitychange', onVis);
  };
}

export function setAnimatedFaviconBusy(busy: boolean) {
  busyMode = busy;
}
