import { describe, it, expect } from 'vitest';
import { PineTS } from '../../src/PineTS.class';
import { Provider } from '@pinets/marketData/Provider.class';

describe('tuple destructuring as trailing function/branch statement', () => {
    it('implicitly returns the destructured tuple from a function body and if/else branches', async () => {
        const pineTS = new PineTS(
            Provider.Mock,
            'BTCUSDC',
            '60',
            null,
            new Date('2024-01-01').getTime(),
            new Date('2024-01-02').getTime()
        );
        const code = `
//@version=6
indicator("tuple destructure implicit return")
f_pair(float x) =>
    [x + 1, x * 2]
f_direct(float x) =>
    [a, b] = f_pair(x)
f_branch(bool usePair, float x) =>
    if usePair
        [a, b] = f_pair(x)
    else
        [x - 1, x - 2]
[da, db] = f_direct(10)
[ba, bb] = f_branch(true, 10)
[ea, eb] = f_branch(false, 10)
plot(da, "da")
plot(db, "db")
plot(ba, "ba")
plot(bb, "bb")
plot(ea, "ea")
plot(eb, "eb")
`;
        const r = await pineTS.run(code);
        expect(r.plots?.['da']?.data?.at(-1)?.value).toBe(11);
        expect(r.plots?.['db']?.data?.at(-1)?.value).toBe(20);
        expect(r.plots?.['ba']?.data?.at(-1)?.value).toBe(11);
        expect(r.plots?.['bb']?.data?.at(-1)?.value).toBe(20);
        expect(r.plots?.['ea']?.data?.at(-1)?.value).toBe(9);
        expect(r.plots?.['eb']?.data?.at(-1)?.value).toBe(8);
    });
});
