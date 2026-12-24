import { describe, it, expect } from 'vitest';
import { PineTS, Provider } from '../../src/index';

const makeProvider = (bars = 5) => {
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

describe('transpiler shadowing, loop-header, switch-tuple, and input namespace fixes', () => {
    it('resolves parameter shadowing a UDT type name in array.* and compound field assignment', async () => {
        const script = `//@version=6
indicator("udt-param-shadow")
type Track
    int count = 0
type Holder
    int[] items
    Track tr
var h = Holder.new(array.new_int(), Track.new(0))
update(Holder Holder) =>
    array.unshift(Holder.items, 1)
    Holder.tr.count += 1
update(h)
plot(array.size(h.items) + h.tr.count, "out")
`;
        const pine = new PineTS(makeProvider(3), 'TEST', '1', 3);
        const res = await pine.run(script);
        expect(res.plots['out'].data.map((d: any) => d.value)).toEqual([2, 4, 6]);
    });

    it('supports na(...) inside a v5 for-loop bound without wrapping na as a series', async () => {
        const script = `//@version=5
indicator("for-na-bound")
levels = array.from(1.0, 2.0)
total = 0.0
for x = 0 to (not na(array.get(levels, 0)) ? array.size(levels) - 1 : na)
    total += array.get(levels, x)
plot(total, "out")
`;
        const pine = new PineTS(makeProvider(2), 'TEST', '1', 2);
        const res = await pine.run(script);
        expect(res.plots['out'].data.map((d: any) => d.value)).toEqual([3, 3]);
    });

    it('transforms outer variable references inside tuple destructuring within a switch value arm', async () => {
        const script = `//@version=6
indicator("switch-arm-tuple")
basis = close
pair(src) => [src, src * 2]
mode = "A"
[a, b] = switch mode
    "A" =>
        [s, t] = pair(basis)
        [s + 1, t]
    => [0.0, 0.0]
plot(a + b, "out")
`;
        const pine = new PineTS(makeProvider(3), 'TEST', '1', 3);
        const res = await pine.run(script);
        expect(res.plots['out'].data.map((d: any) => d.value)).toEqual([304, 307, 310]);
    });

    it('allows built-in namespace member access (size.auto) in input.* when a user var shadows size', async () => {
        const script = `//@version=6
indicator("input-size-shadow")
size = input.string("auto", "S1", options=["auto", "tiny"])
holdSize = input.string(size.auto, "S2", options=[size.auto, size.tiny])
plot(size == holdSize ? 1 : 0, "out")
`;
        const pine = new PineTS(makeProvider(2), 'TEST', '1', 2);
        const res = await pine.run(script);
        expect(res.plots['out'].data.map((d: any) => d.value)).toEqual([1, 1]);
    });
});
