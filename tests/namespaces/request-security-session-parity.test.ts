// SPDX-License-Identifier: AGPL-3.0-only

import { expect, it } from 'vitest';
import { PineTS } from '../../src/PineTS.class';
import type { IProvider, ISymbolInfo } from '../../src/marketData/IProvider';
import type { Kline } from '../../src/marketData/types';

function bar(startHour: number, endHour: number, close: number): Kline {
    const midnight = Date.UTC(2024, 0, 8);
    return {
        openTime: midnight + startHour * 3600000,
        closeTime: midnight + endHour * 3600000,
        open: close,
        high: close,
        low: close,
        close,
        volume: 1,
        quoteAssetVolume: 0,
        numberOfTrades: 1,
        takerBuyBaseAssetVolume: 0,
        takerBuyQuoteAssetVolume: 0,
        ignore: 0,
    };
}

it('request.security carries daily equity data across overnight 4H chart bars (#406)', async () => {
    // Reproduce the reference table in #406. The daily session runs from 14:30 to 21:00 UTC.
    const chart = Array.from({ length: 18 }, (_, i) => bar(4 * i - 1, 4 * i + 3, 100 + i));
    const daily = [0, 24, 48].map((day, i) => bar(day + 14.5, day + 21, (i + 1) * 10));
    const provider: IProvider = {
        configure() {},
        async getMarketData(_ticker, timeframe) {
            return (timeframe === 'D' ? daily : chart).map(row => ({ ...row }));
        },
        async getSymbolInfo(ticker) {
            const session = ticker.endsWith('EQ') ? '0930-1600' : '24x7';
            return { ticker, tickerid: ticker, timezone: 'America/New_York', session, mintick: 0.01 } as ISymbolInfo;
        },
    };

    const pine = new PineTS(provider, 'X:CHART', '240', undefined, chart[0].openTime, chart[chart.length - 1].openTime);
    const { plots } = await pine.run(`//@version=6
indicator("Sessions")
plot(request.security("X:EQ", "D", close), "off")
plot(request.security("X:EQ", "D", close, lookahead=barmerge.lookahead_on), "on")`);

    // Mon 10:00 to Tue 18:00 in New York. The 14:00 chart bar straddles the 16:00 equity close.
    const values = (key: string) => plots[key].data.slice(4, 13).map(point => point.value);
    expect.soft(values('off')).toEqual([NaN, 10, 10, 10, 10, 10, 10, 20, 20]);
    expect(values('on')).toEqual([10, 10, 10, 10, 10, 10, 20, 20, 20]);
});
