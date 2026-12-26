import type { HudCredit, HudView } from '../types';
import { INK, WHITE, css } from './color';
import { clamp01 } from './geometry';
import { clearShadow } from './panels';
import { fitBlock } from './text';

const SEPARATOR = ' \u00b7 ';
const WEIGHT = 500;
const MAX_SIZE = 9.5;
const MIN_SIZE = 8;
const LEADING = 1.3;
const PREFERRED_LINES = 2;
const LINE_LIMIT = 8;
const SIDE_MARGIN = 12;
const EDGE_MARGIN = 5;
const HALO_BLUR = 2.5;

export function drawCredit(
  ctx: CanvasRenderingContext2D,
  credit: HudCredit,
  view: HudView,
  scale: number,
  ratio: number,
  dark: boolean,
): void {
  const opacity = clamp01(credit.opacity);
  const text = credit.lines.join(SEPARATOR);
  if (opacity <= 0 || text.length === 0) return;
  const x = SIDE_MARGIN * scale;
  const maxWidth = view.width - x * 2;
  const preferred = fitBlock(ctx, text, WEIGHT, MAX_SIZE * scale, MIN_SIZE * scale, maxWidth, PREFERRED_LINES, LEADING);
  if (!preferred) return;
  const complete = preferred.lines.join(' ') === text;
  const block = complete
    ? preferred
    : fitBlock(ctx, text, WEIGHT, MIN_SIZE * scale, MIN_SIZE * scale, maxWidth, LINE_LIMIT, LEADING);
  if (!block) return;
  const height = block.lines.length * block.lineHeight;
  const top = view.height - EDGE_MARGIN * scale - height;
  ctx.save();
  clearShadow(ctx);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = css(dark ? WHITE : INK, 0.9 * opacity);
  const paint = (): void => {
    block.lines.forEach((line, index) => ctx.fillText(line, x, top + index * block.lineHeight + block.size));
  };
  ctx.shadowColor = css(dark ? INK : WHITE, 0.85 * opacity);
  ctx.shadowBlur = HALO_BLUR * scale * ratio;
  paint();
  paint();
  clearShadow(ctx);
  paint();
  ctx.restore();
}
