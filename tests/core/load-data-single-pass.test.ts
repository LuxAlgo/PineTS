import { describe, expect, it } from 'vitest';
import { PineTS } from '../../src/PineTS.class';

function makeBars() {
    return [
        { open: 1, high: 4, low: 0, close: 2, volume: 100, openTime: 1_000_000, closeTime: 1_000_100 },
        { open: 2, high: 5, low: 1, close: 3, volume: 200, openTime: 1_000_100, closeTime: 1_000_200 },
        { open: 3, high: 6, low: 2, close: 4, volume: 300, openTime: 1_000_200, closeTime: 1_000_300 },
    ];
}

describe('PineTS._loadData single-pass extraction', () => {
    it('extracts open/high/low/close/volume/time arrays exactly', async () => {
        const pine = new PineTS(makeBars(), 'BTCUSDC', '60');
        await pine.ready();
        expect(pine.open).toEqual([1, 2, 3]);
        expect(pine.high).toEqual([4, 5, 6]);
        expect(pine.low).toEqual([0, 1, 2]);
        expect(pine.close).toEqual([2, 3, 4]);
        expect(pine.volume).toEqual([100, 200, 300]);
        expect(pine.openTime).toEqual([1_000_000, 1_000_100, 1_000_200]);
        expect(pine.closeTime).toEqual([1_000_100, 1_000_200, 1_000_300]);
    });

    it('computes hl2/hlc3/ohlc4/hlcc4 with exact math', async () => {
        const pine = new PineTS(makeBars(), 'BTCUSDC', '60');
        await pine.ready();
        expect(pine.hl2).toEqual([
            (4 + 0) / 2,
            (5 + 1) / 2,
            (6 + 2) / 2,
        ]);
        expect(pine.hlc3).toEqual([
            (4 + 0 + 2) / 3,
            (5 + 1 + 3) / 3,
            (6 + 2 + 4) / 3,
        ]);
        expect(pine.ohlc4).toEqual([
            (4 + 0 + 1 + 2) / 4,
            (5 + 1 + 2 + 3) / 4,
            (6 + 2 + 3 + 4) / 4,
        ]);
        expect(pine.hlcc4).toEqual([
            (4 + 0 + 2 + 2) / 4,
            (5 + 1 + 3 + 3) / 4,
            (6 + 2 + 4 + 4) / 4,
        ]);
    });

    it('falls back to openTime + timeframe duration when closeTime is omitted', async () => {
        const bars = [
            { open: 1, high: 2, low: 0, close: 1, volume: 10, openTime: 1_000_000 },
            { open: 2, high: 3, low: 1, close: 2, volume: 20, openTime: 1_000_100 },
        ];
        const pine = new PineTS(bars, 'BTCUSDC', '60');
        await pine.ready();
        expect(pine.closeTime).toEqual([1_000_000 + 3_600_000, 1_000_100 + 3_600_000]);
    });

    it('handles empty market data without errors', async () => {
        const pine = new PineTS([], 'BTCUSDC', '60');
        await pine.ready();
        expect(pine.open).toEqual([]);
        expect(pine.high).toEqual([]);
        expect(pine.low).toEqual([]);
        expect(pine.close).toEqual([]);
        expect(pine.volume).toEqual([]);
        expect(pine.hl2).toEqual([]);
        expect(pine.hlc3).toEqual([]);
        expect(pine.ohlc4).toEqual([]);
        expect(pine.hlcc4).toEqual([]);
        expect(pine.openTime).toEqual([]);
        expect(pine.closeTime).toEqual([]);
    });
});
