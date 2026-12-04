// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it, vi } from 'vitest';
import { PineTS, type IProvider, type Kline, type MarketTimeRequest, type MarketTimeSnapshot, type MarketTimeSource } from '../../src';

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
        expect(marketTime.mock.calls.map(([r]) => [r.tickerId, r.timeframe, r.session])).toEqual([
            ['TEST:FUT', '5', 'extended'], ['OTHER:FUT', '5', undefined], ['TEST:FUT', '5', 'regular'],
            ['TEST:FUT', 'D', 'extended'], ['OTHER:FUT', '5', undefined],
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
});
