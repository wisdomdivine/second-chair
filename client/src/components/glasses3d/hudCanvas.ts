import type { GlassesScreen } from '@second-chair/contracts';

export const G2_HUD_WIDTH = 576;
export const G2_HUD_HEIGHT = 288;

export interface GlassesHudState {
  screen: GlassesScreen;
  headline: string;
  lines: string[];
  footer: string;
  elapsedLabel?: string;
  capturedCount?: number;
  audioLevel?: number;
}

const COLOR_OPTICAL_BLACK = '#07160A';
const COLOR_G2_PRIMARY = '#49FF52';
const COLOR_G2_SECONDARY = '#2ED337';
const COLOR_G2_GRID = 'rgba(73, 255, 82, 0.06)';
const COLOR_G2_CORNER = 'rgba(73, 255, 82, 0.28)';
const COLOR_G2_RULE = 'rgba(73, 255, 82, 0.24)';
const COLOR_G2_BAR_OFF = 'rgba(46, 211, 55, 0.34)';

const PAD_X = 36;
const CONTENT_WIDTH = G2_HUD_WIDTH - PAD_X * 2;
const FONT_SANS =
  '"Universal Sans Text", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const FONT_MONO =
  '"SF Mono", "JetBrains Mono", ui-monospace, Menlo, Monaco, Consolas, monospace';

const EMOJI_PATTERN = /\p{Extended_Pictographic}|\uFE0F|\u200D/gu;
const FORBIDDEN_PUNCTUATION_PATTERN = /[|\-\u2013\u2014]/g;

function clampUnit(value: number | undefined): number {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

export function sanitizeHudText(raw: string): string {
  return raw
    .replace(EMOJI_PATTERN, '')
    .replace(FORBIDDEN_PUNCTUATION_PATTERN, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) {
    return text;
  }
  const ellipsis = '...';
  let end = text.length;
  while (end > 1 && ctx.measureText(`${text.slice(0, end).trimEnd()}${ellipsis}`).width > maxWidth) {
    end -= 1;
  }
  return `${text.slice(0, end).trimEnd()}${ellipsis}`;
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  inputLines: string[],
  maxWidth: number,
  maxLines: number,
): string[] {
  const output: string[] = [];

  for (const rawLine of inputLines) {
    const clean = sanitizeHudText(rawLine);
    if (!clean) {
      continue;
    }

    const words = clean.split(' ');
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) {
          output.push(current);
          if (output.length >= maxLines) {
            output[maxLines - 1] = truncateLine(ctx, output[maxLines - 1], maxWidth);
            return output;
          }
        }
        if (ctx.measureText(word).width <= maxWidth) {
          current = word;
        } else {
          output.push(truncateLine(ctx, word, maxWidth));
          current = '';
          if (output.length >= maxLines) {
            return output;
          }
        }
      }
    }

    if (current) {
      output.push(current);
      if (output.length >= maxLines) {
        return output.slice(0, maxLines);
      }
    }
  }

  return output;
}

function drawSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  trackingPx: number,
): void {
  let cursorX = x;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    ctx.fillText(char, cursorX, y);
    cursorX += ctx.measureText(char).width + trackingPx;
  }
}

function drawWaveguideBase(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = COLOR_OPTICAL_BLACK;
  ctx.fillRect(0, 0, G2_HUD_WIDTH, G2_HUD_HEIGHT);

  ctx.strokeStyle = COLOR_G2_GRID;
  ctx.lineWidth = 1;
  ctx.beginPath();

  const step = 24;
  for (let x = step; x < G2_HUD_WIDTH; x += step) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, G2_HUD_HEIGHT);
  }
  for (let y = step; y < G2_HUD_HEIGHT; y += step) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(G2_HUD_WIDTH, y + 0.5);
  }
  ctx.stroke();

  const insetX = 16;
  const insetY = 14;
  const tick = 7;

  ctx.strokeStyle = COLOR_G2_CORNER;
  ctx.lineWidth = 1;
  ctx.beginPath();

  ctx.moveTo(insetX + 0.5, insetY + tick);
  ctx.lineTo(insetX + 0.5, insetY + 0.5);
  ctx.lineTo(insetX + tick, insetY + 0.5);

  ctx.moveTo(G2_HUD_WIDTH - insetX - tick, insetY + 0.5);
  ctx.lineTo(G2_HUD_WIDTH - insetX - 0.5, insetY + 0.5);
  ctx.lineTo(G2_HUD_WIDTH - insetX - 0.5, insetY + tick);

  ctx.moveTo(insetX + 0.5, G2_HUD_HEIGHT - insetY - tick);
  ctx.lineTo(insetX + 0.5, G2_HUD_HEIGHT - insetY - 0.5);
  ctx.lineTo(insetX + tick, G2_HUD_HEIGHT - insetY - 0.5);

  ctx.moveTo(G2_HUD_WIDTH - insetX - tick, G2_HUD_HEIGHT - insetY - 0.5);
  ctx.lineTo(G2_HUD_WIDTH - insetX - 0.5, G2_HUD_HEIGHT - insetY - 0.5);
  ctx.lineTo(G2_HUD_WIDTH - insetX - 0.5, G2_HUD_HEIGHT - insetY - tick);

  ctx.stroke();
}

function drawHorizontalRule(ctx: CanvasRenderingContext2D, y: number): void {
  ctx.strokeStyle = COLOR_G2_RULE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PAD_X, y + 0.5);
  ctx.lineTo(G2_HUD_WIDTH - PAD_X, y + 0.5);
  ctx.stroke();
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  footer: string,
  accentPrimary = false,
): void {
  const cleanFooter = sanitizeHudText(footer);
  if (!cleanFooter) {
    return;
  }

  drawHorizontalRule(ctx, 224);
  ctx.font = `500 20px ${FONT_SANS}`;
  ctx.fillStyle = accentPrimary ? COLOR_G2_PRIMARY : '#5BFF63';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(truncateLine(ctx, cleanFooter, CONTENT_WIDTH), PAD_X, 258);
}

function drawAudioMeter(
  ctx: CanvasRenderingContext2D,
  audioLevel: number,
  rightEdgeX: number,
  centerY: number,
): void {
  const barCount = 10;
  const barWidth = 4;
  const gap = 4;
  const totalWidth = barCount * barWidth + (barCount - 1) * gap;
  const startX = rightEdgeX - totalWidth;
  const activeBars = Math.round(audioLevel * barCount);

  for (let i = 0; i < barCount; i += 1) {
    const height = 6 + Math.round(((i + 1) / barCount) * 10);
    const x = startX + i * (barWidth + gap);
    const y = Math.round(centerY - height / 2);
    ctx.fillStyle = i < activeBars ? COLOR_G2_PRIMARY : COLOR_G2_BAR_OFF;
    ctx.fillRect(x, y, barWidth, height);
  }
}

function drawHeaderRow(
  ctx: CanvasRenderingContext2D,
  headline: string,
  elapsedLabel: string,
  headlineColor: string,
): void {
  ctx.textBaseline = 'alphabetic';

  if (elapsedLabel) {
    ctx.font = `500 17px ${FONT_MONO}`;
    ctx.fillStyle = COLOR_G2_SECONDARY;
    ctx.textAlign = 'right';
    ctx.fillText(elapsedLabel, G2_HUD_WIDTH - PAD_X, 46);
  }

  if (headline) {
    const reservedRight = elapsedLabel ? 96 : 0;
    ctx.font = `500 19px ${FONT_SANS}`;
    ctx.fillStyle = headlineColor;
    ctx.textAlign = 'left';
    ctx.fillText(
      truncateLine(ctx, headline, CONTENT_WIDTH - reservedRight),
      PAD_X,
      46,
    );
  }

  drawHorizontalRule(ctx, 64);
}

function renderIdleScreen(
  ctx: CanvasRenderingContext2D,
  headline: string,
  lines: string[],
  footer: string,
): void {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  if (headline) {
    ctx.font = `600 38px ${FONT_SANS}`;
    ctx.fillStyle = COLOR_G2_PRIMARY;
    ctx.fillText(truncateLine(ctx, headline, CONTENT_WIDTH), PAD_X, 114);
  }

  ctx.font = `500 25px ${FONT_SANS}`;
  const wrapped = wrapTextLines(ctx, lines, CONTENT_WIDTH, 2);
  ctx.fillStyle = '#6DFF74';
  wrapped.forEach((line, index) => {
    ctx.fillText(line, PAD_X, 160 + index * 32);
  });

  drawFooter(ctx, footer, true);
}

function renderListeningScreen(
  ctx: CanvasRenderingContext2D,
  headline: string,
  lines: string[],
  footer: string,
  elapsedLabel: string,
  capturedCount: number | undefined,
  audioLevel: number,
): void {
  const dotX = PAD_X + 5;
  const dotY = 40;

  if (audioLevel > 0.08) {
    ctx.strokeStyle = 'rgba(60, 250, 68, 0.35)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(dotX, dotY, 7 + audioLevel * 3, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = COLOR_G2_PRIMARY;
  ctx.beginPath();
  ctx.arc(dotX, dotY, 4.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = `500 19px ${FONT_SANS}`;
  ctx.fillStyle = COLOR_G2_PRIMARY;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const titleText = headline || 'Listening';
  ctx.fillText(truncateLine(ctx, titleText, CONTENT_WIDTH - 120), PAD_X + 20, 46);

  drawAudioMeter(ctx, audioLevel, G2_HUD_WIDTH - PAD_X, 40);
  drawHorizontalRule(ctx, 64);

  const cleanLines = lines.map(sanitizeHudText).filter(Boolean);

  if (elapsedLabel || capturedCount !== undefined) {
    const metricBaseline = cleanLines.length > 0 ? 132 : 148;
    const captionBaseline = metricBaseline + 26;

    if (elapsedLabel) {
      ctx.font = `500 42px ${FONT_MONO}`;
      ctx.fillStyle = COLOR_G2_PRIMARY;
      ctx.textAlign = 'left';
      ctx.fillText(elapsedLabel, PAD_X, metricBaseline);

      ctx.font = `400 16px ${FONT_SANS}`;
      ctx.fillStyle = COLOR_G2_SECONDARY;
      ctx.fillText('Meeting time', PAD_X, captionBaseline);
    }

    if (capturedCount !== undefined) {
      const countText = String(Math.max(0, Math.floor(capturedCount)));
      const labelText = capturedCount === 1 ? 'Promise noted' : 'Promises noted';

      ctx.font = `500 42px ${FONT_MONO}`;
      ctx.fillStyle = COLOR_G2_PRIMARY;
      ctx.textAlign = 'right';
      ctx.fillText(countText, G2_HUD_WIDTH - PAD_X, metricBaseline);

      ctx.font = `400 16px ${FONT_SANS}`;
      ctx.fillStyle = COLOR_G2_SECONDARY;
      ctx.fillText(labelText, G2_HUD_WIDTH - PAD_X, captionBaseline);
    }

    if (cleanLines.length > 0) {
      ctx.font = `400 18px ${FONT_SANS}`;
      ctx.fillStyle = COLOR_G2_SECONDARY;
      ctx.textAlign = 'left';
      const wrapped = wrapTextLines(ctx, cleanLines, CONTENT_WIDTH, 1);
      if (wrapped[0]) {
        ctx.fillText(wrapped[0], PAD_X, 202);
      }
    }
  } else {
    ctx.font = `500 22px ${FONT_SANS}`;
    const wrapped = wrapTextLines(ctx, cleanLines, CONTENT_WIDTH, 3);
    ctx.textAlign = 'left';
    wrapped.forEach((line, index) => {
      ctx.fillStyle = index === 0 ? COLOR_G2_PRIMARY : COLOR_G2_SECONDARY;
      ctx.fillText(line, PAD_X, 114 + index * 32);
    });
  }

  drawFooter(ctx, footer, false);
}

function renderAnswerScreen(
  ctx: CanvasRenderingContext2D,
  headline: string,
  lines: string[],
  footer: string,
  elapsedLabel: string,
): void {
  drawHeaderRow(ctx, headline || 'Answer', elapsedLabel, COLOR_G2_SECONDARY);

  ctx.font = `500 22px ${FONT_SANS}`;
  ctx.fillStyle = COLOR_G2_PRIMARY;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  const wrapped = wrapTextLines(ctx, lines, CONTENT_WIDTH, 4);
  const startY = wrapped.length <= 2 ? 116 : 102;
  wrapped.forEach((line, index) => {
    ctx.fillText(line, PAD_X, startY + index * 30);
  });

  drawFooter(ctx, footer, false);
}

function renderReviewScreen(
  ctx: CanvasRenderingContext2D,
  headline: string,
  lines: string[],
  footer: string,
  elapsedLabel: string,
): void {
  drawHeaderRow(ctx, headline || 'Review', elapsedLabel, COLOR_G2_SECONDARY);

  const primaryInput = lines.slice(0, 1);
  const detailInput = lines.slice(1);

  ctx.font = `500 23px ${FONT_SANS}`;
  ctx.fillStyle = COLOR_G2_PRIMARY;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  const primaryWrapped = wrapTextLines(ctx, primaryInput, CONTENT_WIDTH, 2);
  primaryWrapped.forEach((line, index) => {
    ctx.fillText(line, PAD_X, 108 + index * 30);
  });

  if (detailInput.length > 0) {
    ctx.font = `400 18px ${FONT_SANS}`;
    ctx.fillStyle = COLOR_G2_SECONDARY;
    const detailY = 108 + primaryWrapped.length * 30 + 12;
    const detailWrapped = wrapTextLines(ctx, detailInput, CONTENT_WIDTH, 2);
    detailWrapped.forEach((line, index) => {
      if (detailY + index * 26 <= 212) {
        ctx.fillText(line, PAD_X, detailY + index * 26);
      }
    });
  }

  drawFooter(ctx, footer, true);
}

function renderDoneScreen(
  ctx: CanvasRenderingContext2D,
  headline: string,
  lines: string[],
  footer: string,
  elapsedLabel: string,
): void {
  ctx.strokeStyle = COLOR_G2_PRIMARY;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'square';
  ctx.lineJoin = 'miter';
  ctx.beginPath();
  ctx.moveTo(PAD_X, 41);
  ctx.lineTo(PAD_X + 5, 46);
  ctx.lineTo(PAD_X + 15, 34);
  ctx.stroke();

  if (elapsedLabel) {
    ctx.font = `500 17px ${FONT_MONO}`;
    ctx.fillStyle = COLOR_G2_SECONDARY;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(elapsedLabel, G2_HUD_WIDTH - PAD_X, 46);
  }

  ctx.font = `500 20px ${FONT_SANS}`;
  ctx.fillStyle = COLOR_G2_PRIMARY;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(
    truncateLine(ctx, headline || 'All saved', CONTENT_WIDTH - 110),
    PAD_X + 26,
    46,
  );

  drawHorizontalRule(ctx, 64);

  ctx.font = `500 21px ${FONT_SANS}`;
  const wrapped = wrapTextLines(ctx, lines, CONTENT_WIDTH, 3);
  wrapped.forEach((line, index) => {
    ctx.fillStyle = index < 2 ? COLOR_G2_PRIMARY : COLOR_G2_SECONDARY;
    ctx.fillText(line, PAD_X, 110 + index * 32);
  });

  drawFooter(ctx, footer, false);
}

function renderPairScreen(
  ctx: CanvasRenderingContext2D,
  headline: string,
  lines: string[],
  footer: string,
): void {
  drawHeaderRow(ctx, headline || 'Connect account', '', COLOR_G2_SECONDARY);

  const cleanLines = lines.map(sanitizeHudText).filter(Boolean);
  const firstLine = cleanLines[0] ?? '';
  const looksLikeCode = firstLine.length > 0 && firstLine.length <= 10 && /^[A-Za-z0-9 ]+$/.test(firstLine);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  if (looksLikeCode) {
    ctx.font = `600 42px ${FONT_MONO}`;
    ctx.fillStyle = COLOR_G2_PRIMARY;
    drawSpacedText(ctx, firstLine.toUpperCase(), PAD_X, 134, 8);

    const rest = cleanLines.slice(1);
    if (rest.length > 0) {
      ctx.font = `400 18px ${FONT_SANS}`;
      ctx.fillStyle = COLOR_G2_SECONDARY;
      const wrapped = wrapTextLines(ctx, rest, CONTENT_WIDTH, 2);
      wrapped.forEach((line, index) => {
        ctx.fillText(line, PAD_X, 174 + index * 26);
      });
    }
  } else {
    ctx.font = `500 22px ${FONT_SANS}`;
    ctx.fillStyle = COLOR_G2_PRIMARY;
    const wrapped = wrapTextLines(ctx, cleanLines, CONTENT_WIDTH, 3);
    wrapped.forEach((line, index) => {
      ctx.fillText(line, PAD_X, 110 + index * 30);
    });
  }

  drawFooter(ctx, footer, false);
}

export function renderHudToCanvas(
  canvas: HTMLCanvasElement,
  state: GlassesHudState,
): void {
  if (canvas.width !== G2_HUD_WIDTH) {
    canvas.width = G2_HUD_WIDTH;
  }
  if (canvas.height !== G2_HUD_HEIGHT) {
    canvas.height = G2_HUD_HEIGHT;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  ctx.save();
  drawWaveguideBase(ctx);

  const headline = sanitizeHudText(state.headline);
  const footer = sanitizeHudText(state.footer);
  const elapsedLabel = state.elapsedLabel ? sanitizeHudText(state.elapsedLabel) : '';
  const audioLevel = clampUnit(state.audioLevel);

  switch (state.screen) {
    case 'IDLE':
      renderIdleScreen(ctx, headline, state.lines, footer);
      break;
    case 'LISTENING':
      renderListeningScreen(
        ctx,
        headline,
        state.lines,
        footer,
        elapsedLabel,
        state.capturedCount,
        audioLevel,
      );
      break;
    case 'ANSWER':
      renderAnswerScreen(ctx, headline, state.lines, footer, elapsedLabel);
      break;
    case 'REVIEW':
      renderReviewScreen(ctx, headline, state.lines, footer, elapsedLabel);
      break;
    case 'DONE':
      renderDoneScreen(ctx, headline, state.lines, footer, elapsedLabel);
      break;
    case 'PAIR':
      renderPairScreen(ctx, headline, state.lines, footer);
      break;
  }

  ctx.restore();
}
