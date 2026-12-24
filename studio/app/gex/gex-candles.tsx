"use client";

import { useEffect, useRef } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { GexCandle } from "@/lib/gex/candles.ts";

export type PriceToY = (price: number) => number | null;

type Levels = {
  spot: number | null;
  callWall: number | null;
  putWall: number | null;
  gammaFlip: number | null;
  pinStrike: number | null;
};

export function GexCandles({
  candles,
  levels,
  onScale,
}: {
  candles: GexCandle[];
  levels: Levels;
  onScale: (priceToY: PriceToY | null) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const linesRef = useRef<IPriceLine[]>([]);
  const onScaleRef = useRef(onScale);
  useEffect(() => {
    onScaleRef.current = onScale;
  }, [onScale]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const chart = createChart(host, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#000000" },
        textColor: "#8C8C8C",
        fontFamily: '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif',
        fontSize: 11,
      },
      grid: { vertLines: { color: "#222222" }, horzLines: { color: "#222222" } },
      rightPriceScale: { borderColor: "#303030", scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: "#303030", timeVisible: true, secondsVisible: false },
      crosshair: { mode: CrosshairMode.Normal },
    });
    const series = chart.addSeries(CandlestickSeries, {
      upColor: "#089981",
      downColor: "#F23645",
      wickUpColor: "#089981",
      wickDownColor: "#F23645",
      borderVisible: false,
    });
    chartRef.current = chart;
    seriesRef.current = series;

    const publish = () => {
      onScaleRef.current((price) => {
        const y = series.priceToCoordinate(price);
        return y == null ? null : y;
      });
    };
    publish();
    chart.timeScale().subscribeVisibleLogicalRangeChange(publish);
    const observer = new ResizeObserver(publish);
    observer.observe(host);
    host.addEventListener("pointerup", publish);
    host.addEventListener("wheel", publish, { passive: true });

    return () => {
      observer.disconnect();
      host.removeEventListener("pointerup", publish);
      host.removeEventListener("wheel", publish);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(publish);
      onScaleRef.current(null);
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    series.setData(candles.map((candle) => ({
      time: candle.time as UTCTimestamp,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
    })));
    if (candles.length) chart.timeScale().fitContent();
    onScaleRef.current((price) => {
      const y = series.priceToCoordinate(price);
      return y == null ? null : y;
    });
  }, [candles]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    for (const line of linesRef.current) series.removePriceLine(line);
    linesRef.current = [];
    const add = (price: number | null, color: string, title: string, dashed: boolean) => {
      if (price == null || !(price > 0)) return;
      linesRef.current.push(series.createPriceLine({
        price,
        color,
        lineWidth: 1,
        lineStyle: dashed ? LineStyle.Dashed : LineStyle.Solid,
        axisLabelVisible: false,
        title,
      }));
    };
    add(levels.spot, "#2962FF", levels.spot != null ? `Spot ${levels.spot.toFixed(2)}` : "Spot", false);
    add(levels.callWall, "#089981", levels.callWall != null ? `CW ${levels.callWall}` : "CW", true);
    add(levels.putWall, "#F23645", levels.putWall != null ? `PW ${levels.putWall}` : "PW", true);
    add(levels.gammaFlip, "#FF9800", levels.gammaFlip != null ? `Flip ${levels.gammaFlip.toFixed(2)}` : "Flip", true);
    add(levels.pinStrike, "#9C27B0", levels.pinStrike != null ? `Pin ${levels.pinStrike}` : "Pin", true);
  }, [levels]);

  return <div className="gex-kline" data-gex-kline="true" ref={hostRef} aria-label="US equity candlestick chart" />;
}
