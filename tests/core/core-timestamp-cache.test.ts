import { describe, it, expect } from 'vitest';
import { PineTS } from '../../src/PineTS.class';
import { Provider } from '../../src/marketData/Provider.class';

describe('Core.timestamp() fast path and cache', () => {
    const pineTS = new PineTS(Provider.Mock, 'BTCUSDC', 'W', null, new Date('2024-01-01').getTime(), new Date('2024-03-01').getTime());

    it('positional timestamp(year, month, day) uses UTC fallback', async () => {
        const { result } = await pineTS.run(($) => {
            const { timestamp } = $.pine;
            return { ts: timestamp(2024, 1, 15) };
        }, undefined, undefined, { sourceMode: 'trustedJavaScript' });

        const expected = Date.UTC(2024, 0, 15, 0, 0, 0);
        expect(result.ts[0]).toBe(expected);
    });

    it('positional timestamp(year, month, day, hour, minute, second) full components', async () => {
        const { result } = await pineTS.run(($) => {
            const { timestamp } = $.pine;
            return { ts: timestamp(2025, 6, 15, 14, 30, 45) };
        }, undefined, undefined, { sourceMode: 'trustedJavaScript' });

        const expected = Date.UTC(2025, 5, 15, 14, 30, 45);
        expect(result.ts[0]).toBe(expected);
    });

    it('positional timestamp(timezone, year, month, day, hour, minute, second) UTC offset', async () => {
        const { result } = await pineTS.run(($) => {
            const { timestamp } = $.pine;
            return { ts: timestamp('UTC+5', 2024, 1, 15, 12, 0, 0) };
        }, undefined, undefined, { sourceMode: 'trustedJavaScript' });

        const expected = Date.UTC(2024, 0, 15, 7, 0, 0);
        expect(result.ts[0]).toBe(expected);
    });

    it('positional timestamp(timezone, year, month, day, hour, minute, second) GMT offset', async () => {
        const { result } = await pineTS.run(($) => {
            const { timestamp } = $.pine;
            return { ts: timestamp('GMT-3', 2024, 6, 1, 0, 0, 0) };
        }, undefined, undefined, { sourceMode: 'trustedJavaScript' });

        const expected = Date.UTC(2024, 5, 1, 3, 0, 0);
        expect(result.ts[0]).toBe(expected);
    });

    it('positional timestamp(timezone, year, month, day, hour, minute, second) IANA timezone', async () => {
        const { result } = await pineTS.run(($) => {
            const { timestamp } = $.pine;
            return { ts: timestamp('America/New_York', 2024, 1, 15, 12, 0, 0) };
        }, undefined, undefined, { sourceMode: 'trustedJavaScript' });

        const expected = Date.UTC(2024, 0, 15, 17, 0, 0);
        expect(result.ts[0]).toBe(expected);
    });

    it('positional timestamp(timezone, year, month, day) IANA default time', async () => {
        const { result } = await pineTS.run(($) => {
            const { timestamp } = $.pine;
            return { ts: timestamp('Europe/London', 2024, 7, 1) };
        }, undefined, undefined, { sourceMode: 'trustedJavaScript' });

        const expected = Date.UTC(2024, 5, 30, 23, 0, 0);
        expect(result.ts[0]).toBe(expected);
    });

    it('named args timestamp({ timezone, year, month, day, hour, minute, second }) still works', async () => {
        const { result } = await pineTS.run(($) => {
            const { timestamp } = $.pine;
            return { ts: timestamp({ timezone: 'UTC', year: 2024, month: 1, day: 15, hour: 12, minute: 0, second: 0 }) };
        }, undefined, undefined, { sourceMode: 'trustedJavaScript' });

        const expected = Date.UTC(2024, 0, 15, 12, 0, 0);
        expect(result.ts[0]).toBe(expected);
    });

    it('16-slot ring cache handles >16 unique tuples and repeats', async () => {
        const { result } = await pineTS.run(($) => {
            const { timestamp } = $.pine;
            // 20 unique tuples to force cache churn
            for (let i = 1; i <= 20; i++) {
                timestamp('UTC', 2024, 1, i, 0, 0, 0);
            }
            // repeat first tuple to verify it still resolves after eviction
            const first = timestamp('UTC', 2024, 1, 1, 0, 0, 0);
            const twentieth = timestamp('UTC', 2024, 1, 20, 0, 0, 0);
            return { first, twentieth };
        }, undefined, undefined, { sourceMode: 'trustedJavaScript' });

        expect(result.first[0]).toBe(Date.UTC(2024, 0, 1, 0, 0, 0));
        expect(result.twentieth[0]).toBe(Date.UTC(2024, 0, 20, 0, 0, 0));
    });

    it('2-digit year 20 and 4-digit year 2020 do not collide in cache', async () => {
        const { result } = await pineTS.run(($) => {
            const { timestamp } = $.pine;
            const twoDigit = timestamp('UTC', 20, 1, 15, 0, 0, 0);
            const fourDigit = timestamp('UTC', 2020, 1, 15, 0, 0, 0);
            return { twoDigit, fourDigit };
        }, undefined, undefined, { sourceMode: 'trustedJavaScript' });

        // Pine Script treats a 2-digit year 0..99 literally (year 20 AD), not 1920/2020.
        const year20 = new Date(Date.UTC(2020, 0, 15, 0, 0, 0));
        year20.setUTCFullYear(20);
        expect(result.twoDigit[0]).toBe(year20.getTime());
        expect(result.fourDigit[0]).toBe(Date.UTC(2020, 0, 15, 0, 0, 0));
        expect(result.twoDigit[0]).not.toBe(result.fourDigit[0]);
    });
});
