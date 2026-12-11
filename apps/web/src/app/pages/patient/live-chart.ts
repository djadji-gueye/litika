import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { linePath, nearestIndex, scale, ticks, timeLabel, yDomain, type Domain } from '../../core/chart-math';

export interface ChartPoint {
  t: number;
  v: number | null;
}
export interface ChartLine {
  value: number;
  label: string;
  preview?: boolean;
}
export interface ChartSpan {
  from: number;
  to: number;
  kind: 'critical' | 'technical';
  label: string;
}

const W = 800;
const H = 240;
const L = 44;
const R = 12;
const T = 14;
const B = 26;
const fmtTick = (v: number): string => String(Math.round(v * 10) / 10).replace('.', ',');

@Component({
  selector: 'app-live-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap">
      <svg [attr.viewBox]="'0 0 ' + dim.W + ' ' + dim.H" role="img"
           [attr.aria-label]="name() + ' sur la période affichée'"
           (mousemove)="move($event)" (mouseleave)="cursorChange.emit(null)">
        <rect x="0" y="0" [attr.width]="dim.W" [attr.height]="dim.H" fill="transparent" />

        @if (showZone() && zoneRect(); as z) {
          <rect [attr.x]="dim.L" [attr.y]="z.y" [attr.width]="dim.W - dim.L - dim.R" [attr.height]="z.h"
                fill="#1e8e5a" fill-opacity="0.08" />
        }

        @for (t of yTicks(); track t.v) {
          <line [attr.x1]="dim.L" [attr.x2]="dim.W - dim.R" [attr.y1]="t.y" [attr.y2]="t.y" stroke="#e8edf3" />
          <text [attr.x]="dim.L - 6" [attr.y]="t.y + 4" text-anchor="end" class="tick">{{ t.label }}</text>
        }
        @for (t of xTicks(); track $index) {
          <text [attr.x]="t.x" [attr.y]="dim.H - 6" [attr.text-anchor]="t.anchor" class="tick">{{ t.label }}</text>
        }

        @for (s of spanRects(); track $index) {
          <rect [attr.x]="s.x" [attr.y]="dim.T" [attr.width]="s.w" [attr.height]="dim.H - dim.B - dim.T"
                [attr.fill]="s.kind === 'critical' ? '#d0302f' : '#d98d00'" fill-opacity="0.12" />
        }
        @if (showMarkers()) {
          @for (s of spanRects(); track $index) {
            @if (s.startVisible) {
              <line [attr.x1]="s.x" [attr.x2]="s.x" [attr.y1]="dim.T" [attr.y2]="dim.H - dim.B"
                    [attr.stroke]="s.kind === 'critical' ? '#d0302f' : '#d98d00'" stroke-width="1.5" />
              <text [attr.x]="s.x" [attr.y]="dim.T + 10" text-anchor="middle" font-size="11">
                {{ s.kind === 'critical' ? '⚠' : '🔌' }}
              </text>
            }
          }
        }

        @for (l of lineEls(); track $index) {
          <line [attr.x1]="dim.L" [attr.x2]="dim.W - dim.R" [attr.y1]="l.y" [attr.y2]="l.y"
                [attr.stroke]="l.preview ? '#0b5ed7' : '#d0302f'" stroke-width="1.5" stroke-dasharray="6 4" />
          <text [attr.x]="dim.W - dim.R - 4" [attr.y]="l.y - 4" text-anchor="end" class="lbl"
                [attr.fill]="l.preview ? '#0b5ed7' : '#d0302f'">{{ l.label }}</text>
        }

        <path [attr.d]="path()" fill="none" [attr.stroke]="color()" stroke-width="2" stroke-linejoin="round" />

        @if (tip(); as t) {
          <line [attr.x1]="t.x" [attr.x2]="t.x" [attr.y1]="dim.T" [attr.y2]="dim.H - dim.B"
                stroke="#0e1f3a" stroke-opacity="0.5" />
          @if (t.y !== null) {
            <circle [attr.cx]="t.x" [attr.cy]="t.y" r="4" [attr.fill]="color()" stroke="#fff" stroke-width="1.5" />
          }
        }
      </svg>

      @if (tip(); as t) {
        <div class="tip" [style.left]="'clamp(90px, ' + t.leftPct + '%, calc(100% - 90px))'">
          {{ t.text }}
          @if (t.alarm) { <br /><strong>⚠ {{ t.alarm }}</strong> }
        </div>
      }
    </div>
  `,
  styles: `
    .wrap { position: relative; }
    svg { width: 100%; height: auto; display: block; }
    .tick { font-size: 11px; fill: #5a6b82; }
    .lbl { font-size: 11px; font-weight: 600; }
    .tip { position: absolute; top: 0; transform: translateX(-50%); background: #0e1f3a; color: #fff; font-size: 12px;
           padding: 6px 10px; border-radius: 6px; pointer-events: none; white-space: nowrap; }
  `,
})
export class LiveChart {
  readonly name = input.required<string>();
  readonly points = input.required<readonly ChartPoint[]>();
  readonly from = input.required<number>();
  readonly to = input.required<number>();
  readonly base = input.required<Domain>();
  readonly unit = input('');
  readonly digits = input(0);
  readonly color = input('#0a8bb3');
  readonly lines = input<readonly ChartLine[]>([]);
  readonly zone = input<Domain | null>(null);
  readonly spans = input<readonly ChartSpan[]>([]);
  readonly showMarkers = input(true);
  readonly showZone = input(true);
  readonly cursor = input<number | null>(null);
  readonly cursorChange = output<number | null>();

  protected readonly dim = { W, H, L, R, T, B };

  private readonly domain = computed(() =>
    yDomain(
      [
        ...this.points().flatMap((p) => (p.v === null ? [] : [p.v])),
        ...this.lines().map((l) => l.value),
      ],
      this.base(),
    ),
  );
  private readonly x = computed(() => scale({ min: this.from(), max: this.to() }, L, W - R));
  private readonly y = computed(() => scale(this.domain(), H - B, T));

  protected readonly path = computed(() => linePath(this.points(), this.x(), this.y()));
  protected readonly yTicks = computed(() =>
    ticks(this.domain()).map((v) => ({ v, y: this.y()(v), label: fmtTick(v) })),
  );
  protected readonly xTicks = computed(() => {
    const seconds = this.to() - this.from() <= 15 * 60_000;
    return Array.from({ length: 5 }, (_, i) => {
      const t = this.from() + ((this.to() - this.from()) * i) / 4;
      return {
        x: this.x()(t),
        label: timeLabel(t, seconds),
        anchor: i === 0 ? 'start' : i === 4 ? 'end' : 'middle',
      };
    });
  });
  protected readonly zoneRect = computed(() => {
    const z = this.zone();
    if (!z) return null;
    const top = this.y()(z.max);
    return { y: top, h: Math.max(this.y()(z.min) - top, 0) };
  });
  protected readonly lineEls = computed(() =>
    this.lines().map((l) => ({ y: this.y()(l.value), label: l.label, preview: !!l.preview })),
  );
  protected readonly spanRects = computed(() => {
    const x = this.x();
    const from = this.from();
    const to = this.to();
    return this.spans()
      .filter((s) => s.to >= from && s.from <= to)
      .map((s) => {
        const a = Math.max(s.from, from);
        const b = Math.min(s.to, to);
        return { x: x(a), w: Math.max(x(b) - x(a), 2), kind: s.kind, startVisible: s.from >= from };
      });
  });

  protected readonly tip = computed(() => {
    const c = this.cursor();
    if (c === null) return null;
    const pts = this.points();
    const p = pts[nearestIndex(pts, c)];
    if (!p) return null;
    const inAlarm = this.spans().find((s) => p.t >= s.from && p.t <= s.to);
    const value = p.v === null ? '--' : p.v.toFixed(this.digits()).replace('.', ',');
    const px = this.x()(p.t);
    return {
      x: px,
      y: p.v === null ? null : this.y()(p.v),
      leftPct: (px / W) * 100,
      text: `${timeLabel(p.t, true)} · ${this.name()} ${value} ${this.unit()}`.trim(),
      alarm: inAlarm?.label ?? null,
    };
  });

  protected move(e: MouseEvent): void {
    const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const t = this.from() + ((px - L) / (W - L - R)) * (this.to() - this.from());
    this.cursorChange.emit(Math.min(Math.max(t, this.from()), this.to()));
  }
}
