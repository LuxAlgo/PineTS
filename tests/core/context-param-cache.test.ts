// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect } from 'vitest';
import { PineTS, Provider } from 'index';
import { Context } from '../../src/Context.class';

describe('Context.param() and Context.callParam() Series caching', () => {
    it('reuses the same Series instance for repeated named scalar params (unit)', () => {
        const context: any = new Context({
            marketData: [],
            source: 'close',
            tickerId: 'BTCUSDC',
            timeframe: 'W',
            startTime: new Date('2018-12-10').getTime(),
            endTime: new Date('2019-01-01').getTime(),
        });

        // param(source, index, name) — source first, index second, name third
        const s1 = context.param(10, 0, 'x');
        const s2 = context.param(20, 0, 'x');
        expect(s1).toBe(s2);
        expect(s1.data).toBe(s2.data);
        expect(s1.data[s1.data.length - 1]).toBe(20);

        // callParam(value, key) — value first, key second
        const c1 = context.callParam(100, 'k1');
        const c2 = context.callParam(200, 'k1');
        expect(c1).toBe(c2);
        expect(c1.data).toBe(c2.data);
        expect(c1.data[c1.data.length - 1]).toBe(200);

        // undefined name should not cache
        const u1 = context.param(10, 0, undefined);
        const u2 = context.param(10, 0, undefined);
        expect(u1).not.toBe(u2);
    });

    it('end-to-end: ta.sma and math.max produce exact values', async () => {
        const SCRIPT = `//@version=5
indicator("param cache")
x = input.int(3, "x")
y = input.int(20, "y")
sma1 = ta.sma(close, x)
sma2 = ta.sma(close, x)
mx = math.max(x, y)
plot(sma1, "sma1")
plot(sma2, "sma2")
plot(mx, "mx")
`;
        const pineTS = new PineTS(Provider.Mock, 'BTCUSDC', 'W', null, new Date('2018-12-10').getTime(), new Date('2019-01-01').getTime());
        // run() returns the Context object itself
        const res: any = await pineTS.run(SCRIPT);
        expect(res).toBeDefined();
        expect(res.plots).toBeDefined();

        const closes: number[] = res.plots.close?.data?.map((p: any) => p.value) ?? [];
        const sma1: any[] = res.plots.sma1.data;
        const sma2: any[] = res.plots.sma2.data;
        const mx: any[] = res.plots.mx.data;

        expect(sma1.length).toBe(sma2.length);
        for (let i = 0; i < sma1.length; i++) {
            // identical calls must yield identical values on every bar
            expect(sma2[i].value).toEqual(sma1[i].value);
            // and must match the manual 3-bar mean of closes
            if (i >= 2 && closes.length === sma1.length) {
                const manual = (closes[i] + closes[i - 1] + closes[i - 2]) / 3;
                expect(sma1[i].value).toBeCloseTo(manual, 6);
            }
            // math.max(3, 20) is 20 on every bar
            expect(mx[i].value).toBe(20);
        }
    });
});
