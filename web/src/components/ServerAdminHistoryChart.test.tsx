// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type HistoryChartPoint,
  historyChartPeak,
  ServerAdminHistoryChart,
} from './ServerAdminHistoryChart';

const points: HistoryChartPoint[] = [
  { at: new Date('2026-11-26T07:00:00Z'), value: 100 },
  { at: new Date('2026-11-26T08:00:00Z'), value: null },
  { at: new Date('2026-11-26T09:00:00Z'), value: 0 },
  { at: new Date('2026-11-26T10:00:00Z'), value: 400 },
];

function renderChart(chartPoints = points) {
  return render(
    <ServerAdminHistoryChart
      label="History"
      points={chartPoints}
      peakLabel={(value) => `Peak ${value}`}
      formatValue={(value) => (value === null ? 'none' : `${value} ms`)}
      formatTime={(at) => `${at.getUTCHours()}h`}
    />,
  );
}

describe('historyChartPeak', () => {
  it('is the highest measured value', () => {
    expect(historyChartPeak(points)).toBe(400);
  });

  it('is null when nothing above zero was measured', () => {
    expect(historyChartPeak([])).toBeNull();
    expect(historyChartPeak([points[1], points[2]])).toBeNull();
  });
});

describe('ServerAdminHistoryChart', () => {
  afterEach(() => cleanup());

  it('labels the peak and the first and last bucket', () => {
    renderChart();
    expect(screen.getByText('Peak 400 ms')).toBeTruthy();
    expect(screen.getByText('7h')).toBeTruthy();
    expect(screen.getByText('10h')).toBeTruthy();
  });

  it('draws bars from the baseline in proportion to the peak', () => {
    const { container } = renderChart();
    const bars = [...container.querySelectorAll('rect:not(.is-target)')];
    expect(bars).toHaveLength(4);
    expect(bars[0].getAttribute('height')).toBe('25');
    expect(bars[3].getAttribute('height')).toBe('100');
    for (const bar of bars) {
      const top = Number(bar.getAttribute('y'));
      expect(top + Number(bar.getAttribute('height'))).toBe(100);
    }
  });

  it('marks buckets without a value or at zero as neutral', () => {
    const { container } = renderChart();
    const bars = [...container.querySelectorAll('rect:not(.is-target)')];
    expect(bars[1].getAttribute('class')).toBe('is-empty');
    expect(bars[2].getAttribute('class')).toBe('is-empty');
    expect(bars[0].getAttribute('class')).toBeNull();
  });

  it('reads out one bucket with the arrow keys', () => {
    renderChart();
    const chart = screen.getByRole('slider', { name: 'History' });
    expect(chart.getAttribute('aria-valuetext')).toBe('10h · 400 ms');
    fireEvent.keyDown(chart, { key: 'Home' });
    expect(chart.getAttribute('aria-valuetext')).toBe('7h · 100 ms');
    expect(screen.getByText('7h · 100 ms')).toBeTruthy();
    fireEvent.keyDown(chart, { key: 'ArrowRight' });
    expect(screen.getByText('8h · none')).toBeTruthy();
    fireEvent.blur(chart);
    expect(screen.queryByText('8h · none')).toBeNull();
  });

  it('reads out the bucket that is pointed at or tapped', () => {
    const { container } = renderChart();
    const targets = [...container.querySelectorAll('rect.is-target')];
    expect(targets).toHaveLength(4);
    fireEvent.pointerEnter(targets[0]);
    expect(screen.getByText('7h · 100 ms')).toBeTruthy();
    fireEvent.pointerDown(targets[3]);
    expect(screen.getByText('10h · 400 ms')).toBeTruthy();
    // A mouse that leaves the chart releases the bucket; a tap keeps it.
    const chart = screen.getByRole('slider', { name: 'History' });
    fireEvent.pointerLeave(chart, { pointerType: 'touch' });
    expect(screen.getByText('10h · 400 ms')).toBeTruthy();
    fireEvent.pointerLeave(chart, { pointerType: 'mouse' });
    expect(screen.queryByText('10h · 400 ms')).toBeNull();
  });

  it('renders nothing when no bucket has a value above zero', () => {
    const { container } = renderChart([points[1], points[2]]);
    expect(container.innerHTML).toBe('');
  });
});
