// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 LuxAlgo

import { describe, it, expect } from 'vitest';
import { PineTS } from 'index';
import type { IProvider, ISymbolInfo } from '@pinets/marketData/IProvider';
import type { Kline } from '@pinets/marketData/types';

function makeBars(count: number) {
    const baseTime = 1700000000000;
    return Array.from({ length: count }, (_, i) => ({
        openTime: baseTime + i * 3600_000,
        open: 100 + i,
        high: 105 + i,
        low: 95 + i,
        close: 102 + i,
        volume: 1000,
    }));
}

type Step = { kind: 'tick'; close: number } | { kind: 'newbar'; close: number };

class ScriptedProvider implements IProvider {
    public bars: Kline[];
    public pollCount = 0;
    private steps: Step[];

    constructor(historyCloses: number[], steps: Step[]) {
        const baseTime = 1700000000000;
        this.bars = historyCloses.map((c, i) => ({
            openTime: baseTime + i * 60_000,
            open: 100,
            high: Math.max(100, c) + 1,
            low: Math.min(100, c) - 1,
            close: c,
            volume: 10,
            closeTime: baseTime + (i + 1) * 60_000 - 1,
            quoteAssetVolume: 0,
            numberOfTrades: 0,
            takerBuyBaseAssetVolume: 0,
            takerBuyQuoteAssetVolume: 0,
            ignore: 0,
        }));
        this.steps = steps;
    }

    async getMarketData(_tickerId: string, _tf: string, _limit?: number, sDate?: number): Promise<Kline[]> {
        if (sDate === undefined) return this.bars.map((b) => ({ ...b }));

        const step = this.steps[this.pollCount];
        this.pollCount++;

        if (step) {
            if (step.kind === 'tick') {
                const last = this.bars[this.bars.length - 1];
                this.bars[this.bars.length - 1] = { ...last, close: step.close, high: Math.max(last.high, step.close) };
            } else {
                const i = this.bars.length;
                const baseTime = 1700000000000;
                this.bars.push({
                    openTime: baseTime + i * 60_000,
                    open: 100,
                    high: Math.max(100, step.close) + 1,
                    low: Math.min(100, step.close) - 1,
                    close: step.close,
                    volume: 10,
                    closeTime: baseTime + (i + 1) * 60_000 - 1,
                    quoteAssetVolume: 0,
                    numberOfTrades: 0,
                    takerBuyBaseAssetVolume: 0,
                    takerBuyQuoteAssetVolume: 0,
                    ignore: 0,
                });
            }
        }

        return this.bars.filter((b) => b.openTime >= sDate).map((b) => ({ ...b }));
    }

    async getSymbolInfo(): Promise<ISymbolInfo> {
        return { mintick: 0.01, pointvalue: 1, currency: 'USD', timezone: 'UTC' } as unknown as ISymbolInfo;
    }

    configure(): void {}
}

describe('var initializer lazy evaluation', () => {
    it('evaluates function initializer only once on bar 0', async () => {
        const code = `
//@version=5
indicator("var init once")
var int calls = 0
initVal() =>
    calls += 1
    123
var x = initVal()
plot(calls, "calls")
plot(x, "x")
`;
        const pine = new PineTS(makeBars(10));
        const ctx: any = await pine.run(code);
        const calls = ctx.plots.calls.data.map((d: any) => d.value);
        const xs = ctx.plots.x.data.map((d: any) => d.value);
        expect(calls).toEqual(Array(10).fill(1));
        expect(xs).toEqual(Array(10).fill(123));
    });

    it('does not wipe state mutated via var collection inside constructor function', async () => {
        const code = `
//@version=5
indicator("var constructor map")
makeStore() =>
    var m = map.new<string, array<int>>()
    m.put("items", array.new<int>())
    m
var store = makeStore()
if bar_index == 1
    store.get("items").push(42)
plot(store.get("items").size(), "size")
`;
        const pine = new PineTS(makeBars(10));
        const ctx: any = await pine.run(code);
        const sizes = ctx.plots.size.data.map((d: any) => d.value);
        expect(sizes[0]).toBe(0);
        expect(sizes.slice(1)).toEqual(Array(9).fill(1));
    });

    it('evaluates var inside conditional branch once when branch is first entered', async () => {
        const code = `
//@version=5
indicator("var in if")
var int calls = 0
initAtBar() =>
    calls += 1
    bar_index
int out = na
if bar_index >= 5
    var firstBar = initAtBar()
    out := firstBar
plot(calls, "calls")
plot(out, "out")
`;
        const pine = new PineTS(makeBars(10));
        const ctx: any = await pine.run(code);
        const calls = ctx.plots.calls.data.map((d: any) => d.value);
        const out = ctx.plots.out.data.map((d: any) => d.value);
        expect(calls.slice(0, 5)).toEqual([0, 0, 0, 0, 0]);
        expect(calls.slice(5)).toEqual([1, 1, 1, 1, 1]);
        expect(out.slice(5)).toEqual([5, 5, 5, 5, 5]);
    });

    it('creates drawing only once when initialized with var', async () => {
        const code = `
//@version=5
indicator("var box once")
var box b = box.new(bar_index, high, bar_index + 1, low)
b.set_right(bar_index)
plot(box.all.size(), "boxCount")
`;
        const pine = new PineTS(makeBars(10));
        const ctx: any = await pine.run(code);
        const counts = ctx.plots.boxCount.data.map((d: any) => d.value);
        expect(counts).toEqual(Array(10).fill(1));
        expect(ctx.pine.box.all.get(0).right).toBe(9);
    });

    it('initializes var inside a user-defined function independently per call site', async () => {
        const code = `
//@version=5
indicator("var in user function")
var int totalInits = 0
initFn(int s) =>
    totalInits += 1
    s
makeCounter(int seed) =>
    var int acc = initFn(seed)
    acc += 1
    acc
a = makeCounter(10)
b = makeCounter(100)
plot(totalInits, "totalInits")
plot(a, "a")
plot(b, "b")
`;
        const pine = new PineTS(makeBars(5));
        const ctx: any = await pine.run(code);
        const totalInits = ctx.plots.totalInits.data.map((d: any) => d.value);
        const a = ctx.plots.a.data.map((d: any) => d.value);
        const b = ctx.plots.b.data.map((d: any) => d.value);
        expect(totalInits).toEqual([2, 2, 2, 2, 2]);
        expect(a).toEqual([11, 12, 13, 14, 15]);
        expect(b).toEqual([101, 102, 103, 104, 105]);
    });

    it('supports same-bar reassignment via := immediately after var initialization', async () => {
        const code = `
//@version=5
indicator("var same-bar reassign")
var int calls = 0
initVal() =>
    calls += 1
    5
var x = initVal()
if bar_index == 0
    x := x + 10
plot(calls, "calls")
plot(x, "x")
`;
        const pine = new PineTS(makeBars(5));
        const ctx: any = await pine.run(code);
        const calls = ctx.plots.calls.data.map((d: any) => d.value);
        const xs = ctx.plots.x.data.map((d: any) => d.value);
        expect(calls).toEqual([1, 1, 1, 1, 1]);
        expect(xs).toEqual([15, 15, 15, 15, 15]);
    });

    it('evaluates varip initializer once and preserves intrabar mutations across ticks', async () => {
        const code = `
//@version=6
indicator("varip lazy init realtime")
varip int initCalls = 0
initCounter() =>
    initCalls += 1
    10
varip int counter = initCounter()
counter += 1
plotchar(initCalls, "initCalls")
plotchar(counter, "counter")
`;
        const history = [100, 101, 102, 103];
        const steps: Step[] = [
            { kind: 'tick', close: 103.1 },
            { kind: 'tick', close: 103.2 },
            { kind: 'tick', close: 103.3 },
            { kind: 'newbar', close: 104 },
        ];
        const provider = new ScriptedProvider(history, steps);
        const pine = new PineTS(provider as any, 'FAKE', '1');
        await pine.ready();

        let full: any = null;
        await new Promise<void>((resolve, reject) => {
            const s = pine.stream(code, { interval: 1, pageSize: history.length });
            s.on('error', (e: any) => reject(e));
            s.on('data', (ctx: any) => {
                full = ctx.fullContext ?? ctx;
                if (provider.pollCount >= 4) {
                    s.stop();
                    resolve();
                }
            });
            setTimeout(() => {
                s.stop();
                resolve();
            }, 60_000);
        });

        const lastPerBar = (key: string) => [...new Map(full.plots[key].data.map((d: any) => [d.time, d.value])).values()];
        expect(lastPerBar('initCalls')).toEqual([1, 1, 1, 1, 1]);
        // bar 0..3: 11..14, then 3 ticks + final re-run on bar 3 -> 18, then bar 4 -> 19
        expect(lastPerBar('counter')).toEqual([11, 12, 13, 18, 19]);
    }, 90_000);
});
