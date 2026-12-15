# Inspect a Pine plot against its input candles

When debugging an indicator on [custom data](data-providers.md#custom-data),
match plot points to the candles that produced them. This example uses a
deterministic set of hourly bars and a five-bar SMA. It works without a data
provider or credentials.

In a new, empty directory outside the checkout, use Node.js 22.12+ to install
PineTS and a browser renderer.

```sh
npm init -y
npm install vite@6 pinets https://github.com/OpenByteInc/dinger-charts/releases/download/v0.1.0/dinger-charts-0.1.0.tgz
```

Save this as `index.html`. Run `npx vite` and open the local URL in a WebGL 2 browser.

```html
<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Inspect a five-bar SMA</title>
  <p>Point to a candle to inspect the corresponding Pine plot value.</p>
  <output id="point"></output>
  <div id="chart" style="height: 65vh; min-height: 340px"></div>
  <script type="module">
    import { PineTS } from 'pinets';
    import { createDingerChart } from 'dinger-charts';
    import 'dinger-charts/style.css';

    const hour = 3600000;
    const bars = Array.from({ length: 48 }, (_, i) => {
        const openTime = Date.UTC(2025, 0, 1) + i * hour;
        const open = 100 + Math.sin(i / 4) * 5;
        const close = 100 + Math.sin((i + 1) / 4) * 5;
        return {
            openTime, closeTime: openTime + hour - 1, open, close,
            low: Math.min(open, close) - 1,
            high: Math.max(open, close) + 1,
            volume: 100 + (i % 8) * 20,
        };
    });

    const pine = new PineTS(bars);
    const script = [
        '//@version=6',
        'indicator("Custom SMA")',
        'plot(ta.sma(close, 5), "SMA")',
    ].join('\n');
    const { plots } = await pine.run(script);
    const sma = new Map(plots.SMA.data.map(point => [point.time, point.value]));

    const chart = createDingerChart(document.querySelector('#chart'), {
        view: 'cells', timeZone: 'UTC', observations: false,
    });
    chart.setData(bars.map(({ openTime, open, high, low, close, volume }) => ({
        timestamp: openTime, open, high, low, close, volume,
    }))).fitContent();

    chart.on('select', ({ timestamp }) => {
        const value = sma.get(timestamp);
        document.querySelector('#point').textContent = new Date(timestamp).toISOString() +
            ' · SMA(5) ' + (Number.isFinite(value) ? value.toFixed(2) : 'warming up');
    });
    const off = chart.on('render', () => {
        off();
        chart.select(bars[4].openTime, bars[4].close);
    });
  </script>
</html>
```

The initial selection is the fifth bar. Its SMA should equal the mean of
the first five closes. Select an earlier bar to check the warm-up behavior.
Use the plot's `time` and the candle's `openTime` in milliseconds so missing
points cannot shift the correspondence by one row.

The price cells in Dinger Charts estimate the volume distribution within
each bar. PineTS runs on the original OHLCV rows.
