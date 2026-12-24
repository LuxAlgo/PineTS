import { describe, it, expect } from 'vitest';
import { PineTS } from '../../src/PineTS.class';
import { Provider } from '@pinets/marketData/Provider.class';

function makePineTS() {
    return new PineTS(
        Provider.Mock,
        'BTCUSDC',
        '60',
        null,
        new Date('2024-01-01').getTime(),
        new Date('2024-01-03').getTime()
    );
}

describe('int(na)/float(na) and array.new(size, initial_value)', () => {
    it('int(na) and float(na) return na instead of throwing', async () => {
        const pineTS = makePineTS();
        const code = `
//@version=5
indicator("na casts")
float x = na
i = int(x)
f = float(x)
plot(na(i) ? 1 : 0, "i_na")
plot(na(f) ? 1 : 0, "f_na")
plot(int(3.9), "i_val")
plot(float(3), "f_val")
`;
        const r = await pineTS.run(code);
        expect(r.plots?.['i_na']?.data?.at(-1)?.value).toBe(1);
        expect(r.plots?.['f_na']?.data?.at(-1)?.value).toBe(1);
        expect(r.plots?.['i_val']?.data?.at(-1)?.value).toBe(3);
        expect(r.plots?.['f_val']?.data?.at(-1)?.value).toBe(3);
    });

    it('array.new<polyline>(n, na) accepts na and drawing objects without defaulting to int', async () => {
        const pineTS = makePineTS();
        const code = `
//@version=6
indicator("array.new na polyline", overlay=true)
var poly = array.new<polyline>(3, na)
if bar_index == 2
    pts = array.from(chart.point.from_index(0, close), chart.point.from_index(2, high))
    poly.set(0, polyline.new(pts))
plot(poly.size(), "sz")
`;
        const r = await pineTS.run(code);
        expect(r.plots?.['sz']?.data?.at(-1)?.value).toBe(3);
    });

    it('array.new preserves falsy initial_value types (bool false and empty string)', async () => {
        const pineTS = makePineTS();
        const code = `
//@version=6
indicator("array.new falsy")
var bs = array.new<bool>(2, false)
var ss = array.new<string>(2, "")
bs.set(0, true)
ss.set(0, "ok")
plot(bs.get(0) ? 1 : 0, "b0")
plot(bs.get(1) ? 1 : 0, "b1")
plot(str.length(ss.get(0)), "s0")
plot(str.length(ss.get(1)), "s1")
`;
        const r = await pineTS.run(code);
        expect(r.plots?.['b0']?.data?.at(-1)?.value).toBe(1);
        expect(r.plots?.['b1']?.data?.at(-1)?.value).toBe(0);
        expect(r.plots?.['s0']?.data?.at(-1)?.value).toBe(2);
        expect(r.plots?.['s1']?.data?.at(-1)?.value).toBe(0);
    });
});
