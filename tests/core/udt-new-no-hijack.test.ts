import { describe, it, expect } from 'vitest';
import { PineTS } from '../../src/index';

const makeProvider = (bars = 3) => {
    const data = Array.from({ length: bars }, (_, i) => ({
        open: 100 + i,
        high: 102 + i,
        low: 99 + i,
        close: 101 + i,
        volume: 1000,
        openTime: Date.UTC(2026, 0, 5, 14, 30) + i * 60_000,
    }));
    return {
        async getSymbolInfo() {
            return { ticker: 'TEST', tickerid: 'TEST', mintick: 0.25, timezone: 'America/New_York', session: '24x7' };
        },
        async getMarketData(_t: string, _tf: string, limit?: number) {
            return limit ? data.slice(-limit) : data;
        },
        async _getMarketDataNative(_t: string, _tf: string, limit?: number) {
            return limit ? data.slice(-limit) : data;
        },
    } as any;
};

describe('UDT constructor vs user method named new', () => {
    it('does not hijack UDT constructor Type.new() with a user method named new', async () => {
        const script = `//@version=6
indicator("udt-new-no-hijack")
type BarRec
    float c = 0.0
method new(BarRec[] arr) =>
    BarRec rec = BarRec.new()
    rec.c := close
    arr.push(rec)
    rec
var list = array.new<BarRec>()
list.new()
plot(list.last().c, "out")
`;
        const pine = new PineTS(makeProvider(3), 'TEST', '1', 3);
        const res = await pine.run(script);
        expect(res.plots['out'].data.map((d: any) => d.value)).toEqual([101, 102, 103]);
    });
});
