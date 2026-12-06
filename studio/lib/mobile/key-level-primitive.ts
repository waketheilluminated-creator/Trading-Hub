import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, SeriesAttachedParameter, Time } from "lightweight-charts";
import { keyLevelLineSpan, type MobileKeyLevelLine } from "./key-level-lines.ts";

type PriceToY = (price: number) => number | null;

class KeyLevelRenderer implements IPrimitivePaneRenderer {
  constructor(
    private readonly getLines: () => readonly MobileKeyLevelLine[],
    private readonly getMark: () => number,
    private readonly getPriceToY: () => PriceToY | null,
  ) {}

  draw(target: CanvasRenderingTarget2D): void {
    const priceToY = this.getPriceToY();
    if (!priceToY) return;
    const lines = this.getLines();
    const markY = priceToY(this.getMark());
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      for (const line of lines) {
        const y = priceToY(line.price);
        if (y == null) continue;
        const span = keyLevelLineSpan(mediaSize.width, y, markY);
        if (!span) continue;
        context.save();
        context.globalAlpha = line.alpha;
        context.strokeStyle = line.color;
        context.lineWidth = line.width;
        context.beginPath();
        context.moveTo(span.x1, y);
        context.lineTo(span.x2, y);
        context.stroke();
        context.restore();
      }
    });
  }
}

class KeyLevelPaneView implements IPrimitivePaneView {
  constructor(private readonly paneRenderer: KeyLevelRenderer) {}
  zOrder(): "top" { return "top"; }
  renderer(): IPrimitivePaneRenderer { return this.paneRenderer; }
}

/** Pane strokes only. Showing lines never refits the price scale. */
export class MobileKeyLevelPrimitive implements ISeriesPrimitive<Time> {
  private lines: readonly MobileKeyLevelLine[] = [];
  private mark = 0;
  private priceToY: PriceToY | null = null;
  private requestUpdate: (() => void) | null = null;
  private readonly paneRenderer = new KeyLevelRenderer(() => this.lines, () => this.mark, () => this.priceToY);
  private readonly views = [new KeyLevelPaneView(this.paneRenderer)];

  attached({ series, requestUpdate }: SeriesAttachedParameter<Time>): void {
    this.priceToY = (price) => series.priceToCoordinate(price);
    this.requestUpdate = requestUpdate;
    requestUpdate();
  }

  detached(): void {
    this.priceToY = null;
    this.requestUpdate = null;
  }

  setLines(lines: readonly MobileKeyLevelLine[], mark: number): void {
    this.lines = lines;
    this.mark = mark;
    this.requestUpdate?.();
  }

  updateAllViews(): void {}

  paneViews() { return this.views; }
}
