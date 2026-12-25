// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it, vi } from 'vitest';
import { PineTS, type IProvider, type Kline, type MarketTimeRequest, type MarketTimeSnapshot, type MarketTimeSource } from '../../src';
import { MarketTimeCache } from '../../src/marketData/MarketTime';
import { ExecutionBudget } from '../../src/security/ExecutionBudget';
import { MockProvider } from '../../src/marketData/Mock/MockProvider.class';

const ms = (iso: string) => Date.parse(iso + 'Z');
const fiveMinutes = 300_000;
const fridayClose = ms('2026-03-06T07:00');
const fridayNight = ms('2026-03-06T13:05');
const mondayLastMorning = ms('2026-03-09T03:15');
const mondayNextBar = ms('2026-03-09T03:20');
const mondayClose = ms('2026-03-09T07:00');
const friday = ms('2026-03-06T00:00');
const monday = ms('2026-03-09T00:00');

function candle(openTime: number, close = 10): Kline {
    return {
        openTime, closeTime: openTime + fiveMinutes, open: close, high: close, low: close, close, volume: 1,
        quoteAssetVolume: 0, numberOfTrades: 0, takerBuyBaseAssetVolume: 0, takerBuyQuoteAssetVolume: 0, ignore: '',
    };
}

function values(context: Awaited<ReturnType<PineTS['runPretranspiled']>>, key: string) {
    return context.plots[key].data.map(({ value }: { value?: number }) => value ?? NaN);
}

const sourceScript = `//@version=6
indicator("Market time source")
plot(time_tradingday, "day")
plot(time("1D"), "openD")
plot(time_close("D"), "closeD")
plot(time("240"), "open240")
plot(time_close("240"), "close240")
plot(timeframe.change("240") ? 1 : 0, "change240")
plot(time("240", "", 1, 1), "combinedOffset")
plot(time("240", "", 0, -1), "nextPeriod")
plot(time("240", "", -1, 0), "nextChartBar")
plot(time_close("D", "0000-0000", "UTC"), "custom")
plot(time_close("5", "0000-0000", "UTC"), "sameTfCustom")
plot(time("W"), "unconfigured")
plot(time, "bare")
plot(time_close("5"), "sameTf")`;

describe('host market time', () => {
    it('uses source windows keyed by raw close labels and walks actual target periods', async () => {
        const keys = [fridayClose, fridayNight, mondayLastMorning, mondayNextBar, mondayClose];
        const fridayStart = ms('2026-03-06T01:00');
        const nightStart = ms('2026-03-06T13:00');
        const range = { from: fridayStart, to: mondayClose + 1 };
        const windows = [
            { from: fridayStart, to: fridayClose + 1, openTime: fridayStart, closeTime: fridayClose },
            { from: nightStart + 1, to: mondayLastMorning + 1, openTime: nightStart, closeTime: mondayLastMorning },
            { from: mondayLastMorning + 1, to: mondayClose + 1, openTime: mondayLastMorning, closeTime: mondayClose },
        ];
        const marketTime = vi.fn<MarketTimeSource>(async () => ({
            tradingDays: {
                coverage: [range],
                windows: [
                    { from: fridayStart, to: fridayClose + 1, tradingDay: friday },
                    { from: nightStart + 1, to: mondayClose + 1, tradingDay: monday },
                ],
            },
            periods: {
                '240': { coverage: [range], windows },
                '1D': { coverage: [range], windows: [windows[0], { from: nightStart + 1, to: mondayClose + 1, openTime: nightStart, closeTime: mondayClose }] },
            },
        }));
        const data = keys.map((key) => candle(key));
        const legacy = await new PineTS(data, 'TEST:FUT', '5').run(sourceScript);
        const context = await new PineTS(data, 'TEST:FUT', '5', undefined, undefined, undefined, { marketTime, session: 'extended' }).run(sourceScript);
        expect(marketTime).toHaveBeenCalledTimes(1);
        expect(marketTime).toHaveBeenCalledWith({ tickerId: 'TEST:FUT', timeframe: '5', session: 'extended', from: fridayClose, to: mondayClose + 1, signal: expect.any(AbortSignal) });
        expect(values(context, 'day')).toEqual([friday, monday, monday, monday, monday]);
        expect(values(context, 'openD')).toEqual([fridayStart, nightStart, nightStart, nightStart, nightStart]);
        expect(values(context, 'closeD')).toEqual([fridayClose, mondayClose, mondayClose, mondayClose, mondayClose]);
        expect(values(context, 'open240')).toEqual([fridayStart, nightStart, nightStart, mondayLastMorning, mondayLastMorning]);
        expect(values(context, 'close240')).toEqual([fridayClose, mondayLastMorning, mondayLastMorning, mondayClose, mondayClose]);
        expect(values(context, 'change240')).toEqual([0, 1, 0, 1, 0]);
        expect(values(context, 'combinedOffset')).toEqual([NaN, NaN, fridayStart, fridayStart, nightStart]);
        expect(values(context, 'nextPeriod')).toEqual([nightStart, mondayLastMorning, mondayLastMorning, NaN, NaN]);
        expect(values(context, 'nextChartBar')).toEqual([nightStart, nightStart, mondayLastMorning, mondayLastMorning, NaN]);
        expect(values(context, 'bare')).toEqual(keys);
        expect(values(context, 'sameTf')).toEqual(keys.map((key) => key + fiveMinutes));
        expect(values(context, 'unconfigured')).toEqual(values(legacy, 'unconfigured'));
        expect(values(context, 'custom')).toEqual(values(legacy, 'custom'));
        expect(values(context, 'sameTfCustom')).toEqual(values(legacy, 'sameTfCustom'));
    });

    it('honors authoritative coverage gaps and a last-day mapping on a weekly chart', async () => {
        const data = [candle(fridayNight), candle(mondayClose)];
        const range = { from: fridayNight, to: fridayNight + 1 };
        const marketTime: MarketTimeSource = async () => ({
            tradingDays: { coverage: [range], windows: [{ ...range, tradingDay: monday }] },
            periods: { M: { coverage: [], windows: [] } },
        });
        const context = await new PineTS(data, 'TEST:FUT', 'W', undefined, undefined, undefined, { marketTime }).run(`//@version=6
indicator("Weekly source")
plot(time_tradingday, "day")
plot(time("M"), "openM")
plot(timeframe.change("M") ? 1 : 0, "changeM")`);
        expect(values(context, 'day')).toEqual([monday, NaN]);
        expect(values(context, 'openM')).toEqual([NaN, NaN]);
        expect(values(context, 'changeM')).toEqual([0, 0]);
    });

    it('preserves qualified dataset identity and session for security and security_lower_tf', async () => {
        const getMarketData = vi.fn<IProvider['getMarketData']>(async (tickerId, _tf, _limit, _from, _to, options) => {
            const price = tickerId === 'OTHER:FUT' ? 30 : options?.session === 'regular' ? 20 : 10;
            return [candle(fridayClose, price), candle(mondayClose, price)];
        });
        const provider = { getMarketData } as unknown as IProvider;
        const marketTime = vi.fn<MarketTimeSource>(async ({ from, to, session }) => ({
            tradingDays: { coverage: [{ from, to }], windows: [{ from, to, tradingDay: session === 'regular' ? friday : monday }] },
        }));
        const context = await new PineTS(provider, 'TEST:FUT', '5', undefined, undefined, undefined, { marketTime, session: 'extended' }).run(`//@version=6
indicator("Dataset identity")
regular = ticker.new("TEST", "FUT", session.regular)
plot(request.security("", "5", close), "self")
plot(request.security("OTHER:FUT", "5", close, lookahead=barmerge.lookahead_on), "otherVenue")
plot(request.security(regular, "5", time_tradingday, lookahead=barmerge.lookahead_on), "regularDay")
plot(request.security("", "D", time_tradingday, lookahead=barmerge.lookahead_on), "sameSymbolHigher")
plot(array.get(request.security_lower_tf(regular, "5", close), 0), "lowerRegular")
plot(array.get(request.security_lower_tf("OTHER:FUT", "5", time_tradingday), 0), "lowerOtherDay")`);
        expect(values(context, 'self')).toEqual([10, 10]);
        expect(values(context, 'otherVenue')).toEqual([30, 30]);
        expect(values(context, 'regularDay')).toEqual([friday, friday]);
        expect(values(context, 'lowerRegular')).toEqual([20, 20]);
        expect(values(context, 'lowerOtherDay')).toEqual([monday, monday]);
        expect(getMarketData.mock.calls.map(([ticker, tf, , , , options]) => [ticker, tf, options?.session])).toEqual([
            ['TEST:FUT', '5', 'extended'], ['OTHER:FUT', '5', undefined], ['TEST:FUT', '5', 'regular'],
            ['TEST:FUT', 'D', 'extended'], ['TEST:FUT', '5', 'regular'], ['OTHER:FUT', '5', undefined],
        ]);
        // The second ("OTHER:FUT", "5", undefined) secondary (security_lower_tf) reuses
        // the shared MarketTimeCache populated by the earlier request.security call.
        expect(marketTime.mock.calls.map(([r]) => [r.tickerId, r.timeframe, r.session])).toEqual([
            ['TEST:FUT', '5', 'extended'], ['OTHER:FUT', '5', undefined],
            ['TEST:FUT', '5', 'regular'], ['TEST:FUT', 'D', 'extended'],
        ]);
    });

    it('batches uncovered live candles and reuses prior coverage on repeated updates', async () => {
        const getMarketData = vi.fn<IProvider['getMarketData']>()
            .mockResolvedValueOnce([candle(fridayClose), candle(fridayNight)])
            .mockResolvedValueOnce([candle(fridayNight, 11), candle(mondayLastMorning)])
            .mockResolvedValueOnce([candle(mondayLastMorning, 12), candle(mondayNextBar)])
            .mockResolvedValueOnce([candle(mondayNextBar, 13)]);
        const marketTime = vi.fn<MarketTimeSource>(async (request) => {
            if (request.from === mondayNextBar) return undefined;
            const range = { from: request.from, to: mondayNextBar };
            return { tradingDays: { coverage: [range], windows: [{ ...range, tradingDay: friday }] } };
        });
        const pine = new PineTS({ getMarketData } as unknown as IProvider, 'TEST:FUT', '5', undefined, undefined, undefined, { marketTime });
        pine.markAsSecondary();
        const context = await pine.run(($: any) => {
            const { time_tradingday } = $.pine;
            return { day: time_tradingday };
        }, undefined, undefined, { sourceMode: 'trustedJavaScript' });
        await pine.updateTail(context);
        expect(context.result.day).toEqual([friday, friday, friday]);
        await pine.updateTail(context);
        await pine.updateTail(context);
        expect(context.result.day).toEqual([friday, friday, friday, NaN]);
        expect(marketTime.mock.calls.map(([r]) => [r.from, r.to])).toEqual([[fridayClose, fridayNight + 1], [mondayNextBar, mondayNextBar + 1]]);
    });

    it('cancels a stalled source through the run abort signal', async () => {
        const controller = new AbortController();
        let started!: (request: MarketTimeRequest) => void;
        const request = new Promise<MarketTimeRequest>((resolve) => { started = resolve; });
        const marketTime: MarketTimeSource = (r) => {
            started(r);
            return new Promise<MarketTimeSnapshot>(() => {});
        };
        const pine = new PineTS([candle(fridayClose)], 'TEST:FUT', '5', undefined, undefined, undefined, { marketTime, signal: controller.signal });
        const run = pine.run(sourceScript);
        const result = expect(run).rejects.toMatchObject({ code: 'CANCELLED' });
        const { signal } = await request;
        controller.abort();
        await result;
        expect(signal?.aborted).toBe(true);
    });

    it('retries a failed market-time extension before applying the updated candles', async () => {
        const getMarketData = vi.fn<IProvider['getMarketData']>()
            .mockResolvedValueOnce([candle(fridayClose)])
            .mockResolvedValue([candle(fridayClose, 12), candle(mondayNextBar)]);
        const marketTime = vi.fn<MarketTimeSource>()
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new Error('source unavailable'))
            .mockResolvedValueOnce(undefined);
        const pine = new PineTS({ getMarketData } as unknown as IProvider, 'TEST:FUT', '5', undefined, undefined, undefined, { marketTime });
        const context = await pine.run(sourceScript);
        await expect(pine.updateTail(context)).rejects.toMatchObject({ code: 'PROVIDER_FAILURE' });
        expect(pine.data).toEqual([candle(fridayClose)]);
        expect(await pine.updateTail(context)).toBe(true);
        expect(pine.data).toEqual([candle(fridayClose, 12), candle(mondayNextBar)]);
        expect(marketTime.mock.calls.map(([r]) => [r.from, r.to])).toEqual([
            [fridayClose, fridayClose + 1], [mondayNextBar, mondayNextBar + 1], [mondayNextBar, mondayNextBar + 1],
        ]);
    });

    it('preserves ticker.new/modify session.regular parity when marketTime is set on default or regular charts', async () => {
        const getMarketData = vi.fn<IProvider['getMarketData']>(async () => [candle(fridayClose, 10), candle(mondayClose, 20)]);
        const provider = { getMarketData } as unknown as IProvider;
        const marketTime = vi.fn<MarketTimeSource>(async () => undefined);
        const script = `//@version=6
indicator("Ticker regular session parity")
plain = ticker.new("BINANCE", "BTCUSDT", session.regular)
plot(plain == "BINANCE:BTCUSDT" ? 1 : 0, "plainMatch")
plot(request.security(plain, "5", close), "sameShortcut")`;

        for (const session of [undefined, 'regular']) {
            getMarketData.mockClear();
            const ctx = await new PineTS(provider, 'BINANCE:BTCUSDT', '5', undefined, undefined, undefined, { marketTime, session }).run(script);
            expect(values(ctx, 'plainMatch')).toEqual([1, 1]);
            expect(values(ctx, 'sameShortcut')).toEqual([10, 20]);
            // Same dataset shortcut: only the chart load should occur.
            expect(getMarketData).toHaveBeenCalledTimes(1);
        }

        // Extended chart keeps session.regular explicit so scripts can override back to regular.
        const extCtx = await new PineTS(provider, 'BINANCE:BTCUSDT', '5', undefined, undefined, undefined, { marketTime, session: 'extended' }).run(`//@version=6
indicator("Extended override")
reg = ticker.new("BINANCE", "BTCUSDT", session.regular)
plot(str.contains(reg, "regular") ? 1 : 0, "encoded")`);
        expect(values(extCtx, 'encoded')).toEqual([1, 1]);
    });

    it('validates malformed/overlapping snapshots and commits atomically without mutating prior cache', async () => {
        const validRange = { from: fridayClose, to: fridayClose + 1 };
        const validSnapshot: MarketTimeSnapshot = {
            tradingDays: { coverage: [validRange], windows: [{ ...validRange, tradingDay: friday }] },
            periods: { D: { coverage: [validRange], windows: [{ ...validRange, openTime: fridayClose, closeTime: fridayClose + fiveMinutes }] } },
        };
        const invalidSnapshots: MarketTimeSnapshot[] = [
            // Inverted range (from >= to)
            { tradingDays: { coverage: [{ from: mondayClose, to: mondayClose }], windows: [] } },
            // Non-finite timestamp
            { tradingDays: { coverage: [{ from: mondayClose, to: mondayClose + 1 }], windows: [{ from: mondayClose, to: mondayClose + 1, tradingDay: NaN }] } },
            // Overlapping incoming windows
            {
                periods: {
                    D: {
                        coverage: [{ from: mondayLastMorning, to: mondayClose + 1 }],
                        windows: [
                            { from: mondayLastMorning, to: mondayClose, openTime: mondayLastMorning, closeTime: mondayClose },
                            { from: mondayNextBar, to: mondayClose + 1, openTime: mondayNextBar, closeTime: mondayClose + 1 },
                        ],
                    },
                },
            },
            // Unrecognized period timeframe key after valid tradingDays (must not partially commit tradingDays)
            {
                tradingDays: { coverage: [{ from: mondayClose, to: mondayClose + 1 }], windows: [{ from: mondayClose, to: mondayClose + 1, tradingDay: monday }] },
                periods: { '4hr': { coverage: [], windows: [] } },
            },
            // Overlapping with previously committed window (distinct `from`)
            {
                tradingDays: {
                    coverage: [{ from: fridayClose - 1, to: fridayClose + 2 }],
                    windows: [{ from: fridayClose - 1, to: fridayClose + 2, tradingDay: monday }],
                },
            },
        ];

        for (const bad of invalidSnapshots) {
            const source = vi.fn<MarketTimeSource>()
                .mockResolvedValueOnce(validSnapshot)
                .mockResolvedValueOnce(bad);
            const cache = new MarketTimeCache(source);
            const budget = new ExecutionBudget(500_000);
            await cache.load({ tickerId: 'TEST:FUT', timeframe: '5' }, [fridayClose], budget);
            await expect(cache.load({ tickerId: 'TEST:FUT', timeframe: '5' }, [mondayClose], budget))
                .rejects.toMatchObject({ code: 'PROVIDER_FAILURE' });
            // Prior committed state stays intact, and invalid tradingDays did not leak in.
            expect(cache.tradingDay(fridayClose)).toBe(friday);
            expect(cache.tradingDay(mondayClose)).toBeNaN();
        }
    });

    it('isolates concurrent load waiters when an earlier caller fails and ignores overflow raw keys', async () => {
        const controller = new AbortController();
        let rejectFirst!: () => void;
        const firstStarted = new Promise<void>((resolve) => { rejectFirst = resolve; });
        const source = vi.fn<MarketTimeSource>(async ({ from, to, signal }) => {
            if (from === fridayClose) {
                rejectFirst();
                return new Promise<MarketTimeSnapshot | undefined>((_, reject) => {
                    signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
                });
            }
            return { tradingDays: { coverage: [{ from, to }], windows: [{ from, to, tradingDay: monday }] } };
        });
        const cache = new MarketTimeCache(source);
        const budgetA = new ExecutionBudget(500_000, { signal: controller.signal });
        const budgetB = new ExecutionBudget(500_000);

        const loadA = cache.load({ tickerId: 'TEST:FUT', timeframe: '5' }, [fridayClose], budgetA);
        await firstStarted;
        const loadB = cache.load({ tickerId: 'TEST:FUT', timeframe: '5' }, [mondayClose], budgetB);
        controller.abort();

        await expect(loadA).rejects.toMatchObject({ code: 'CANCELLED' });
        await loadB;
        expect(cache.tradingDay(mondayClose)).toBe(monday);

        // Keys beyond safe-integer precision (key + 1 === key) are skipped without issuing empty ranges.
        const callsBefore = source.mock.calls.length;
        await cache.load({ tickerId: 'TEST:FUT', timeframe: '5' }, [Number.MAX_SAFE_INTEGER + 1, 1e20], budgetB);
        expect(source.mock.calls.length).toBe(callsBefore);
    });

    it('handles gap recovery in timeframe.change, exchange timezone, fractional/na offsets, and coverage gaps on timeframe_bars_back', async () => {
        const tuesdayOpen = ms('2026-03-10T01:00');
        const tuesdayBar2 = ms('2026-03-10T01:05');
        const tuesdayClose = ms('2026-03-10T07:00');
        const fridayStart = ms('2026-03-06T01:00');
        // Friday covered, Monday uncovered gap, Tuesday covered.
        const fridayCov = { from: fridayStart, to: fridayClose + 1 };
        const tuesdayCov = { from: tuesdayOpen, to: tuesdayClose + 1 };
        const marketTime: MarketTimeSource = async () => ({
            periods: {
                D: {
                    coverage: [fridayCov, tuesdayCov],
                    windows: [
                        { from: fridayStart, to: fridayClose + 1, openTime: fridayStart, closeTime: fridayClose },
                        { from: tuesdayOpen, to: tuesdayClose + 1, openTime: tuesdayOpen, closeTime: tuesdayClose },
                    ],
                },
            },
        });
        const data = [candle(fridayClose), candle(mondayLastMorning), candle(tuesdayOpen), candle(tuesdayBar2)];
        const ctx = await new PineTS(data, 'TEST:FUT', '5', undefined, undefined, undefined, { marketTime }).run(`//@version=6
indicator("Gap and offset behavior")
plot(timeframe.change("D") ? 1 : 0, "changeD")
plot(time("D", "", syminfo.timezone), "withExchangeTz")
plot(time("D", "", 0, 1), "prevAcrossGap")
plot(time("D", "", -1.5, 0), "fracNegBar")
plot(time("D", "", 0, 1.5), "fracTfBack")
plot(time("D", "", na, na), "naOffsets")`);
        // Bar 0: no prev -> 0; Bar 1 (gap): 0; Bar 2 (first covered bar after earlier gap): 1; Bar 3 (same window): 0.
        expect(values(ctx, 'changeD')).toEqual([0, 0, 1, 0]);
        // Explicit syminfo.timezone uses host market time.
        expect(values(ctx, 'withExchangeTz')).toEqual([fridayStart, NaN, tuesdayOpen, tuesdayOpen]);
        // timeframe_bars_back=1 on Tuesday must not jump silently across the Monday gap to Friday.
        expect(values(ctx, 'prevAcrossGap')).toEqual([NaN, NaN, NaN, NaN]);
        // Fractional negative bars_back (-1.5 -> -1): bar 0 peeks bar 1 (gap -> NaN), bar 1 peeks bar 2 (tuesdayOpen), bar 2 peeks bar 3 (tuesdayOpen), bar 3 OOB -> NaN.
        expect(values(ctx, 'fracNegBar')).toEqual([NaN, tuesdayOpen, tuesdayOpen, NaN]);
        // Fractional tfBarsBack (1.5 -> 1) behaves identically to 1 (no NaN from non-integer index).
        expect(values(ctx, 'fracTfBack')).toEqual([NaN, NaN, NaN, NaN]);
        // na offsets normalize to 0.
        expect(values(ctx, 'naOffsets')).toEqual([fridayStart, NaN, tuesdayOpen, tuesdayOpen]);
    });

    it('skips marketTime for scripts without calendar built-ins and shares caches across sibling security calls', async () => {
        const getMarketData = vi.fn<IProvider['getMarketData']>(async () => [candle(fridayClose, 10), candle(mondayClose, 20)]);
        const provider = { getMarketData } as unknown as IProvider;
        const marketTime = vi.fn<MarketTimeSource>(async ({ from, to }) => ({
            tradingDays: { coverage: [{ from, to }], windows: [{ from, to, tradingDay: monday }] },
        }));

        // Bare time, time[1], time_close, timeframe.isintraday, and pure-price request.security
        // do not trigger host calendar loads.
        const noCalPine = new PineTS(provider, 'TEST:FUT', '5', undefined, undefined, undefined, { marketTime });
        const noCalCtx = await noCalPine.run(`//@version=6
indicator("No calendar built-ins")
plot(close + (timeframe.isintraday ? 1 : 0), "c")
plot(request.security("OTHER:FUT", "D", close, lookahead=barmerge.lookahead_on), "htf")
plot(time, "t")
plot(time[1], "t1")
plot(time_close, "tc")`);
        await noCalPine.updateTail(noCalCtx);
        expect(marketTime).toHaveBeenCalledTimes(0);

        // Sibling security calls on the same (tickerId, session, timeframe) share one MarketTimeCache.
        const sharedCtx = await new PineTS(provider, 'TEST:FUT', '5', undefined, undefined, undefined, { marketTime }).run(`//@version=6
indicator("Shared secondary cache")
plot(request.security("OTHER:FUT", "D", time_tradingday, lookahead=barmerge.lookahead_on), "s1")
plot(request.security("OTHER:FUT", "D", time_tradingday + 1, lookahead=barmerge.lookahead_on), "s2")`);
        expect(values(sharedCtx, 's1')).toEqual([monday, monday]);
        expect(values(sharedCtx, 's2')).toEqual([monday + 1, monday + 1]);
        expect(marketTime.mock.calls.filter(([r]) => r.tickerId === 'OTHER:FUT' && r.timeframe === 'D')).toHaveLength(1);
    });

    it('handles na/empty symbol modifiers, empty options.session, and case-insensitive Binance prefixes', async () => {
        const getMarketData = vi.fn<IProvider['getMarketData']>(async () => [candle(fridayClose, 10), candle(mondayClose, 20)]);
        const provider = { getMarketData } as unknown as IProvider;

        // Empty options.session falls back to encoded ticker session instead of shadowing it with "".
        await new PineTS(provider, '={"session":"extended","symbol":"TEST:FUT"}', '5', undefined, undefined, undefined, { session: '' }).ready();
        expect(getMarketData).toHaveBeenLastCalledWith('TEST:FUT', '5', undefined, undefined, undefined, expect.objectContaining({ session: 'extended' }));

        // na symbol and ticker.modify("", session.extended) resolve against the chart symbol cleanly.
        getMarketData.mockClear();
        const ctx = await new PineTS(provider, 'TEST:FUT', '5').run(`//@version=6
indicator("Dataset edge cases")
string missing = na
ext = ticker.modify("", session.extended)
plot(request.security(missing, "5", close), "fromNa")
plot(request.security(ext, "5", close, lookahead=barmerge.lookahead_on), "fromEmptyMod")`);
        expect(values(ctx, 'fromNa')).toEqual([10, 20]);
        expect(values(ctx, 'fromEmptyMod')).toEqual([10, 20]);
        expect(getMarketData.mock.calls.map(([ticker, tf, , , , options]) => [ticker, tf, options?.session])).toEqual([
            ['TEST:FUT', '5', undefined],
            ['TEST:FUT', '5', 'extended'],
        ]);

        // MockProvider strips lowercase "binance:" prefix case-insensitively.
        const mock = new MockProvider();
        const info = await mock.getSymbolInfo('binance:BTCUSDT');
        expect(info.ticker).toBe('BTCUSDT');
        expect(info.tickerid).toBe('BINANCE:BTCUSDT');
    });
});
