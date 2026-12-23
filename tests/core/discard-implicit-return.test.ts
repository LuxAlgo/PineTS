import { describe, it, expect } from 'vitest';
import { PineTS } from '../../src/PineTS.class';
import { Provider } from '@pinets/marketData/Provider.class';

describe('discard identifier (_) as trailing function statement', () => {
    it('evaluates and returns RHS without referencing undeclared _', async () => {
        const pineTS = new PineTS(
            Provider.Mock,
            'BTCUSDC',
            '60',
            null,
            new Date('2024-01-01').getTime(),
            new Date('2024-01-02').getTime()
        );
        const code = `
//@version=5
indicator("discard implicit return")
f_noop(float x) =>
    y = x + 1
    int _ = 0
f_val(float x) =>
    float _ = x * 2
plot(f_noop(10), "noop")
plot(f_val(7), "val")
`;
        const r = await pineTS.run(code);
        expect(r.plots?.['noop']?.data?.at(-1)?.value).toBe(0);
        expect(r.plots?.['val']?.data?.at(-1)?.value).toBe(14);
    });
});
